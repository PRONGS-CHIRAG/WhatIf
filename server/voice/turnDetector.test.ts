import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classifyTranscript, TurnDetector, TurnEvent, TURN_TIMING } from './turnDetector.js';

const LOUD = 0.12;
const QUIET = 0.002;
const SPEAKING_VAD = [0.02, 0.01, 0.0, 0.0];
const QUIET_VAD = [0.95, 0.9, 0.75, 0.7];

/** Feed `count` frames with matching VAD steps; returns all events. */
function feed(d: TurnDetector, count: number, rms: number, vad: number[] | null, sink: TurnEvent[]) {
  for (let i = 0; i < count; i++) {
    if (vad) sink.push(...d.pushVad(vad));
    sink.push(...d.pushFrame(rms));
  }
}

const ms = (n: number) => Math.round(n / TURN_TIMING.FRAME_MS);

test('classifyTranscript: punctuation and trailing words', () => {
  assert.equal(classifyTranscript('Can you point me to the vault?'), 'complete');
  assert.equal(classifyTranscript('I love your bread.'), 'complete');
  assert.equal(classifyTranscript('so I was wondering if you could'), 'continuing');
  assert.equal(classifyTranscript('I need to talk to Chloe and'), 'continuing');
  assert.equal(classifyTranscript('Hey there,'), 'continuing');
  assert.equal(classifyTranscript('compliance is espresso'), 'ambiguous');
  // ASR put a "?" on a dangling word: not trusted, overseer decides
  assert.equal(classifyTranscript('so I was wondering if you could?'), 'ambiguous');
});

test('no speech times out deterministically', () => {
  const d = new TurnDetector({ asrAvailable: true });
  const ev: TurnEvent[] = [];
  feed(d, ms(TURN_TIMING.NO_SPEECH_TIMEOUT_MS) + 2, QUIET, QUIET_VAD, ev);
  const noSpeech = ev.find((e) => e.type === 'no_speech');
  assert.ok(noSpeech);
  // first frame boundary at/after the timeout
  assert.equal(
    noSpeech.atMs,
    Math.ceil(TURN_TIMING.NO_SPEECH_TIMEOUT_MS / TURN_TIMING.FRAME_MS) * TURN_TIMING.FRAME_MS
  );
  assert.ok(d.isDone);
});

test('complete sentence commits on punctuation right after the flush', () => {
  const d = new TurnDetector({ asrAvailable: true });
  const ev: TurnEvent[] = [];
  feed(d, ms(1200), LOUD, SPEAKING_VAD, ev);
  ev.push(...d.pushText('Where', 0.1), ...d.pushText('is', 0.4), ...d.pushText('the', 0.6));
  assert.ok(ev.some((e) => e.type === 'speech_start'));
  feed(d, ms(560), QUIET, QUIET_VAD, ev);
  const soft = ev.find((e) => e.type === 'soft_endpoint');
  assert.ok(soft, 'soft endpoint after ~400ms silence and VAD agreement');
  // late word (started while the player was still talking) must NOT resume
  ev.push(...d.pushText('vault?', 0.9));
  assert.ok(!ev.some((e) => e.type === 'resumed'), 'late ASR word is not a resumption');
  ev.push(...d.markStable());
  const commit = ev.find((e) => e.type === 'commit');
  assert.ok(commit && commit.type === 'commit');
  assert.equal(commit.reason, 'punctuation');
  assert.equal(commit.transcript, 'Where is the vault?');
  assert.ok(commit.atMs <= 1200 + 600, `committed at ${commit.atMs}ms`);
});

