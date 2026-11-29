import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Camera,
  CameraOff,
  ChevronLeft,
  ChevronRight,
  Eye,
  Film,
  Lock,
  LockOpen,
  Phone,
  Scale,
  Sparkles,
  Volume2,
  Zap,
} from 'lucide-react';
import {
  NpcId,
  NpcState,
  PropEffect,
  RoomId,
  RoomProp,
  RoomState,
  StoryboardFrame,
} from '../types/game';
import { propArt } from '../data/bankScenario';
import { stageBackground, useRoomPalettes, useRoomScenes } from '../hooks/useWorldArt';
import { ScenePanel } from './ScenePanel';

interface CartoonStageProps {
  rooms: Record<RoomId, RoomState>;
  npcs: Record<NpcId, NpcState>;
  playerRoomId: RoomId;
  selectedNpcId: NpcId;
  activeFlags: string[];
  activeEffect: PropEffect | null;
  speakingNpcId: NpcId | null;
  /** audio off: every line is shown as text */
  muted: boolean;
  /** live reply whose Gradium voice failed before the turn's result landed */
  fallbackPreview: { npcId: NpcId; text: string } | null;
  latestScene: StoryboardFrame;
  totalFrames: number;
  isGeneratingVisual: boolean;
  onMoveToRoom: (roomId: RoomId) => void;
  onSelectNpc: (npcId: NpcId) => void;
  onTriggerProp: (roomId: RoomId, prop: RoomProp) => void;
  onReplayNpcVoice: (npcId: NpcId) => void;
  onOpenStoryboard: () => void;
}

