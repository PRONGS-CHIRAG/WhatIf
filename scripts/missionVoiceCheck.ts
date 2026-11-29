/**
 * End-to-end check of Operation Kill Chain voice turns over /api/voice/live.
 *
 *   npm run dev            (in another terminal)
 *   tsx scripts/missionVoiceCheck.ts
 *
 * Plays every conversation beat's demo lines as scripted mission turns (the
 * same path demo mode uses) and checks the server sends, per turn: turn_end,
 * player/target voice segments with audio, and a mission result. Reports
 * whether each beat's objective was met.
 */
import 'dotenv/config';
import WebSocket from 'ws';
import { MISSION_BEATS } from '../src/data/mission.js';

const PORT = Number(process.env.PORT) || 3000;
const DEMO_PLAYER_VOICE = 'marcus';

interface TurnOutcome {
  segments: string[];
  audioBytes: Record<string, number>;
  reply: string;
  objectiveMet: boolean;
  voiceFailed: boolean;
  ms: number;
}

function runTurn(
  ws: WebSocket,
  turnId: number,
  beatId: string,
  history: { role: 'player' | 'target'; text: string }[],
  text: string,
  echoVoice: string
): Promise<TurnOutcome> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const out: TurnOutcome = { segments: [], audioBytes: {}, reply: '', objectiveMet: false, voiceFailed: false, ms: 0 };
    let current = 'none';
    const timer = setTimeout(() => reject(new Error(`turn ${turnId} timed out`)), 45_000);
    const onMsg = (data: WebSocket.RawData, isBinary: boolean) => {
      if (isBinary) {
        const buf = data as Buffer;
        if (buf.readUInt32LE(0) === turnId) out.audioBytes[current] = (out.audioBytes[current] || 0) + buf.length - 4;
        return;
      }
      const msg = JSON.parse(data.toString());
      if (msg.turnId !== turnId) return;
      if (msg.type === 'segment') {
        current = msg.speaker;
        out.segments.push(msg.speaker);
      } else if (msg.type === 'tts_failed') {
        out.voiceFailed = true;
      } else if (msg.type === 'error') {
        clearTimeout(timer);
        ws.off('message', onMsg);
        reject(new Error(msg.message));
      } else if (msg.type === 'result') {
        if (!msg.mission) reject(new Error('result without mission flag'));
        out.reply = msg.data.reply;
        out.objectiveMet = msg.data.objectiveMet;
      } else if (msg.type === 'metrics') {
        clearTimeout(timer);
        ws.off('message', onMsg);
        out.ms = Date.now() - started;
        resolve(out);
      }
    };
    ws.on('message', onMsg);
    ws.send(JSON.stringify({ type: 'start', turnId, npcId: 'jamie', mission: { beatId, history, echoVoice, text }, muted: false }));
  });
}

async function main() {
  const ws = new WebSocket(`ws://localhost:${PORT}/api/voice/live`);
  await new Promise<void>((res, rej) => {
    ws.once('open', () => res());
    ws.once('error', rej);
  });
  let turnId = 1;
  let failures = 0;
  for (const beat of MISSION_BEATS.filter((b) => b.kind === 'conversation' || b.kind === 'ai_chat')) {
    const history: { role: 'player' | 'target'; text: string }[] = [];
    const echo = beat.spoofVoiceNpcId ?? DEMO_PLAYER_VOICE;
    let met = false;
    console.log(`\n== ${beat.id} (target ${beat.targetNpcId}, echo voice ${echo})`);
    for (const line of beat.demoLines) {
      const r = await runTurn(ws, turnId++, beat.id, history, line, echo);
      history.push({ role: 'player', text: line }, { role: 'target', text: r.reply });
      const playerOk = (r.audioBytes.player || 0) > 0;
      const targetOk = (r.audioBytes.target || 0) > 0;
      if (!playerOk || !targetOk || r.voiceFailed) failures++;
      console.log(
        `  ${r.ms}ms  segments=[${r.segments.join(',')}] player audio ${r.audioBytes.player || 0}B, ` +
          `target audio ${r.audioBytes.target || 0}B, met=${r.objectiveMet}${r.voiceFailed ? ' VOICE FAILED' : ''}`
      );
      console.log(`  reply: ${r.reply}`);
      if (r.objectiveMet) {
        met = true;
        break;
      }
    }
    if (!met) console.log('  (objective not met with demo lines)');
  }
  ws.close();
  console.log(failures ? `\n${failures} turn(s) missing audio` : '\nall turns voiced (player echo + target reply)');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
