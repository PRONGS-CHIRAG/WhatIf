/**
 * End-to-end check of the live voice loop against a running server.
 *
 *   npm run dev            (in another terminal)
 *   npm run voice:check
 *
 * Synthesises a spoken line with Gradium, inserts a deliberate mid-sentence
 * pause, and streams it into /api/voice/live in REAL TIME (80 ms frames every
 * 80 ms), exactly like the browser does. Asserts that the pause does not end
 * the turn early, and reports the latency from end-of-speech to first audio.
 */
import 'dotenv/config';
import WebSocket from 'ws';
import { INITIAL_NPCS, INITIAL_WORLD } from '../src/data/bankScenario.js';
import { NpcId } from '../src/types/game.js';
import { GradiumTtsStream } from '../server/voice/gradiumStreams.js';

const PORT = Number(process.env.PORT) || 3000;
const FRAME_BYTES = 3840;
const silence = (ms: number) => Buffer.alloc(Math.round((24000 * ms) / 1000) * 2);

/** Strip leading/trailing near-silence so inserted pauses are exact. */
function trimSilence(pcm: Buffer): Buffer {
  const n = pcm.length / 2;
  const loud = (i: number) => Math.abs(pcm.readInt16LE(i * 2)) > 600;
  let a = 0;
  let b = n - 1;
  while (a < n && !loud(a)) a++;
  while (b > a && !loud(b)) b--;
  const pad = 24000 * 0.03; // keep 30 ms of natural tail
  return pcm.subarray(Math.max(0, a - pad) * 2, Math.min(n, b + pad) * 2);
}

function synth(npcId: NpcId, text: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const tts = new GradiumTtsStream(npcId);
    const chunks: Buffer[] = [];
    tts.on('audio', (c: Buffer) => chunks.push(c));
    tts.on('end', () => resolve(trimSilence(Buffer.concat(chunks))));
    tts.on('error', reject);
    tts.speak(text);
  });
}

async function runScenario(name: string, segments: Buffer[], npcId: NpcId, expectNoCommitBeforeMs: number) {
  const audio = Buffer.concat([silence(300), ...segments, silence(4000)]);
  const speechEndMs = ((audio.length - silence(4000).length) / 2 / 24000) * 1000;
  const ws = new WebSocket(`ws://localhost:${PORT}/api/voice/live`);
  await new Promise<void>((res, rej) => {
    ws.once('open', () => res());
    ws.once('error', rej);
  });

  const t0 = Date.now();
  const log = (...a: unknown[]) => console.log(`  [${String(Date.now() - t0).padStart(5)}ms]`, ...a);
  let commitAt: number | null = null;
  let firstAudioAt: number | null = null;
  let resultAt: number | null = null;
  let transcript = '';
  let reason = '';
  let streaming = true;

  const done = new Promise<void>((resolve) => {
    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        if (firstAudioAt === null && commitAt !== null) {
          firstAudioAt = Date.now() - t0;
          log('first NPC audio chunk');
        }
        return;
      }
      const msg = JSON.parse(data.toString());
      if (msg.type === 'partial') return;
      if (msg.type === 'turn_end') {
        commitAt = Date.now() - t0;
        transcript = msg.transcript;
        reason = msg.reason;
        streaming = false;
        log(`turn_end (${msg.reason}): "${msg.transcript}"`);
      } else if (msg.type === 'reply_text') {
        log(`reply_text: "${msg.text}"`);
      } else if (msg.type === 'result') {
        resultAt = Date.now() - t0;
        log(`result: mood=${msg.data.newMood} trustΔ=${msg.data.trustDelta} heatΔ=${msg.data.heatDelta}`);
      } else if (msg.type === 'metrics') {
        log('metrics', JSON.stringify(msg));
        resolve();
      } else if (msg.type === 'no_speech' || msg.type === 'error') {
        log(msg.type, msg.message || '');
        streaming = false;
        resolve();
      } else {
        log(msg.type);
      }
    });
  });

  ws.send(
    JSON.stringify({ type: 'start', turnId: 1, npcId, worldState: INITIAL_WORLD, npcs: INITIAL_NPCS, muted: false })
  );
  for (let o = 0; o < audio.length && streaming; o += FRAME_BYTES) {
    ws.send(audio.subarray(o, o + FRAME_BYTES));
    await new Promise((r) => setTimeout(r, 80));
  }
  await Promise.race([done, new Promise((r) => setTimeout(r, 30000))]);
  ws.close();

  console.log(`\n${name}`);
  console.log(`  speech ended at ~${Math.round(speechEndMs)}ms of audio`);
  console.log(`  committed at ${commitAt}ms (${reason}) → end-of-speech→commit ${commitAt !== null ? commitAt - Math.round(speechEndMs) : '-'}ms`);
  console.log(`  end-of-speech→first NPC audio: ${firstAudioAt !== null ? firstAudioAt - Math.round(speechEndMs) : '-'}ms`);
  console.log(`  end-of-speech→game result: ${resultAt !== null ? resultAt - Math.round(speechEndMs) : '-'}ms`);
  const earlyCommit = commitAt !== null && commitAt < expectNoCommitBeforeMs;
  if (earlyCommit) console.log(`  ✗ FAIL: committed during the mid-sentence pause`);
  else console.log(`  ✓ no premature commit`);
  return { transcript, earlyCommit, ok: commitAt !== null && !earlyCommit };
}

async function main() {
  console.log('Synthesising test speech with Gradium...');
  // sequential: the Gradium plan allows only a couple of concurrent sessions
  // the "player" lines are synthesised with Jamie's voice; any voice works
  const a = await synth('jamie', 'So I was wondering if you could');
  const b = await synth('jamie', 'tell me where Richard keeps his keycard.');
  const c = await synth('jamie', 'Hey Jamie, I love your team scarf!');
  await new Promise((r) => setTimeout(r, 1000));

  const r1 = await runScenario('Scenario A — single complete sentence', [c], 'jamie', 0);
  // 1.3 s pause in the middle of the sentence must NOT end the turn
  const pauseStart = 300 + (a.length / 2 / 24000) * 1000;
  const r2 = await runScenario('Scenario B — mid-sentence pause (1.3 s)', [a, silence(1300), b], 'richard', pauseStart + 1300);
  const passed = r1.ok && r2.ok && /key ?card/i.test(r2.transcript);
  console.log(passed ? '\nPASS' : '\nFAIL');
  process.exit(passed ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