test('mid-sentence pause asks the overseer and does not commit early', () => {
  const d = new TurnDetector({ asrAvailable: true });
  const ev: TurnEvent[] = [];
  feed(d, ms(1000), LOUD, SPEAKING_VAD, ev);
  ev.push(...d.pushText('so', 0.1), ...d.pushText('I', 0.3), ...d.pushText('was', 0.5), ...d.pushText('thinking', 0.7));
  feed(d, ms(480), QUIET, QUIET_VAD, ev);
  ev.push(...d.markStable());
  const judge = ev.find((e) => e.type === 'judge');
  assert.ok(judge && judge.type === 'judge');
  assert.equal(judge.transcript, 'so I was thinking');
  // overseer: not finished -> cap extends to EXTENDED_HARD_SILENCE_MS
  ev.push(...d.overseerVerdict(judge.version, false));
  feed(d, ms(TURN_TIMING.HARD_SILENCE_MS - 480) + 1, QUIET, QUIET_VAD, ev);
  assert.ok(!ev.some((e) => e.type === 'commit'), 'extended cap holds past the normal hard cap');
  // player resumes speaking
  feed(d, 4, LOUD, SPEAKING_VAD, ev);
  assert.ok(ev.some((e) => e.type === 'resumed'));
  ev.push(...d.pushText('we', 2.6), ...d.pushText('should', 2.8), ...d.pushText('talk', 3.0));
  feed(d, ms(TURN_TIMING.OVERSEER_DEADLINE_MS) + 2, QUIET, QUIET_VAD, ev);
  const commit = ev.find((e) => e.type === 'commit');
  assert.ok(commit && commit.type === 'commit');
  assert.equal(commit.transcript, 'so I was thinking we should talk');
});

test('overseer "complete" commits immediately; stale verdicts are ignored', () => {
  const d = new TurnDetector({ asrAvailable: true });
  const ev: TurnEvent[] = [];
  feed(d, ms(800), LOUD, SPEAKING_VAD, ev);
  ev.push(...d.pushText('compliance', 0.1), ...d.pushText('is', 0.4), ...d.pushText('espresso', 0.6));
  feed(d, ms(480), QUIET, QUIET_VAD, ev);
  ev.push(...d.markStable());
  const judge = ev.find((e) => e.type === 'judge');
  assert.ok(judge && judge.type === 'judge');
  assert.deepEqual(d.overseerVerdict(judge.version - 1, true), [], 'stale verdict ignored');
  const out = d.overseerVerdict(judge.version, true);
  assert.equal(out[0]?.type, 'commit');
  assert.equal(out[0]?.type === 'commit' && out[0].reason, 'overseer');
});

test('overseer deadline commits even if the overseer never answers', () => {
  const d = new TurnDetector({ asrAvailable: true });
  const ev: TurnEvent[] = [];
  feed(d, ms(800), LOUD, SPEAKING_VAD, ev);
  ev.push(...d.pushText('open', 0.1), ...d.pushText('sesame', 0.4));
  feed(d, ms(TURN_TIMING.HARD_SILENCE_MS) + 1, QUIET, QUIET_VAD, ev);
  assert.ok(!ev.some((e) => e.type === 'commit'), 'ambiguous pause gives the overseer until its deadline');
  feed(d, ms(TURN_TIMING.OVERSEER_DEADLINE_MS - TURN_TIMING.HARD_SILENCE_MS) + 1, QUIET, QUIET_VAD, ev);
  const commit = ev.find((e) => e.type === 'commit');
  assert.ok(commit && commit.type === 'commit');
  assert.equal(commit.reason, 'silence');
  // the flush timeout path produced a judge event before the cap
  assert.ok(ev.some((e) => e.type === 'judge'));
});

test('background noise that Gradium VAD rejects never starts a turn', () => {
  const d = new TurnDetector({ asrAvailable: true });
  const ev: TurnEvent[] = [];
  feed(d, ms(TURN_TIMING.NO_SPEECH_TIMEOUT_MS) + 2, LOUD, [0.97, 0.96, 0.9, 0.9], ev);
  assert.ok(!ev.some((e) => e.type === 'speech_start'));
  assert.ok(ev.some((e) => e.type === 'no_speech'));
});

test('energy-only fallback (no ASR) commits after the longer energy pause', () => {
  const d = new TurnDetector({ asrAvailable: false });
  const ev: TurnEvent[] = [];
  feed(d, ms(1000), LOUD, null, ev);
  feed(d, ms(TURN_TIMING.ENERGY_ONLY_SOFT_SILENCE_MS) + 2, QUIET, null, ev);
  const commit = ev.find((e) => e.type === 'commit');
  assert.ok(commit && commit.type === 'commit');
  assert.equal(commit.reason, 'energy_silence');
});

