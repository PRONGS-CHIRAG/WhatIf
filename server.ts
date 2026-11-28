import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { evaluateNpcInteraction } from './server/aiEngine.js';
import { synthesizeNpcVoice, transcribePlayerVoice } from './server/gradium.js';
import { generateHeistVisual } from './server/visuals.js';
import { NpcId } from './src/types/game.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const VALID_NPCS: NpcId[] = ['barney', 'chloe', 'milo', 'aura'];

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '8mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
      gradiumConfigured: Boolean(process.env.GRADIUM_API_KEY),
      f13Configured: Boolean(process.env.F13_API_KEY),
    });
  });

  app.post('/api/voice/transcribe', async (req, res) => {
    try {
      const { pcmBase64 } = req.body ?? {};
      if (typeof pcmBase64 !== 'string' || !pcmBase64.trim()) {
        res.status(400).json({ error: 'Audio payload is required.' });
        return;
      }

      const result = await transcribePlayerVoice(pcmBase64);
      res.json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Voice transcription failed.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/voice/speak', async (req, res) => {
    try {
      const { text, npcId } = req.body ?? {};
      if (typeof text !== 'string' || !text.trim() || !VALID_NPCS.includes(npcId)) {
        res.status(400).json({ error: 'Valid text and npcId are required.' });
        return;
      }

      const result = await synthesizeNpcVoice(text.trim().slice(0, 600), npcId);
      res.json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Voice synthesis failed.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/heist/interact', async (req, res) => {
    try {
      const { worldState, npcs, targetNpcId, playerMessage } = req.body ?? {};
      if (
        !worldState ||
        !npcs ||
        !VALID_NPCS.includes(targetNpcId) ||
        typeof playerMessage !== 'string' ||
        !playerMessage.trim()
      ) {
        res.status(400).json({ error: 'Invalid interaction payload.' });
        return;
      }

      const trimmedMessage = playerMessage.trim().slice(0, 600);
      const result = await evaluateNpcInteraction({
        worldState,
        npcs,
        targetNpcId,
        playerMessage: trimmedMessage,
      });

      res.json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to evaluate NPC response.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/visuals/generate', async (req, res) => {
    try {
      const { prompt, title } = req.body ?? {};
      if (typeof prompt !== 'string' || !prompt.trim()) {
        res.status(400).json({ error: 'Visual prompt is required.' });
        return;
      }

      const result = await generateHeistVisual(
        prompt.trim().slice(0, 500),
        typeof title === 'string' && title.trim() ? title.trim().slice(0, 80) : 'Live Scene'
      );

      res.json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to generate scene visual.';
      res.status(500).json({ error: message });
    }
  });

  app.use('/src/assets', express.static(path.resolve(__dirname, 'src/assets')));

  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.resolve(__dirname, 'dist'));

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`VaultBreach game server running on http://localhost:${PORT}`);
  });
}

startServer();
