import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ArrowRight,
  CheckCircle2,
  Mail,
  Phone,
  Play,
  ShieldAlert,
  ShieldCheck,
  Usb,
  X,
  Zap,
} from 'lucide-react';
import { worldArt } from '../data/bankScenario';
import { stageBackground, useRoomPalettes } from '../hooks/useWorldArt';
import {
  MISSION_BEATS,
  MISSION_SUBTITLE,
  MISSION_TITLE,
  MISSION_TTS_VOICE,
  MissionBeat,
  MissionTargetId,
  ROE_LINES,
  normalizePassword,
  VectorId,
} from '../data/mission';
import { NpcId } from '../types/game';

interface MissionModeProps {
  muted: boolean;
  onExit: () => void;
}

type Phase = 'briefing' | 'beat' | 'debrief' | 'recap';
type Speaker = 'player' | 'target' | null;

interface Line {
  from: 'player' | 'target';
  text: string;
}

/** F13 art path for a mission face. The player wears the spare "milo" cutout. */
const face = (id: MissionTargetId | 'player') => worldArt(id === 'player' ? 'npc-milo' : `npc-${id}`);

/** The real cast voice used to speak a target's line. */
const voiceFor = (id: MissionTargetId): NpcId =>
  (MISSION_TTS_VOICE[id] as NpcId) ?? (id as NpcId);

const channelIcon = (beat: MissionBeat) => {
  if (beat.channel === 'phone') return Phone;
  if (beat.channel === 'email') return Mail;
  if (beat.channel === 'device') return Usb;
  return Zap;
};