export const CartoonStage: React.FC<CartoonStageProps> = ({
  rooms,
  npcs,
  playerRoomId,
  selectedNpcId,
  activeFlags,
  activeEffect,
  speakingNpcId,
  muted,
  fallbackPreview,
  latestScene,
  totalFrames,
  isGeneratingVisual,
  onMoveToRoom,
  onSelectNpc,
  onTriggerProp,
  onReplayNpcVoice,
  onOpenStoryboard,
}) => {
  const [backdropFailed, setBackdropFailed] = useState<Record<string, boolean>>({});
  const [artFailed, setArtFailed] = useState<Record<string, boolean>>({});
  /** lines the player asked to read even though they were spoken */
  const [revealedLines, setRevealedLines] = useState<Record<string, boolean>>({});
  const basePalettes = useRoomPalettes();
  const scenes = useRoomScenes();
  const roomScene = scenes[playerRoomId];
  // a drawn full scene brings its own palette, chosen with its furniture
  const palettes = roomScene ? { ...basePalettes, [playerRoomId]: roomScene.palette } : basePalettes;
  const currentRoom = rooms[playerRoomId];
  const allRooms = Object.values(rooms);
  const allNpcs = Object.values(npcs);
  const npcsInRoom = allNpcs.filter((n) => n.currentRoomId === playerRoomId);
  const focusedNpc = npcs[selectedNpcId];
  const latestBubble =
    focusedNpc.dialogueHistory
      .slice()
      .reverse()
      .find((m) => m.sender === 'npc') || focusedNpc.dialogueHistory[0];
  const preview = fallbackPreview && fallbackPreview.npcId === focusedNpc.id ? fallbackPreview.text : null;
  // Voice first: a reply is text only when Gradium could not voice it (or audio is off)
  const voiceFailed = Boolean(preview) || latestBubble?.voice === 'failed';
  const showText =
    muted || voiceFailed || latestBubble?.voice !== 'spoken' || Boolean(revealedLines[latestBubble?.id ?? '']);
  const bubbleText = preview ?? latestBubble?.text;
  const isFocusedSpeaking = speakingNpcId === focusedNpc.id;
  const whereLabel =
    focusedNpc.currentRoomId === null
      ? `On the phone · ${focusedNpc.offsiteLocation ?? 'off-site'}`
      : focusedNpc.currentRoomId === playerRoomId
        ? 'Standing in front of you'
        : `Over Intercom (${rooms[focusedNpc.currentRoomId].shortLabel})`;

  const availableProps = currentRoom.props.filter((prop) => {
    if (prop.consumedFlag && activeFlags.includes(prop.consumedFlag)) return false;
    if (prop.requiresFlag && !activeFlags.includes(prop.requiresFlag)) return false;
    return true;
  });

  const roomOrder: RoomId[] = [
    'lobby',
    'breakroom',
    'vp_office',
    'server_closet',
    'antechamber',
    'vault',
  ];
  const currentIdx = roomOrder.indexOf(playerRoomId);
  const prevRoomId = roomOrder[(currentIdx - 1 + roomOrder.length) % roomOrder.length];
  const nextRoomId = roomOrder[(currentIdx + 1) % roomOrder.length];

  return (
    <section className="comic-card relative overflow-hidden rounded-2xl bg-[#101627]">
      {/* Full-Width Cartoon Room Stage */}
      <div className="relative h-[470px] w-full overflow-hidden bg-[#161D31]">
        <AnimatePresence mode="wait">
          <motion.div
            key={currentRoom.id}
            initial={{ opacity: 0.4, scale: 1.03 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0.4 }}
            transition={{ duration: 0.22 }}
            className="absolute inset-0"
            style={{ background: stageBackground(palettes[currentRoom.id]) }}
          >
            {/* Painted comic stage (art-director palette) with the room's F13 set piece on the floor line */}
            <div className="stage-halftone absolute inset-0" aria-hidden="true" />
            <div
              className="absolute inset-x-0 top-[64%] h-[4px]"
              style={{ background: palettes[currentRoom.id].accent }}
              aria-hidden="true"
            />
            {roomScene ? (
              /* Full room scene: every piece drawn separately by F13 and placed by the scene director */
              roomScene.pieces.map((piece) =>
                artFailed[`scene:${currentRoom.id}/${piece.id}`] ? null : (
                  <img
                    key={piece.id}
                    src={piece.url}
                    alt=""
                    aria-hidden="true"
                    title={piece.label}
                    onError={() =>
                      setArtFailed((prev) => ({ ...prev, [`scene:${currentRoom.id}/${piece.id}`]: true }))
                    }
                    style={{
                      left: `${piece.x}%`,
                      bottom: `${100 - piece.baseY}%`,
                      height: `${piece.height}%`,
                      zIndex: piece.layer === 'back' ? 1 : piece.layer === 'mid' ? 2 : 3,
                    }}
                    className="f13-ink-sm pointer-events-none absolute w-auto max-w-[48%] -translate-x-1/2 object-contain object-bottom"
                  />
                )
              )
            ) : !backdropFailed[currentRoom.id] && (
              <img
                src={currentRoom.backdropUrl}
                alt={currentRoom.name}
                onError={() =>
                  setBackdropFailed((prev) => ({ ...prev, [currentRoom.id]: true }))
                }
                className="f13-ink absolute bottom-[34%] left-1/2 h-[58%] w-auto max-w-[70%] -translate-x-1/2 object-contain object-bottom"
              />
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-[#0B1020]/75 via-transparent via-40% to-[#0B1020]/10" />
          </motion.div>
        </AnimatePresence>

        {/* Laser Grid Overlay in Ante-Chamber if Vault is still locked */}
        {playerRoomId === 'antechamber' && !activeFlags.includes('vault_unlocked') && (
          <svg
            className="pointer-events-none absolute inset-0 h-full w-full opacity-80"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <line x1="0" y1="30" x2="100" y2="62" stroke="#F43F5E" strokeWidth="0.6" />
            <line x1="0" y1="55" x2="100" y2="38" stroke="#F43F5E" strokeWidth="0.6" />
            <line x1="0" y1="74" x2="100" y2="74" stroke="#F43F5E" strokeWidth="0.5" strokeDasharray="3 2" />
          </svg>
        )}

        {/* Slapstick Cartoon Particle Overlay */}
        <AnimatePresence>
          {activeEffect && (
            <motion.div
              key={activeEffect + Date.now()}
              initial={{ opacity: 0, scale: 0.8 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center"
            >
              {activeEffect === 'foam_eruption' && (
                <div className="comic-card rounded-2xl bg-[#FFFDF5] px-6 py-4 text-center text-slate-950">
                  <p className="font-display text-2xl font-extrabold text-amber-600">
                    V-LAN FLOODED! CONTROLLER HEARTBEAT LOST
                  </p>
                  <p className="text-xs font-semibold text-slate-700">
                    The smart espresso machine just took the vault network down with it.
                  </p>
                </div>
              )}
              {activeEffect === 'loot_shower' && (
                <div className="comic-card rounded-2xl bg-amber-400 px-6 py-4 text-center text-slate-950">
                  <p className="font-display text-2xl font-extrabold">
                    GOLD &amp; HARDWARE WALLETS SECURED
                  </p>
                </div>
              )}
              {activeEffect === 'spark' && (
                <div className="comic-card rounded-2xl bg-emerald-400 px-5 py-3 text-center text-slate-950">
                  <p className="font-display text-xl font-extrabold">ACCESS GAINED</p>
                </div>
              )}
              {activeEffect === 'alarm_flash' && (
                <div className="comic-card rounded-2xl bg-rose-500 px-5 py-3 text-center text-white">
                  <p className="font-display text-xl font-extrabold">ALERT! SOMEONE NOTICED.</p>
                </div>
              )}
              {activeEffect === 'confetti' && (
                <div className="comic-card rounded-2xl bg-[#FFFDF5] px-5 py-3 text-center text-slate-950">
                  <p className="font-display text-xl font-extrabold text-amber-600">
                    SMOOTH MOVE
                  </p>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Top Room Banner + Left/Right Door Walk Controls */}
        <div className="relative z-20 flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="comic-card flex items-center gap-3 rounded-xl bg-[#FFFDF5] px-3.5 py-2 text-slate-950">
            <button
              type="button"
              onClick={() => onMoveToRoom(prevRoomId)}
              title={`Walk to ${rooms[prevRoomId].shortLabel} (A / Left Arrow)`}
              className="rounded-lg border-2 border-slate-950 bg-amber-300 p-1 hover:bg-amber-400"
              aria-label={`Previous room: ${rooms[prevRoomId].shortLabel}`}
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <div>
              <h2 className="font-display text-base font-extrabold leading-tight">
                {currentRoom.name}
              </h2>
              <div className="flex items-center gap-2 text-[11px] font-semibold text-slate-600">
                <span>{currentRoom.securityLevel}</span>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1">
                  {currentRoom.cameraActive ? (
                    <>
                      <Camera className="h-3 w-3 text-rose-600" aria-hidden="true" />
                      CCTV Live
                    </>
                  ) : (
                    <>
                      <CameraOff className="h-3 w-3 text-emerald-700" aria-hidden="true" />
                      CCTV Clear
                    </>
                  )}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onMoveToRoom(nextRoomId)}
              title={`Walk to ${rooms[nextRoomId].shortLabel} (D / Right Arrow)`}
              className="rounded-lg border-2 border-slate-950 bg-amber-300 p-1 hover:bg-amber-400"
              aria-label={`Next room: ${rooms[nextRoomId].shortLabel}`}
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          {/* Live F13 Comic Gag Preview Card */}
          <button
            type="button"
            onClick={onOpenStoryboard}
            className="comic-btn flex items-center gap-2.5 rounded-xl bg-[#1E2742]/95 px-3 py-2 text-left text-slate-100 hover:bg-[#253154]"
          >
            <div className="h-11 w-16 shrink-0 overflow-hidden rounded-lg border-2 border-slate-950 bg-slate-900">
              {isGeneratingVisual ? (
                <div className="flex h-full w-full items-center justify-center">
                  <Sparkles className="h-4 w-4 animate-spin text-amber-400" />
                </div>
              ) : (
                <ScenePanel frame={latestScene} compact />
              )}
            </div>
            <div className="min-w-0 max-w-[190px]">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-300">
                <Film className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>
                  F13 Scene Gag · #{totalFrames}
                </span>
              </div>
              <p className="truncate text-xs font-bold text-white">{latestScene.title}</p>
            </div>
          </button>
        </div>

        {/* Goofy Interactive Props Pinned in Room */}
        {availableProps.map((prop) => (
          <button
            key={prop.id}
            type="button"
            onClick={() => onTriggerProp(currentRoom.id, prop)}
            style={{ left: `${prop.position.x}%`, top: `${prop.position.y}%` }}
            title={prop.comedyTooltip}
            className="comic-btn absolute z-20 -translate-x-1/2 -translate-y-1/2 flex items-center gap-1.5 rounded-xl bg-amber-400 px-3 py-1.5 text-xs font-extrabold text-slate-950 hover:bg-amber-300 whitespace-nowrap"
          >
            {artFailed[prop.id] ? (
              <Zap className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <img
                src={propArt(prop.id)}
                alt=""
                aria-hidden="true"
                onError={() => setArtFailed((prev) => ({ ...prev, [prop.id]: true }))}
                className="f13-ink-sm -my-3 h-10 w-12 shrink-0 object-contain"
              />
            )}
            <span>
              [{prop.hotkey}] {prop.label}
            </span>
          </button>
        ))}

        {/* Animated Cartoon NPC Characters Standing on Stage */}
        {npcsInRoom.map((npc, idx) => {
          const isSpeaking = speakingNpcId === npc.id;
          const isSelected = selectedNpcId === npc.id;
          const animClass = isSpeaking
            ? 'animate-cartoon-talk'
            : npc.animationState === 'panicking' || npc.suspicion >= 75
              ? 'animate-cartoon-panic'
              : 'animate-cartoon-bob';

          // spread evenly so a crowded room never pushes anyone off-stage
          const leftPos =
            npcsInRoom.length > 1 ? 22 + (idx * 56) / (npcsInRoom.length - 1) : npc.stagePosition.x;
          const compact = npcsInRoom.length > 2;

          return (
            <motion.div
              key={npc.id}
              initial={{ scale: 0.7, opacity: 0, y: 20 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              transition={{ type: 'spring', stiffness: 280, damping: 20 }}
              style={{ left: `${leftPos}%`, bottom: '18px' }}
              className="absolute z-20 -translate-x-1/2"
            >
              <button
                type="button"
                onClick={() => onSelectNpc(npc.id)}
                className={`group flex flex-col items-center focus:outline-none ${animClass}`}
              >
                {/* Reaction Mood Tag */}
                <span className="comic-card mb-1.5 rounded-lg bg-[#FFFDF5] px-2.5 py-0.5 text-[11px] font-extrabold text-slate-950 whitespace-nowrap">
                  {isSpeaking
                    ? 'Speaking...'
                    : npc.suspicion >= 70
                      ? 'Sweating!'
                      : npc.mood}
                </span>

                {/* F13 character cutout (ink-sticker finish), spotlit when selected */}
                <div
                  className={`relative ${compact ? 'h-48 w-56' : 'h-60 w-72'} transition-transform group-hover:scale-105`}
                >
                  {isSelected && (
                    <span
                      className="absolute inset-x-10 bottom-0 h-12 rounded-[50%] bg-amber-300/60 blur-lg"
                      aria-hidden="true"
                    />
                  )}
                  {artFailed[npc.id] ? (
                    <div className="absolute inset-x-12 bottom-0 top-6 rounded-2xl border-[3px] border-slate-950 bg-[#1E2742]" />
                  ) : (
                    <img
                      src={npc.portraitUrl}
                      alt={npc.name}
                      onError={() => setArtFailed((prev) => ({ ...prev, [npc.id]: true }))}
                      className="f13-ink relative h-full w-full object-contain object-bottom"
                    />
                  )}
                  {npc.suspicion >= 65 && (
                    <span
                      className="absolute right-8 top-2 text-2xl"
                      aria-hidden="true"
                    >
                      💦
                    </span>
                  )}
                </div>

                {/* Nameplate + Tabular Trust/Suspicion */}
                <div className="comic-card mt-1.5 rounded-xl bg-[#161D31] px-3 py-1 text-center">
                  <p className="font-display text-xs font-extrabold text-white">
                    {npc.shortName}
                  </p>
                  <p className="font-mono-tabular text-[10px] text-slate-300">
                    Trust {npc.trust}% · Susp {npc.suspicion}%
                  </p>
                </div>
              </button>
            </motion.div>
          );
        })}

        {/* Empty Room Message if NPCs walked away */}
        {npcsInRoom.length === 0 && (
          <div className="pointer-events-none absolute bottom-6 left-6 z-20 comic-card rounded-xl bg-[#161D31]/95 px-4 py-2.5 text-xs text-slate-200">
            Nobody is standing in here right now—grab props or call someone on Intercom!
          </div>
        )}

        {/* Compact Architectural Mini-Map in Bottom-Right */}
        <div className="comic-card absolute bottom-3 right-3 z-20 hidden sm:block w-[220px] rounded-xl bg-[#101627]/95 p-2.5">
          <div className="mb-1.5 flex items-center justify-between text-[10px] font-bold text-slate-300">
            <span>Bank Mini-Map</span>
            <span>Click to Walk</span>
          </div>
          <div className="relative h-[92px] w-full rounded-lg border border-slate-700 bg-[#0B1020]">
            {allRooms.map((r) => {
              const isHere = r.id === playerRoomId;
              const occupants = allNpcs.filter((n) => n.currentRoomId === r.id);
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => onMoveToRoom(r.id)}
                  title={`${r.name}${r.locked ? ' (Locked)' : ''}`}
                  style={{
                    left: `${r.miniMapRect.x}%`,
                    top: `${r.miniMapRect.y}%`,
                    width: `${r.miniMapRect.w}%`,
                    height: `${r.miniMapRect.h}%`,
                  }}
                  className={`absolute flex flex-col justify-between rounded border px-1 py-0.5 text-left text-[8px] font-bold transition-colors ${
                    isHere
                      ? 'border-amber-400 bg-amber-400/20 text-amber-200'
                      : r.locked
                        ? 'border-rose-500/60 bg-slate-900/90 text-rose-300'
                        : 'border-slate-700 bg-slate-800/80 text-slate-300 hover:border-amber-400/60'
                  }`}
                >
                  <span className="flex items-center justify-between truncate">
                    <span className="truncate">{r.shortLabel}</span>
                    {r.locked ? (
                      <Lock className="h-2 w-2 shrink-0" />
                    ) : (
                      <LockOpen className="h-2 w-2 shrink-0 opacity-60" />
                    )}
                  </span>
                  {occupants.length > 0 && (
                    <span className="truncate text-[7px] text-amber-300">
                      {occupants.map((o) => o.shortName.slice(0, 2)).join(', ')}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Cartoon Comic Speech Bubble Strip Under Stage */}
      <div className="border-t-2 border-[#0F172A] bg-[#1A233B] p-4">
        <div className="comic-card flex flex-col gap-2 rounded-2xl bg-[#FFFDF5] p-4 text-slate-950 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1">
            <div className="mb-1 flex flex-wrap items-center gap-2 text-xs font-bold text-slate-600">
              <span className="font-display text-sm font-extrabold text-slate-950">
                {focusedNpc.name}
              </span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1">
                {focusedNpc.currentRoomId === null && <Phone className="h-3 w-3" aria-hidden="true" />}
                {whereLabel}
              </span>
              {voiceFailed && !muted && (
                <span className="rounded-md bg-amber-200 px-1.5 py-0.5 text-[10px] font-extrabold text-amber-900">
                  Voice unavailable · text fallback
                </span>
              )}
            </div>
            {showText ? (
              <p className="text-sm font-semibold leading-snug text-slate-900">“{bubbleText}”</p>
            ) : (
              <p className="flex items-center gap-2 text-sm font-semibold text-slate-700">
                <Volume2
                  className={`h-4 w-4 shrink-0 ${isFocusedSpeaking ? 'animate-pulse text-emerald-600' : 'text-slate-500'}`}
                  aria-hidden="true"
                />
                <span>{isFocusedSpeaking ? `${focusedNpc.shortName} is speaking…` : `${focusedNpc.shortName} answered aloud.`}</span>
                <button
                  type="button"
                  onClick={() => latestBubble && setRevealedLines((prev) => ({ ...prev, [latestBubble.id]: true }))}
                  className="text-xs font-bold text-amber-700 underline underline-offset-2 hover:text-amber-900"
                >
                  Show text
                </button>
              </p>
            )}
            {latestBubble?.innerThought && !preview && (
              <p className="mt-1.5 flex items-center gap-1.5 text-xs italic text-slate-600">
                <Eye className="h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden="true" />
                <span>Inner Thought: {latestBubble.innerThought}</span>
              </p>
            )}
            {latestBubble?.rationale && !preview && (
              <p className="mt-1 flex items-center gap-1.5 text-xs text-slate-500">
                <Scale className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden="true" />
                <span>Decision: {latestBubble.rationale}</span>
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={() => onReplayNpcVoice(focusedNpc.id)}
            className="comic-btn inline-flex items-center gap-1.5 rounded-xl bg-amber-300 px-3 py-2 text-xs font-extrabold text-slate-950 hover:bg-amber-400 whitespace-nowrap shrink-0"
          >
            <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Replay Voice</span>
          </button>
        </div>
      </div>
    </section>
  );
};
