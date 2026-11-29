import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { evaluateNpcInteraction } from './server/aiEngine.js';
import { runMissionTurn } from './server/missionEngine.js';
import { synthesizeNpcVoice, transcribePlayerVoice } from './server/gradium.js';
import { generateHeistVisual } from './server/visuals.js';
import { ensureWorld, WORLD_DIR } from './server/art/worldBuilder.js';
import { F13Error } from './server/art/f13Client.js';
import { attachLiveVoice } from './server/voice/liveSession.js';
import { RoomId } from './src/types/game.js';
import { isNpcId } from './src/data/characters.js';
import {
  flushEventsOnShutdown,
  initEventStore,
  isEventStoreEnabled,
  recordEvent,
} from './server/events/eventStore.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const VALID_ROOMS: RoomId[] = ['lobby', 'breakroom', 'vp_office', 'server_closet', 'antechamber', 'vault'];

async function startServer() {
  void initEventStore();
  flushEventsOnShutdown();
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '8mb' }));

  // Event store: every /api call (request body, response body, status, latency).
  app.use('/api', (req, res, next) => {
    const started = Date.now();
    let responseBody: unknown;
    const json = res.json.bind(res);
    res.json = (body: unknown) => {
      responseBody = body;
      return json(body);
    };
    res.on('finish', () => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      recordEvent({
        type: `http.${req.method.toLowerCase()} ${req.path}`,
        source: 'http',
        direction: 'in',
        npcId: typeof body.targetNpcId === 'string' ? body.targetNpcId : typeof body.npcId === 'string' ? body.npcId : null,
        ok: res.statusCode < 400,
        durationMs: Date.now() - started,
        error:
          res.statusCode >= 400 && responseBody && typeof (responseBody as { error?: unknown }).error === 'string'
            ? (responseBody as { error: string }).error
            : null,
        payload: { status: res.statusCode, request: req.body, response: responseBody },
      });
    });
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
      gradiumConfigured: Boolean(process.env.GRADIUM_API_KEY),
      f13Configured: Boolean(process.env.F13_API_KEY),
      eventStoreEnabled: isEventStoreEnabled(),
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
      if (typeof text !== 'string' || !text.trim() || !isNpcId(npcId)) {
        res.status(400).json({ error: 'Valid text and npcId are required.' });
        return;
      }

      const result = await synthesizeNpcVoice(text.trim().slice(0, 600), npcId);
      res.json(result);
    } catch (error) {
      // Gradium only: the client falls back to showing the line as text
      const message = error instanceof Error ? error.message : 'Voice synthesis failed.';
      res.status(503).json({ error: message, fallback: 'text' });
    }
  });

  app.post('/api/heist/interact', async (req, res) => {
    try {
      const { worldState, npcs, targetNpcId, playerMessage } = req.body ?? {};
      if (
        !worldState ||
        !npcs ||
        !isNpcId(targetNpcId) ||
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

  app.post('/api/mission/turn', async (req, res) => {
    try {
      const { beatId, history, playerMessage } = req.body ?? {};
      if (typeof beatId !== 'string' || typeof playerMessage !== 'string' || !playerMessage.trim()) {
        res.status(400).json({ error: 'beatId and playerMessage are required.' });
        return;
      }
      const safeHistory = Array.isArray(history)
        ? history
            .filter((m) => m && (m.role === 'player' || m.role === 'target') && typeof m.text === 'string')
            .slice(-8)
            .map((m) => ({ role: m.role as 'player' | 'target', text: String(m.text).slice(0, 600) }))
        : [];
      const result = await runMissionTurn({
        beatId: beatId as never,
        history: safeHistory,
        playerMessage: playerMessage.trim().slice(0, 600),
      });
      res.json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Mission turn failed.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/visuals/generate', async (req, res) => {
    try {
      const { prompt, title, roomId, npcId } = req.body ?? {};
      if (typeof prompt !== 'string' || !prompt.trim()) {
        res.status(400).json({ error: 'Visual prompt is required.' });
        return;
      }

      const result = await generateHeistVisual({
        brief: prompt.trim().slice(0, 500),
        title: typeof title === 'string' && title.trim() ? title.trim().slice(0, 80) : 'Live Scene',
        roomId: VALID_ROOMS.includes(roomId) ? roomId : 'lobby',
        focusNpcId: isNpcId(npcId) ? npcId : null,
      });

      res.json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to generate scene visual.';
      const status = error instanceof F13Error && error.code === 'key_expired' ? 503 : 500;
      res.status(status).json({ error: message });
    }
  });

  // F13 world art (characters, rooms, props) built by the art pipeline
  app.use('/world', express.static(WORLD_DIR, { maxAge: '1h' }));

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

  const httpServer = app.listen(PORT, '0.0.0.0', () => {
    console.log(`VaultBreach game server running on http://localhost:${PORT}`);
    recordEvent({ type: 'server.start', source: 'server', payload: { port: PORT, nodeEnv: process.env.NODE_ENV ?? null } });
  });
  attachLiveVoice(httpServer);

  // Generate any missing world art in the background (master → reviewer → F13).
  if (process.env.F13_API_KEY && process.env.GEMINI_API_KEY && process.env.WORLD_AUTOBUILD !== '0') {
    ensureWorld().catch((err) => console.warn(`[art] world build stopped: ${err instanceof Error ? err.message : err}`));
  }
}

startServer();