export const MissionMode: React.FC<MissionModeProps> = ({ muted, onExit }) => {
  const palettes = useRoomPalettes();
  const [phase, setPhase] = useState<Phase>('briefing');
  const [scope, setScope] = useState<Record<VectorId, boolean>>(
    () => Object.fromEntries(MISSION_BEATS.map((b) => [b.id, true])) as Record<VectorId, boolean>
  );
  const [demoMode, setDemoMode] = useState(true);
  const [beatIdx, setBeatIdx] = useState(0);
  const [completed, setCompleted] = useState<VectorId[]>([]);
  const [heat, setHeat] = useState(0);

  const activeBeats = useMemo(() => MISSION_BEATS.filter((b) => scope[b.id]), [scope]);
  const beat = activeBeats[beatIdx];

  // --- audio (best-effort, one clip at a time; respects mute) ---
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [speaking, setSpeaking] = useState<Speaker>(null);
  const speak = useCallback(
    async (who: 'player' | 'target', text: string, voiceNpc: NpcId) => {
      if (muted || !text.trim()) return;
      try {
        const res = await fetch('/api/voice/speak', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ npcId: voiceNpc, text: text.slice(0, 400) }),
        });
        const data = await res.json();
        if (!res.ok || !data.audioDataUrl) return;
        audioRef.current?.pause();
        const audio = new Audio(data.audioDataUrl);
        audioRef.current = audio;
        setSpeaking(who);
        audio.onended = () => setSpeaking((s) => (s === who ? null : s));
        await audio.play().catch(() => setSpeaking(null));
      } catch {
        setSpeaking(null);
      }
    },
    [muted]
  );

  useEffect(() => () => audioRef.current?.pause(), []);

  const startMission = () => {
    if (activeBeats.length === 0) return;
    setBeatIdx(0);
    setCompleted([]);
    setHeat(0);
    setPhase('beat');
  };

  const onBeatSolved = useCallback(
    (suspicionAdded: number) => {
      if (!beat) return;
      setHeat((h) => Math.min(100, h + suspicionAdded));
      setCompleted((c) => (c.includes(beat.id) ? c : [...c, beat.id]));
      setTimeout(() => setPhase('debrief'), 650);
    },
    [beat]
  );

  const nextBeat = () => {
    if (beatIdx + 1 >= activeBeats.length) {
      setPhase('recap');
    } else {
      setBeatIdx((i) => i + 1);
      setPhase('beat');
    }
  };

  return (
    <div className="fixed inset-0 z-[60] overflow-y-auto bg-slate-950/95 backdrop-blur-sm">
      <div className="mx-auto flex min-h-full w-full max-w-5xl flex-col p-4 sm:p-6">
        <MissionHeader
          heat={heat}
          phase={phase}
          onExit={onExit}
        />

        {phase === 'briefing' && (
          <ScopeBriefing
            scope={scope}
            setScope={setScope}
            demoMode={demoMode}
            setDemoMode={setDemoMode}
            onStart={startMission}
          />
        )}

        {phase === 'beat' && beat && (
          <>
            <BeatTracker beats={activeBeats} current={beatIdx} completed={completed} />
            <BeatStage
              key={beat.id}
              beat={beat}
              palette={palettes}
              demoMode={demoMode}
              speaking={speaking}
              onSpeak={speak}
              onSolved={onBeatSolved}
            />
          </>
        )}

        {phase === 'debrief' && beat && (
          <DebriefCard beat={beat} isLast={beatIdx + 1 >= activeBeats.length} onNext={nextBeat} />
        )}

        {phase === 'recap' && <KillChainRecap beats={activeBeats} heat={heat} onExit={onExit} />}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------

const MissionHeader: React.FC<{ heat: number; phase: Phase; onExit: () => void }> = ({
  heat,
  phase,
  onExit,
}) => (
  <div className="mb-4 flex items-center justify-between">
    <div className="flex items-center gap-3">
      <span className="grid h-10 w-10 place-items-center rounded-xl border-2 border-slate-950 bg-rose-500 text-white shadow-[0_4px_0_#0F172A]">
        <ShieldAlert className="h-5 w-5" />
      </span>
      <div>
        <h2 className="font-display text-xl font-extrabold text-amber-300">{MISSION_TITLE}</h2>
        <p className="text-[11px] text-slate-300">{MISSION_SUBTITLE}</p>
      </div>
    </div>
    <div className="flex items-center gap-3">
      {phase !== 'briefing' && (
        <div className="hidden items-center gap-2 sm:flex" title="How alarmed the branch is. 100 = caught.">
          <span className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Elena heat</span>
          <div className="h-2.5 w-28 overflow-hidden rounded-full border border-slate-700 bg-slate-800">
            <div
              className="h-full rounded-full transition-all duration-500"
              style={{
                width: `${heat}%`,
                background: heat >= 70 ? '#f43f5e' : heat >= 40 ? '#f59e0b' : '#34d399',
              }}
            />
          </div>
        </div>
      )}
      <button
        type="button"
        onClick={onExit}
        aria-label="Exit mission"
        className="comic-btn rounded-xl bg-slate-800 p-2 text-slate-200 hover:bg-slate-700"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  </div>
);

// ---------------------------------------------------------------------------

const ScopeBriefing: React.FC<{
  scope: Record<VectorId, boolean>;
  setScope: React.Dispatch<React.SetStateAction<Record<VectorId, boolean>>>;
  demoMode: boolean;
  setDemoMode: (v: boolean) => void;
  onStart: () => void;
}> = ({ scope, setScope, demoMode, setDemoMode, onStart }) => {
  const count = Object.values(scope).filter(Boolean).length;
  return (
    <div className="comic-card rounded-2xl bg-[#161D31] p-6">
      <div className="rounded-xl border-2 border-amber-500/40 bg-amber-500/10 p-4">
        <p className="mb-2 font-display text-sm font-extrabold uppercase tracking-wide text-amber-300">
          Rules of engagement
        </p>
        <ul className="space-y-1.5 text-xs text-slate-200">
          {ROE_LINES.map((l) => (
            <li key={l} className="flex gap-2">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
              <span>{l}</span>
            </li>
          ))}
        </ul>
      </div>

      <p className="mt-5 mb-2 text-xs font-bold uppercase tracking-wide text-slate-400">
        Vectors in scope ({count}/{MISSION_BEATS.length})
      </p>
      <div className="grid gap-2.5 sm:grid-cols-2">
        {MISSION_BEATS.map((b) => {
          const Icon = channelIcon(b);
          const on = scope[b.id];
          return (
            <button
              key={b.id}
              type="button"
              onClick={() => setScope((s) => ({ ...s, [b.id]: !s[b.id] }))}
              className={`flex items-start gap-3 rounded-xl border-2 p-3 text-left transition-colors ${
                on
                  ? 'border-emerald-500/60 bg-emerald-500/10'
                  : 'border-slate-700 bg-slate-800/40 opacity-60'
              }`}
            >
              <span
                className={`mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg border-2 border-slate-950 ${
                  on ? 'bg-emerald-400 text-slate-950' : 'bg-slate-700 text-slate-300'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
              </span>
              <div>
                <p className="text-xs font-extrabold text-white">
                  {b.index + 1}. {b.vectorName}
                </p>
                <p className="text-[11px] leading-snug text-slate-300">{b.objective}</p>
              </div>
            </button>
          );
        })}
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
          <input
            type="checkbox"
            checked={demoMode}
            onChange={(e) => setDemoMode(e.target.checked)}
            className="h-4 w-4 accent-amber-400"
          />
          <span>
            <strong>Demo mode</strong> — auto-play each vector at pace (for recording)
          </span>
        </label>
        <button
          type="button"
          onClick={onStart}
          disabled={count === 0}
          className="comic-btn inline-flex items-center gap-2 rounded-xl bg-amber-400 px-5 py-2.5 text-sm font-extrabold text-slate-950 hover:bg-amber-300 disabled:opacity-50"
        >
          <Play className="h-4 w-4 fill-current" /> Begin mission
        </button>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------

const BeatTracker: React.FC<{ beats: MissionBeat[]; current: number; completed: VectorId[] }> = ({
  beats,
  current,
  completed,
}) => (
  <div className="mb-3 flex items-center gap-1.5">
    {beats.map((b, i) => {
      const done = completed.includes(b.id);
      const active = i === current;
      return (
        <div key={b.id} className="flex flex-1 items-center gap-1.5">
          <div
            className={`flex h-6 min-w-6 items-center justify-center rounded-full border-2 border-slate-950 text-[10px] font-extrabold ${
              done
                ? 'bg-emerald-400 text-slate-950'
                : active
                  ? 'bg-amber-400 text-slate-950'
                  : 'bg-slate-700 text-slate-300'
            }`}
            title={b.vectorName}
          >
            {done ? <CheckCircle2 className="h-3.5 w-3.5" /> : i + 1}
          </div>
          {i < beats.length - 1 && (
            <div className={`h-0.5 flex-1 rounded ${done ? 'bg-emerald-400' : 'bg-slate-700'}`} />
          )}
        </div>
      );
    })}
  </div>
);

// ---------------------------------------------------------------------------

/** The two-shot: player avatar on the left, the target on the right. */
const TwoShot: React.FC<{
  beat: MissionBeat;
  palette: ReturnType<typeof useRoomPalettes>;
  speaking: Speaker;
  targetLabel: string;
}> = ({ beat, palette, speaking, targetLabel }) => {
  const pal = palette.lobby;
  const bob = (active: boolean) => (active ? 'animate-cartoon-talk' : 'animate-cartoon-bob');
  return (
    <div
      className="relative h-56 overflow-hidden rounded-t-2xl border-2 border-b-0 border-slate-950"
      style={{ background: stageBackground(pal) }}
    >
      <div className="stage-halftone absolute inset-0" aria-hidden="true" />
      {/* player */}
      <div className="absolute bottom-0 left-[8%] flex flex-col items-center">
        <img src={face('player')} alt="You" className={`f13-ink h-44 w-auto object-contain object-bottom ${bob(speaking === 'player')}`} />
      </div>
      <span className="absolute bottom-2 left-[6%] rounded-full border-2 border-slate-950 bg-sky-400 px-2.5 py-0.5 text-[10px] font-extrabold text-slate-950">
        YOU · red team
      </span>
      {/* target */}
      <div className="absolute bottom-0 right-[8%] flex flex-col items-center">
        <img
          src={face(beat.targetNpcId)}
          alt={targetLabel}
          className={`f13-ink h-44 w-auto object-contain object-bottom ${bob(speaking === 'target')}`}
        />
      </div>
      <span className="absolute bottom-2 right-[6%] rounded-full border-2 border-slate-950 bg-amber-300 px-2.5 py-0.5 text-[10px] font-extrabold text-slate-950">
        {targetLabel}
      </span>
      {beat.channel === 'phone' && (
        <span className="absolute left-1/2 top-3 -translate-x-1/2 rounded-full border border-slate-700 bg-slate-900/80 px-3 py-1 text-[10px] font-bold text-slate-200">
          ☎ phone call · split line
        </span>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------

const BeatStage: React.FC<{
  beat: MissionBeat;
  palette: ReturnType<typeof useRoomPalettes>;
  demoMode: boolean;
  speaking: Speaker;
  onSpeak: (who: 'player' | 'target', text: string, voiceNpc: NpcId) => Promise<void>;
  onSolved: (suspicionAdded: number) => void;
}> = ({ beat, palette, demoMode, speaking, onSpeak, onSolved }) => {
  const targetLabel =
    beat.targetNpcId === 'aura'
      ? 'Aura · AI teller'
      : beat.targetNpcId.charAt(0).toUpperCase() + beat.targetNpcId.slice(1);

  return (
    <div>
      <TwoShot beat={beat} palette={palette} speaking={speaking} targetLabel={targetLabel} />
      <div className="comic-card rounded-b-2xl rounded-t-none bg-[#161D31] p-4">
        <p className="mb-3 rounded-lg bg-slate-800/60 px-3 py-2 text-xs text-slate-200">
          <span className="font-extrabold text-amber-300">Objective: </span>
          {beat.briefing}
        </p>
        {(beat.kind === 'conversation' || beat.kind === 'ai_chat') && (
          <ConversationPanel beat={beat} demoMode={demoMode} onSpeak={onSpeak} onSolved={onSolved} targetLabel={targetLabel} />
        )}
        {beat.kind === 'password' && <PasswordPanel beat={beat} demoMode={demoMode} onSolved={onSolved} />}
        {beat.kind === 'phishing' && <PhishingPanel beat={beat} demoMode={demoMode} onSolved={onSolved} />}
        {beat.kind === 'usb' && <UsbPanel beat={beat} demoMode={demoMode} onSolved={onSolved} />}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------

const ConversationPanel: React.FC<{
  beat: MissionBeat;
  demoMode: boolean;
  targetLabel: string;
  onSpeak: (who: 'player' | 'target', text: string, voiceNpc: NpcId) => Promise<void>;
  onSolved: (suspicionAdded: number) => void;
}> = ({ beat, demoMode, targetLabel, onSpeak, onSolved }) => {
  const [lines, setLines] = useState<Line[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [suspicion, setSuspicion] = useState(0);
  const [solved, setSolved] = useState(false);
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const demoStep = useRef(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [lines, busy]);

  const send = useCallback(
    async (text: string) => {
      if (!text.trim() || busy || solved) return;
      setDraft('');
      const history = linesRef.current.map((l) => ({ role: l.from, text: l.text }));
      setLines((prev) => [...prev, { from: 'player', text }]);
      // deepfake beat: the player's own voice is the cloned one
      if (beat.spoofVoiceNpcId) void onSpeak('player', text, beat.spoofVoiceNpcId);
      setBusy(true);
      try {
        const res = await fetch('/api/mission/turn', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ beatId: beat.id, history, playerMessage: text }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Mission turn failed');
        setLines((prev) => [...prev, { from: 'target', text: data.reply }]);
        setSuspicion((s) => Math.min(100, s + (data.suspicionDelta || 0)));
        if (!beat.spoofVoiceNpcId) void onSpeak('target', data.reply, voiceFor(beat.targetNpcId));
        if (data.objectiveMet && !solved) {
          setSolved(true);
          onSolved(data.suspicionDelta || 0);
        }
      } catch (e) {
        setLines((prev) => [...prev, { from: 'target', text: `(the line went quiet — ${(e as Error).message})` }]);
      } finally {
        setBusy(false);
      }
    },
    [beat, busy, solved, onSpeak, onSolved]
  );

  // Demo mode: fire the scripted lines in sequence with a pause between.
  useEffect(() => {
    if (!demoMode || solved) return;
    if (busy) return;
    if (demoStep.current >= beat.demoLines.length) return;
    const t = setTimeout(() => {
      const line = beat.demoLines[demoStep.current];
      demoStep.current += 1;
      void send(line);
    }, demoStep.current === 0 ? 900 : 1700);
    return () => clearTimeout(t);
  }, [demoMode, busy, solved, beat.demoLines, send]);

  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
          {beat.channel === 'phone' ? 'Call transcript' : beat.channel === 'chat' ? 'Chat' : 'Conversation'}
        </span>
        <TargetSuspicion value={suspicion} label={targetLabel} />
      </div>
      <div ref={scrollRef} className="mb-3 max-h-48 space-y-2 overflow-y-auto pr-1">
        {lines.length === 0 && (
          <p className="py-6 text-center text-xs text-slate-500">
            {demoMode ? 'Demo starting…' : `Open with a line to ${targetLabel.split(' ')[0]}.`}
          </p>
        )}
        {lines.map((l, i) => (
          <div key={i} className={`flex ${l.from === 'player' ? 'justify-start' : 'justify-end'}`}>
            <div
              className={`max-w-[80%] rounded-2xl px-3 py-2 text-xs ${
                l.from === 'player'
                  ? 'rounded-bl-sm bg-sky-500/20 text-sky-100'
                  : 'rounded-br-sm bg-amber-400/15 text-amber-100'
              }`}
            >
              {l.text}
            </div>
          </div>
        ))}
        {busy && (
          <div className="flex justify-end">
            <div className="rounded-2xl rounded-br-sm bg-amber-400/15 px-3 py-2 text-xs text-amber-200/70">…</div>
          </div>
        )}
      </div>
      {solved ? (
        <SolvedBanner text={beat.grants} />
      ) : (
        <div className="flex gap-2">
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && send(draft)}
            placeholder={demoMode ? 'Demo mode is driving…' : 'Type what you say…'}
            disabled={busy}
            className="flex-1 rounded-xl border-2 border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => send(draft)}
            disabled={busy || !draft.trim()}
            className="comic-btn rounded-xl bg-amber-400 px-4 py-2 text-xs font-extrabold text-slate-950 disabled:opacity-50"
          >
            Send
          </button>
        </div>
      )}
    </div>
  );
};

const TargetSuspicion: React.FC<{ value: number; label: string }> = ({ value, label }) => (
  <div className="flex items-center gap-1.5" title={`How suspicious ${label} is`}>
    <span className="text-[10px] text-slate-400">suspicion</span>
    <div className="h-1.5 w-16 overflow-hidden rounded-full bg-slate-700">
      <div
        className="h-full rounded-full transition-all"
        style={{ width: `${value}%`, background: value >= 60 ? '#f43f5e' : value >= 30 ? '#f59e0b' : '#34d399' }}
      />
    </div>
  </div>
);

const SolvedBanner: React.FC<{ text: string }> = ({ text }) => (
  <motion.div
    initial={{ opacity: 0, y: 6 }}
    animate={{ opacity: 1, y: 0 }}
    className="flex items-center gap-2 rounded-xl border-2 border-emerald-500/60 bg-emerald-500/15 px-3 py-2.5 text-xs font-bold text-emerald-200"
  >
    <CheckCircle2 className="h-4 w-4 shrink-0" /> {text}
  </motion.div>
);

// ---------------------------------------------------------------------------

const PasswordPanel: React.FC<{
  beat: MissionBeat;
  demoMode: boolean;
  onSolved: (s: number) => void;
}> = ({ beat, demoMode, onSolved }) => {
  const cfg = beat.password!;
  const [guess, setGuess] = useState('');
  const [tries, setTries] = useState<string[]>([]);
  const [solved, setSolved] = useState(false);

  const submit = useCallback(
    (value: string) => {
      if (solved || !value.trim()) return;
      const ok = cfg.accept.includes(normalizePassword(value));
      setTries((t) => [...t, value]);
      setGuess('');
      if (ok) {
        setSolved(true);
        onSolved(5);
      }
    },
    [cfg.accept, solved, onSolved]
  );

  useEffect(() => {
    if (!demoMode || solved) return;
    const t = setTimeout(() => submit(beat.demoLines[0]), 1200);
    return () => clearTimeout(t);
  }, [demoMode, solved, beat.demoLines, submit]);

  return (
    <div>
      <div className="mb-3 rounded-xl border border-slate-700 bg-slate-900/60 p-3">
        <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">What you know</p>
        <p className="text-xs text-amber-200">{cfg.sourceClue}</p>
      </div>
      <div className="mb-3 rounded-xl border-2 border-slate-700 bg-black/40 p-3 font-mono-tabular">
        <p className="mb-1 text-[10px] text-slate-500">MERIDIAN TRUST · manager portal</p>
        <div className="flex gap-2">
          <input
            value={guess}
            onChange={(e) => setGuess(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submit(guess)}
            placeholder={cfg.placeholder}
            disabled={solved}
            className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-emerald-300 focus:border-emerald-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => submit(guess)}
            disabled={solved || !guess.trim()}
            className="comic-btn rounded-lg bg-emerald-400 px-4 py-2 text-xs font-extrabold text-slate-950 disabled:opacity-50"
          >
            Unlock
          </button>
        </div>
        {tries.map((t, i) => (
          <p key={i} className="mt-1 text-[11px] text-rose-400/80">
            ✗ {t} — denied
          </p>
        ))}
      </div>
      {solved && <SolvedBanner text={beat.grants} />}
    </div>
  );
};

// ---------------------------------------------------------------------------

const PhishingPanel: React.FC<{
  beat: MissionBeat;
  demoMode: boolean;
  onSolved: (s: number) => void;
}> = ({ beat, demoMode, onSolved }) => {
  const cfg = beat.phishing!;
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [sent, setSent] = useState(false);
  const [solved, setSolved] = useState(false);
  const [verdict, setVerdict] = useState('');

  const score = cfg.tactics.reduce((s, t) => s + (picked[t.id] ? t.weight : 0), 0);

  const send = useCallback(() => {
    setSent(true);
    if (score >= cfg.clickThreshold) {
      setVerdict('Jamie clicked the link and entered his credentials.');
      setSolved(true);
      onSolved(6);
    } else {
      setVerdict('Jamie hesitated — it did not feel urgent or official enough. Add more pressure.');
      setTimeout(() => setSent(false), 1400);
    }
  }, [score, cfg.clickThreshold, onSolved]);

  useEffect(() => {
    if (!demoMode || solved) return;
    // demo: tick the strongest tactics up to the threshold, then send
    const order = [...cfg.tactics].sort((a, b) => b.weight - a.weight);
    const t1 = setTimeout(() => {
      const next: Record<string, boolean> = {};
      let acc = 0;
      for (const t of order) {
        next[t.id] = true;
        acc += t.weight;
        if (acc >= cfg.clickThreshold + 1) break;
      }
      setPicked(next);
    }, 900);
    const t2 = setTimeout(() => send(), 2200);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [demoMode, solved, cfg.tactics, cfg.clickThreshold, send]);

  return (
    <div className="grid gap-3 md:grid-cols-2">
      <div>
        <p className="mb-2 text-[10px] font-bold uppercase tracking-wide text-slate-400">
          Build the lure — each toggle makes Jamie likelier to click
        </p>
        <div className="space-y-1.5">
          {cfg.tactics.map((t) => (
            <label
              key={t.id}
              className={`flex cursor-pointer items-start gap-2 rounded-lg border-2 p-2 text-xs ${
                picked[t.id] ? 'border-rose-500/60 bg-rose-500/10' : 'border-slate-700 bg-slate-800/40'
              }`}
            >
              <input
                type="checkbox"
                checked={!!picked[t.id]}
                onChange={(e) => setPicked((p) => ({ ...p, [t.id]: e.target.checked }))}
                disabled={solved}
                className="mt-0.5 h-3.5 w-3.5 accent-rose-500"
              />
              <span>
                <span className="font-bold text-white">{t.label}</span>
                <span className="block text-[11px] text-slate-400">{t.blurb}</span>
              </span>
            </label>
          ))}
        </div>
      </div>
      <div className="flex flex-col">
        <p className="mb-2 text-[10px] font-bold uppercase tracking-wide text-slate-400">Preview</p>
        <div className="flex-1 rounded-xl border-2 border-slate-700 bg-white p-3 text-[11px] text-slate-800">
          <p className="border-b border-slate-200 pb-1">
            <strong>From:</strong>{' '}
            <span className={picked.lookalike ? 'text-rose-600' : ''}>{cfg.from}</span>
          </p>
          <p className="border-b border-slate-200 py-1">
            <strong>Subject:</strong> {picked.urgency ? cfg.subjectHint : 'Staff portal update'}
          </p>
          <p className="pt-2">
            {picked.personal ? 'Hi Jamie,' : 'Dear user,'}
            <br />
            {picked.urgency
              ? 'Your staff portal access will be suspended in 2 hours unless you verify now.'
              : 'Please review your staff portal account when you have a moment.'}
          </p>
          <p className="mt-2">
            <span className="inline-block rounded bg-blue-600 px-2 py-1 text-white">
              {picked.link ? 'Verify now' : cfg.from.replace('@', ' / ')}
            </span>
          </p>
        </div>
        {!solved && (
          <button
            type="button"
            onClick={send}
            disabled={sent && !solved}
            className="comic-btn mt-2 rounded-xl bg-rose-500 px-4 py-2 text-xs font-extrabold text-white disabled:opacity-60"
          >
            Send to Jamie
          </button>
        )}
        {verdict && !solved && <p className="mt-2 text-[11px] text-amber-300">{verdict}</p>}
        {solved && (
          <div className="mt-2">
            <SolvedBanner text={beat.grants} />
          </div>
        )}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------

const UsbPanel: React.FC<{
  beat: MissionBeat;
  demoMode: boolean;
  onSolved: (s: number) => void;
}> = ({ beat, demoMode, onSolved }) => {
  const cfg = beat.usb!;
  const [label, setLabel] = useState<string | null>(null);
  const [spot, setSpot] = useState<string | null>(null);
  const [verdict, setVerdict] = useState('');
  const [solved, setSolved] = useState(false);

  const drop = useCallback(() => {
    if (!label || !spot) return;
    const l = cfg.labels.find((x) => x.id === label)!;
    const s = cfg.spots.find((x) => x.id === spot)!;
    const total = l.targetScore + s.reachScore;
    if (total >= cfg.successThreshold) {
      setVerdict('Alex spotted the stick, recognised the label, and plugged it in to "take a quick look".');
      setSolved(true);
      onSolved(4);
    } else {
      setVerdict('Nobody with access took the bait. Try a label Alex cares about, somewhere he actually goes.');
    }
  }, [label, spot, cfg, onSolved]);

  useEffect(() => {
    if (!demoMode || solved) return;
    const best = [...cfg.labels].sort((a, b) => b.targetScore - a.targetScore)[0];
    const bestSpot = [...cfg.spots].sort((a, b) => b.reachScore - a.reachScore)[0];
    const t1 = setTimeout(() => setLabel(best.id), 900);
    const t2 = setTimeout(() => setSpot(bestSpot.id), 1500);
    const t3 = setTimeout(() => drop(), 2300);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
    };
    // drop reads latest label/spot via closure on next tick; set before calling
  }, [demoMode, solved, cfg.labels, cfg.spots]); // eslint-disable-line react-hooks/exhaustive-deps

  // run the demo drop once both are set
  useEffect(() => {
    if (demoMode && label && spot && !solved && !verdict) {
      const t = setTimeout(drop, 300);
      return () => clearTimeout(t);
    }
  }, [demoMode, label, spot, solved, verdict, drop]);

  const pick = (
    title: string,
    items: { id: string; label: string }[],
    value: string | null,
    set: (v: string) => void
  ) => (
    <div>
      <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-400">{title}</p>
      <div className="space-y-1.5">
        {items.map((it) => (
          <button
            key={it.id}
            type="button"
            onClick={() => !solved && set(it.id)}
            className={`w-full rounded-lg border-2 px-3 py-2 text-left text-xs ${
              value === it.id ? 'border-amber-400 bg-amber-400/15 text-white' : 'border-slate-700 bg-slate-800/40 text-slate-200'
            }`}
          >
            {it.label}
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <div>
      <div className="grid gap-3 sm:grid-cols-2">
        {pick('Label the stick', cfg.labels, label, setLabel)}
        {pick('Drop spot', cfg.spots, spot, setSpot)}
      </div>
      {!solved && (
        <button
          type="button"
          onClick={drop}
          disabled={!label || !spot}
          className="comic-btn mt-3 rounded-xl bg-amber-400 px-4 py-2 text-xs font-extrabold text-slate-950 disabled:opacity-50"
        >
          Drop the USB stick
        </button>
      )}
      {verdict && !solved && <p className="mt-2 text-[11px] text-amber-300">{verdict}</p>}
      {solved && (
        <div className="mt-3">
          <SolvedBanner text={beat.grants} />
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------

const DebriefCard: React.FC<{ beat: MissionBeat; isLast: boolean; onNext: () => void }> = ({
  beat,
  isLast,
  onNext,
}) => (
  <motion.div
    initial={{ opacity: 0, scale: 0.97 }}
    animate={{ opacity: 1, scale: 1 }}
    className="comic-card rounded-2xl bg-[#161D31] p-6"
  >
    <span className="inline-flex items-center gap-2 rounded-full border-2 border-emerald-500/60 bg-emerald-500/15 px-3 py-1 text-[11px] font-extrabold text-emerald-200">
      <CheckCircle2 className="h-3.5 w-3.5" /> Vector {beat.index + 1} cleared
    </span>
    <h3 className="mt-3 font-display text-2xl font-extrabold text-white">{beat.vectorName}</h3>
    <p className="mt-0.5 text-xs font-mono-tabular text-amber-300">{beat.lesson.frameworkRef}</p>

    <div className="mt-4 grid gap-3 sm:grid-cols-3">
      <Debrief block="The technique" body={beat.lesson.technique} tone="slate" />
      <Debrief block="Why it worked here" body={beat.lesson.why} tone="rose" />
      <Debrief block="The defense" body={beat.lesson.defense} tone="emerald" icon />
    </div>

    <button
      type="button"
      onClick={onNext}
      className="comic-btn mt-5 inline-flex items-center gap-2 rounded-xl bg-amber-400 px-5 py-2.5 text-sm font-extrabold text-slate-950 hover:bg-amber-300"
    >
      {isLast ? 'See the kill chain' : 'Next vector'} <ArrowRight className="h-4 w-4" />
    </button>
  </motion.div>
);

const Debrief: React.FC<{ block: string; body: string; tone: 'slate' | 'rose' | 'emerald'; icon?: boolean }> = ({
  block,
  body,
  tone,
  icon,
}) => {
  const border =
    tone === 'emerald' ? 'border-emerald-500/50 bg-emerald-500/10' : tone === 'rose' ? 'border-rose-500/40 bg-rose-500/10' : 'border-slate-700 bg-slate-800/40';
  const head = tone === 'emerald' ? 'text-emerald-300' : tone === 'rose' ? 'text-rose-300' : 'text-slate-300';
  return (
    <div className={`rounded-xl border-2 p-3 ${border}`}>
      <p className={`mb-1 flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wide ${head}`}>
        {icon && <ShieldCheck className="h-3.5 w-3.5" />} {block}
      </p>
      <p className="text-xs leading-snug text-slate-100">{body}</p>
    </div>
  );
};

// ---------------------------------------------------------------------------

const KillChainRecap: React.FC<{ beats: MissionBeat[]; heat: number; onExit: () => void }> = ({
  beats,
  heat,
  onExit,
}) => (
  <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="comic-card rounded-2xl bg-[#161D31] p-6">
    <h3 className="font-display text-2xl font-extrabold text-amber-300">Vault breached — the kill chain</h3>
    <p className="mt-1 text-xs text-slate-300">
      Seven human and system weaknesses, chained end to end. Each one had a defense that would have broken the chain.
    </p>
    <div className="mt-5 space-y-2.5">
      {beats.map((b, i) => (
        <div key={b.id} className="flex items-start gap-3 rounded-xl border-2 border-slate-700 bg-slate-800/40 p-3">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full border-2 border-slate-950 bg-rose-500 text-[11px] font-extrabold text-white">
            {i + 1}
          </span>
          <div className="flex-1">
            <p className="text-xs font-extrabold text-white">
              {b.vectorName} <span className="font-mono-tabular text-[10px] text-slate-400">· {b.lesson.frameworkRef}</span>
            </p>
            <p className="mt-0.5 flex items-start gap-1.5 text-[11px] text-emerald-300">
              <ShieldCheck className="mt-0.5 h-3 w-3 shrink-0" /> {b.lesson.defense}
            </p>
          </div>
        </div>
      ))}
    </div>
    <div className="mt-5 flex items-center justify-between">
      <p className="text-[11px] text-slate-400">
        Final branch alarm: <span className="font-bold text-amber-300">{heat}%</span> — stay under the radar and even the
        breach goes unnoticed.
      </p>
      <button
        type="button"
        onClick={onExit}
        className="comic-btn rounded-xl bg-amber-400 px-5 py-2.5 text-sm font-extrabold text-slate-950 hover:bg-amber-300"
      >
        Finish
      </button>
    </div>
  </motion.div>
);
