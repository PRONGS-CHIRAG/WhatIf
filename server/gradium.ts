import WebSocket from 'ws';
import { NpcId } from '../src/types/game.js';
import { getGeminiClient } from './models.js';
import { NPC_VOICES } from './voice/gradiumStreams.js';

export function wrapPcmAsWav(pcmBuffer: Buffer, sampleRate: number): Buffer {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = pcmBuffer.length;
  const header = Buffer.alloc(44);

  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);

  return Buffer.concat([header, pcmBuffer]);
}

async function transcribeWithGradiumAsr(pcmBuffer: Buffer, apiKey: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket('wss://api.gradium.ai/api/speech/asr', {
      headers: { 'x-api-key': apiKey },
    });

    const transcriptParts: string[] = [];
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        ws.close();
        reject(new Error('Gradium ASR timed out.'));
      }
    }, 10000);

    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        ws.close();
      } catch {
        // ignore
      }
      if (err) reject(err);
      else resolve(transcriptParts.join(' ').replace(/\s+/g, ' ').trim());
    };

    ws.on('open', () => {
      ws.send(
        JSON.stringify({
          type: 'setup',
          model_name: 'default',
          input_format: 'pcm',
          json_config: { language: 'en', delay_in_frames: 16 },
        })
      );
    });

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as { type?: string; text?: string; message?: string };
        if (msg.type === 'ready') {
          const chunkSize = 3840; // 1920 samples * 2 bytes (80ms @ 24kHz)
          for (let offset = 0; offset < pcmBuffer.length; offset += chunkSize) {
            const slice = pcmBuffer.subarray(offset, offset + chunkSize);
            ws.send(JSON.stringify({ type: 'audio', audio: slice.toString('base64') }));
          }
          ws.send(JSON.stringify({ type: 'end_of_stream' }));
        } else if (msg.type === 'text' && msg.text) {
          transcriptParts.push(msg.text);
        } else if (msg.type === 'end_of_stream') {
          finish();
        } else if (msg.type === 'error') {
          finish(new Error(msg.message || 'Gradium ASR error'));
        }
      } catch {
        // ignore malformed frame
      }
    });

    ws.on('error', (err) => finish(err instanceof Error ? err : new Error('Gradium ASR socket error')));
    ws.on('close', () => {
      if (!settled) finish();
    });
  });
}

async function synthesizeWithGradiumTts(
  text: string,
  npcId: NpcId,
  apiKey: string
): Promise<Buffer> {
  const voice = NPC_VOICES[npcId];

  return new Promise((resolve, reject) => {
    const ws = new WebSocket('wss://api.gradium.ai/api/speech/tts', {
      headers: { 'x-api-key': apiKey },
    });

    const audioChunks: Buffer[] = [];
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        ws.close();
        reject(new Error('Gradium TTS timed out.'));
      }
    }, 10000);

    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        ws.close();
      } catch {
        // ignore
      }
      if (err) reject(err);
      else if (audioChunks.length === 0) reject(new Error('Gradium TTS returned no audio.'));
      else resolve(wrapPcmAsWav(Buffer.concat(audioChunks), 48000));
    };

    ws.on('open', () => {
      ws.send(
        JSON.stringify({
          type: 'setup',
          voice_id: voice.voiceId,
          output_format: 'pcm',
          json_config: voice.paddingBonus ? { padding_bonus: voice.paddingBonus } : undefined,
        })
      );
    });

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as { type?: string; audio?: string; message?: string };
        if (msg.type === 'ready') {
          ws.send(JSON.stringify({ type: 'text', text }));
          ws.send(JSON.stringify({ type: 'end_of_stream' }));
        } else if (msg.type === 'audio' && msg.audio) {
          audioChunks.push(Buffer.from(msg.audio, 'base64'));
        } else if (msg.type === 'end_of_stream') {
          finish();
        } else if (msg.type === 'error') {
          finish(new Error(msg.message || 'Gradium TTS error'));
        }
      } catch {
        // ignore malformed frame
      }
    });

    ws.on('error', (err) => finish(err instanceof Error ? err : new Error('Gradium TTS socket error')));
    ws.on('close', () => {
      if (!settled) finish();
    });
  });
}