test('quiet syllables mid-sentence do not ratchet the energy gate (noise floor drift)', () => {
  const d = new TurnDetector({ asrAvailable: true });
  const ev: TurnEvent[] = [];
  feed(d, 5, QUIET, QUIET_VAD, ev);
  // 3 s of speech alternating loud vowels and quiet consonants (~25% of level)
  for (let i = 0; i < ms(3000); i++) {
    ev.push(...d.pushVad(SPEAKING_VAD));
    ev.push(...d.pushFrame(i % 3 === 2 ? 0.03 : LOUD));
  }
  assert.ok(!ev.some((e) => e.type === 'soft_endpoint' || e.type === 'commit'));
  // a pause shorter than the hard cap still must not commit
  feed(d, ms(TURN_TIMING.HARD_SILENCE_MS) - 2, QUIET, SPEAKING_VAD, ev);
  assert.ok(!ev.some((e) => e.type === 'commit'), 'silence clock starts at the true end of speech');
});

test('VAD predicting more speech stretches the cap; 900 ms silence still asks the overseer', () => {
  const d = new TurnDetector({ asrAvailable: true });
  const ev: TurnEvent[] = [];
  feed(d, ms(1500), LOUD, SPEAKING_VAD, ev);
  ev.push(...d.pushText('if', 0.8), ...d.pushText('you', 1.0), ...d.pushText('could', 1.2));
  const midSentenceVad = [0.3, 0.15, 0.1, 0.1];
  feed(d, ms(TURN_TIMING.SOFT_FALLBACK_SILENCE_MS) + 1, QUIET, midSentenceVad, ev);
  assert.ok(ev.some((e) => e.type === 'soft_endpoint'), 'fallback soft endpoint at 900 ms');
  feed(d, ms(TURN_TIMING.HARD_SILENCE_MS - TURN_TIMING.SOFT_FALLBACK_SILENCE_MS) + 2, QUIET, midSentenceVad, ev);
  assert.ok(!ev.some((e) => e.type === 'commit'), 'no commit at the normal hard cap');
  feed(d, ms(TURN_TIMING.EXTENDED_HARD_SILENCE_MS - TURN_TIMING.HARD_SILENCE_MS) + 1, QUIET, midSentenceVad, ev);
  const commit = ev.find((e) => e.type === 'commit');
  assert.ok(commit && commit.type === 'commit');
  assert.equal(commit.reason, 'extended_silence');
});

test('unpunctuated but non-dangling transcript waits for the overseer up to its deadline', () => {
  const d = new TurnDetector({ asrAvailable: true });
  const ev: TurnEvent[] = [];
  feed(d, ms(1200), LOUD, SPEAKING_VAD, ev);
  ev.push(...d.pushText('hey', 0.1), ...d.pushText('barney', 0.4), ...d.pushText('nice', 0.7), ...d.pushText('bread', 0.9));
  feed(d, ms(TURN_TIMING.SOFT_FALLBACK_SILENCE_MS) + 1, QUIET, [0.6, 0.5, 0.4, 0.4], ev);
  ev.push(...d.markStable());
  assert.ok(ev.some((e) => e.type === 'judge'));
  feed(d, ms(TURN_TIMING.OVERSEER_DEADLINE_MS - TURN_TIMING.SOFT_FALLBACK_SILENCE_MS), QUIET, [0.6, 0.5, 0.4, 0.4], ev);
  const commit = ev.find((e) => e.type === 'commit');
  assert.ok(commit && commit.type === 'commit');
  assert.equal(commit.reason, 'silence');
  assert.ok(commit.atMs <= 1200 + TURN_TIMING.OVERSEER_DEADLINE_MS + 80);
});

test('max utterance length is enforced', () => {
  const d = new TurnDetector({ asrAvailable: true });
  const ev: TurnEvent[] = [];
  d.pushText('blah', 0);
  feed(d, ms(TURN_TIMING.MAX_TURN_MS) + 2, LOUD, SPEAKING_VAD, ev);
  const commit = ev.find((e) => e.type === 'commit');
  assert.ok(commit && commit.type === 'commit');
  assert.equal(commit.reason, 'max_length');
});

test('identical input produces identical decisions (determinism)', () => {
  const run = () => {
    const d = new TurnDetector({ asrAvailable: true });
    const ev: TurnEvent[] = [];
    feed(d, 12, LOUD, SPEAKING_VAD, ev);
    ev.push(...d.pushText('hello', 0.1));
    feed(d, 30, QUIET, QUIET_VAD, ev);
    return JSON.stringify(ev);
  };
  assert.equal(run(), run());
});