export async function transcribePlayerVoice(pcmBase64: string): Promise<{
  transcript: string;
  engine: 'gradium' | 'gemini-transcribe';
}> {
  const pcmBuffer = Buffer.from(pcmBase64, 'base64');
  if (pcmBuffer.length < 1600) {
    return { transcript: '', engine: 'gradium' };
  }

  const gradiumKey = process.env.GRADIUM_API_KEY;
  if (gradiumKey) {
    try {
      const transcript = await transcribeWithGradiumAsr(pcmBuffer, gradiumKey);
      if (transcript) {
        return { transcript, engine: 'gradium' };
      }
    } catch {
      // Fall through to Gemini audio transcription fallback
    }
  }

  return { transcript: await transcribeWithGemini(pcmBuffer), engine: 'gemini-transcribe' };
}

/** Gemini transcription of 24 kHz PCM16 mono (fallback when Gradium ASR is down). */
export async function transcribeWithGemini(pcmBuffer: Buffer): Promise<string> {
  const ai = getGeminiClient();
  const wavBuffer = wrapPcmAsWav(pcmBuffer, 24000);
  const response = await ai.models.generateContent({
    model: 'gemini-3.5-transcribe',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: 'audio/wav',
            data: wavBuffer.toString('base64'),
          },
        },
        { text: 'Transcribe the spoken English speech concisely with punctuation.' },
      ],
    },
  });

  return (response.text || '').trim();
}

const GEMINI_VOICE_PERSONAS: Record<
  NpcId,
  { voiceName: 'Puck' | 'Charon' | 'Kore' | 'Fenrir' | 'Zephyr'; style: string }
> = {
  barney: {
    voiceName: 'Fenrir',
    style: 'Jovial, booming, goofy security guard obsessed with bread',
  },
  chloe: {
    voiceName: 'Kore',
    style: 'Snappy, smug Silicon Valley tech executive',
  },
  milo: {
    voiceName: 'Puck',
    style: 'Sarcastic, overcaffeinated young sysadmin',
  },
  aura: {
    voiceName: 'Zephyr',
    style: 'Overly polite, passive-aggressive robotic corporate AI',
  },
};

export async function synthesizeNpcVoice(
  text: string,
  npcId: NpcId
): Promise<{ audioDataUrl: string; engine: 'gradium' | 'gemini-tts' }> {
  const gradiumKey = process.env.GRADIUM_API_KEY;
  if (gradiumKey) {
    try {
      const wavBuffer = await synthesizeWithGradiumTts(text, npcId, gradiumKey);
      return {
        audioDataUrl: `data:audio/wav;base64,${wavBuffer.toString('base64')}`,
        engine: 'gradium',
      };
    } catch {
      // Fall through to Gemini TTS
    }
  }

  return { audioDataUrl: await synthesizeWithGemini(text, npcId), engine: 'gemini-tts' };
}

/** Gemini TTS fallback; returns a playable data URL. */
export async function synthesizeWithGemini(text: string, npcId: NpcId): Promise<string> {
  const ai = getGeminiClient();
  const persona = GEMINI_VOICE_PERSONAS[npcId];
  const response = await ai.models.generateContent({
    model: 'gemini-3.8-flash-lite-tts',
    contents: [
      {
        role: 'user',
        parts: [
          {
            text,
            speechMetadata: {
              style: persona.style,
            },
          },
        ],
      },
    ],
    config: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName: persona.voiceName },
        },
      },
    },
  });

  const inline = response.candidates?.[0]?.content?.parts?.[0]?.inlineData;
  if (!inline?.data) {
    throw new Error('Speech synthesis produced no audio.');
  }
  const mime = (inline.mimeType || '').toLowerCase();
  if (mime.includes('wav')) return `data:audio/wav;base64,${inline.data}`;
  // Gemini TTS usually returns raw L16 PCM ("audio/L16;codec=pcm;rate=24000"): wrap it.
  const rate = Number(/rate=(\d+)/.exec(mime)?.[1]) || 24000;
  const wav = wrapPcmAsWav(Buffer.from(inline.data, 'base64'), rate);
  return `data:audio/wav;base64,${wav.toString('base64')}`;
}
