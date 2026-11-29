import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ShieldAlert,
  Volume2,
  VolumeX,
  WifiOff,
} from 'lucide-react';
import {
  INITIAL_NPCS,
  INITIAL_ROOMS,
  INITIAL_SCENE_FRAME,
  INITIAL_WORLD,
} from './data/bankScenario';
import { NPC_IDS } from './data/characters';
import {
  EndingId,
  InteractApiResponse,
  NpcId,
  NpcState,
  PropEffect,
  RoomId,
  RoomProp,
  RoomState,
  StoryboardFrame,
  StoryStarter,
  VoiceDelivery,
  WorldState,
} from './types/game';
import { soundFx } from './utils/soundFx';
import { useLiveVoice } from './hooks/useLiveVoice';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { TopBar } from './components/TopBar';
import { CartoonStage } from './components/CartoonStage';
import { VoiceControlDeck } from './components/VoiceControlDeck';
import { StoryboardModal } from './components/StoryboardModal';
import { BriefingModal } from './components/BriefingModal';
import { MissionMode } from './components/MissionMode';
import { EndingModal } from './components/EndingModal';
import { PWAInstallButton } from './components/PWAInstallButton';

const STORAGE_ENDINGS_KEY = 'vaultbreach_unlocked_endings_v1';

const ROOM_ORDER: RoomId[] = [
  'lobby',
  'breakroom',
  'vp_office',
  'server_closet',
  'antechamber',
  'vault',
];
const NPC_ORDER: NpcId[] = NPC_IDS;

/** Props done secretly: anyone in the room sees you do it. */
const COVERT_PROPS = new Set([
  'clone_vp_keycard',
  'sabotage_espresso',
  'pull_patch_cable',
  'read_sticky_notes',
  'enter_override_phrase',
]);

/** Flags that move a character out of the bank (set by a family member's call). */
const LEAVES_ON_FLAG: { flag: string; npcId: NpcId; where: string }[] = [
  { flag: 'richard_left', npcId: 'richard', where: 'Went home early (Victoria called)' },
  { flag: 'elena_off_shift', npcId: 'elena', where: 'Went home for the anniversary (Marcus called)' },
];

const keepLast = <T,>(items: T[], n: number) => items.slice(-n);

function cloneInitialRooms(): Record<RoomId, RoomState> {
  return JSON.parse(JSON.stringify(INITIAL_ROOMS)) as Record<RoomId, RoomState>;
}

function cloneInitialNpcs(): Record<NpcId, NpcState> {
  return JSON.parse(JSON.stringify(INITIAL_NPCS)) as Record<NpcId, NpcState>;
}

export default function App() {
  const [worldState, setWorldState] = useState<WorldState>(() => ({ ...INITIAL_WORLD }));
  const [rooms, setRooms] = useState<Record<RoomId, RoomState>>(cloneInitialRooms);
  const [npcs, setNpcs] = useState<Record<NpcId, NpcState>>(cloneInitialNpcs);
  const [selectedNpcId, setSelectedNpcId] = useState<NpcId>('jamie');
  const [frames, setFrames] = useState<StoryboardFrame[]>([INITIAL_SCENE_FRAME]);
  const [isGeneratingVisual, setIsGeneratingVisual] = useState(false);
  const [isProcessingVoice, setIsProcessingVoice] = useState(false);
  const [activeEffect, setActiveEffect] = useState<PropEffect | null>(null);
  const [lastTranscript, setLastTranscript] = useState('');
  const [apiError, setApiError] = useState<string | null>(null);
  /** Gradium voice failed: a line is being shown as text instead */
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  /** reply text from a live turn whose voice failed before its result landed */
  const [fallbackPreview, setFallbackPreview] = useState<{ npcId: NpcId; text: string } | null>(null);
  const [muted, setMuted] = useState(false);
  const [modalMode, setModalMode] = useState<'none' | 'storyboard' | 'endings' | 'briefing' | 'mission'>(
    'briefing'
  );
  const [pendingStarter, setPendingStarter] = useState<{
    npcId: NpcId;
    line: string;
  } | null>(null);
  const [unlockedEndings, setUnlockedEndings] = useState<EndingId[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_ENDINGS_KEY);
      return saved ? (JSON.parse(saved) as EndingId[]) : [];
    } catch {
      return [];
    }
  });

  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);
  const isOnline = useOnlineStatus();

  // Latest state for callbacks that fire asynchronously from the voice socket.
  const worldStateRef = useRef(worldState);
  worldStateRef.current = worldState;
  const npcsRef = useRef(npcs);
  npcsRef.current = npcs;
  const selectedNpcIdRef = useRef(selectedNpcId);
  selectedNpcIdRef.current = selectedNpcId;
  const applyInteractionRef = useRef<
    (targetId: NpcId, data: InteractApiResponse, voice?: VoiceDelivery) => void
  >(() => {});
  const appendPlayerLineRef = useRef<(targetId: NpcId, text: string) => void>(() => {});
  const mutedRef = useRef(muted);
  mutedRef.current = muted;

  /** Mark a character's latest line as voiced or failed (failed lines show as text). */
  const markLastNpcVoice = useCallback((npcId: NpcId, status: VoiceDelivery) => {
    setNpcs((prev) => {
      const npc = prev[npcId];
      const history = npc.dialogueHistory.slice();
      for (let i = history.length - 1; i >= 0; i--) {
        if (history[i].sender === 'npc') {
          if (history[i].voice === status) return prev;
          history[i] = { ...history[i], voice: status };
          return { ...prev, [npcId]: { ...npc, dialogueHistory: history } };
        }
      }
      return prev;
    });
  }, []);

  const reportVoiceFailure = useCallback((npcId: NpcId) => {
    setVoiceNotice(`Gradium voice unavailable, so ${npcsRef.current[npcId].shortName}'s reply is shown as text.`);
  }, []);

  const voice = useLiveVoice(
    {
      getContext: () => ({
        npcId: selectedNpcIdRef.current,
        worldState: worldStateRef.current,
        npcs: npcsRef.current,
      }),
      onCommitted: (npcId, transcript) => {
        setApiError(null);
        setLastTranscript(transcript);
        appendPlayerLineRef.current(npcId, transcript);
      },
      onResult: (npcId, _transcript, data, voiceFailed) => {
        setFallbackPreview(null);
        applyInteractionRef.current(npcId, data, mutedRef.current ? undefined : voiceFailed ? 'failed' : 'spoken');
      },
      onVoiceFailed: (npcId, text, beforeResult) => {
        reportVoiceFailure(npcId);
        if (beforeResult) {
          if (text) setFallbackPreview({ npcId, text });
        } else {
          markLastNpcVoice(npcId, 'failed');
        }
      },
      onError: (message) => setApiError(message),
      onNotice: (message) => setApiError(message),
    },
    muted
  );
  const speakingNpcId = voice.speakingNpcId;

  const triggerEffect = useCallback((effect: PropEffect) => {
    setActiveEffect(effect);
    setTimeout(() => setActiveEffect(null), 1600);
  }, []);

  const recordEndingUnlocked = useCallback((endingId: EndingId) => {
    setUnlockedEndings((prev) => {
      if (prev.includes(endingId)) return prev;
      const next = [...prev, endingId];
      try {
        localStorage.setItem(STORAGE_ENDINGS_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  // Only the newest gag request may land; F13 panels take ~20 s, so a newer beat supersedes an older one.
  const latestVisualRequestRef = useRef(0);
  const triggerLiveVisual = useCallback(
    async (
      title: string,
      prompt: string,
      caption: string,
      turn: number,
      roomId: RoomId,
      npcId: NpcId | null = null
    ) => {
      const requestId = ++latestVisualRequestRef.current;
      const frameId = `scene-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setIsGeneratingVisual(true);
      try {
        const res = await fetch('/api/visuals/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title, prompt, roomId, npcId }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Visual generation failed');
        }
        if (requestId !== latestVisualRequestRef.current) return;
        const newFrame: StoryboardFrame = {
          id: frameId,
          turn,
          title,
          caption,
          prompt: data.prompt || prompt,
          imageUrl: data.imageUrl,
          castIds: Array.isArray(data.castIds) ? data.castIds : [],
          sourceEngine: 'f13',
          roomId,
        };
        setFrames((prev) => [...prev, newFrame]);
      } catch {
        // F13 only: on failure keep showing the previous panel and keep gameplay going
      } finally {
        if (requestId === latestVisualRequestRef.current) setIsGeneratingVisual(false);
      }
    },
    []
  );

  /**
   * Voice a line with Gradium. Over the live socket first, then the HTTP route;
   * if both fail the line is marked failed and shown as text.
   */
  const speakNpcReply = useCallback(
    async (npcId: NpcId, text: string) => {
      if (muted || !text.trim()) return;
      if (audioPlayerRef.current) {
        audioPlayerRef.current.pause();
        audioPlayerRef.current = null;
      }
      markLastNpcVoice(npcId, 'spoken');
      if (await voice.speak(npcId, text)) return;
      try {
        const res = await fetch('/api/voice/speak', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ npcId, text }),
        });
        const data = await res.json();
        if (!res.ok || !data.audioDataUrl) throw new Error(data.error || 'Gradium unavailable');
        const audio = new Audio(data.audioDataUrl);
        audioPlayerRef.current = audio;
        await audio.play();
      } catch {
        markLastNpcVoice(npcId, 'failed');
        reportVoiceFailure(npcId);
      }
    },
    [markLastNpcVoice, muted, reportVoiceFailure, voice.speak]
  );

  const appendEvent = (prevLog: string[], headline: string) => [headline, ...prevLog].slice(0, 6);

  const appendPlayerLine = useCallback((targetId: NpcId, spokenText: string) => {
    const nextTurn = worldStateRef.current.turnCount + 1;
    setNpcs((prev) => ({
      ...prev,
      [targetId]: {
        ...prev[targetId],
        dialogueHistory: [
          ...prev[targetId].dialogueHistory,
          {
            id: `p-${Date.now()}`,
            sender: 'player',
            text: spokenText,
            turn: nextTurn,
          },
        ],
      },
    }));
  }, []);

  /** Room/camera consequences of the active flags (shared by voice turns and props). */
  const applyFlagsToRooms = useCallback(
    (flags: string[], extra: { unlockRoomId?: RoomId | null; cameraDisabledInRoom?: RoomId | null } = {}) => {
      setRooms((prevRooms) => {
        const updated = { ...prevRooms };
        if (flags.includes('server_unlocked') || flags.includes('vp_keycard_cloned') || extra.unlockRoomId === 'server_closet') {
          updated.server_closet = { ...updated.server_closet, locked: false };
        }
        if (
          flags.includes('antechamber_unlocked') ||
          flags.includes('audit_active') ||
          flags.includes('vp_keycard_cloned') ||
          extra.unlockRoomId === 'antechamber'
        ) {
          updated.antechamber = { ...updated.antechamber, locked: false };
        }
        if (extra.cameraDisabledInRoom && updated[extra.cameraDisabledInRoom]) {
          updated[extra.cameraDisabledInRoom] = { ...updated[extra.cameraDisabledInRoom], cameraActive: false };
        }
        if (flags.includes('cctv_looped')) {
          updated.lobby = { ...updated.lobby, cameraActive: false };
          updated.vp_office = { ...updated.vp_office, cameraActive: false };
          updated.antechamber = { ...updated.antechamber, cameraActive: false };
        }
        if (flags.includes('vault_unlocked') || extra.unlockRoomId === 'vault') {
          updated.antechamber = { ...updated.antechamber, locked: false };
          updated.vault = { ...updated.vault, locked: false };
        }
        return updated;
      });
    },
    []
  );

  /** Apply a character's response to the world. Reads state via refs (safe from async voice events). */
  const applyInteraction = useCallback(
    (targetId: NpcId, data: InteractApiResponse, voiceStatus?: VoiceDelivery) => {
      const ws = worldStateRef.current;
      const nextTurn = ws.turnCount + 1;
      const addedFlags = data.worldFlagsToAdd || [];
      const mergedFlags = Array.from(new Set([...ws.activeFlags, ...addedFlags]));
      const nextHeat = Math.max(0, Math.min(100, ws.heatLevel + data.heatDelta));
      const vaultNowUnlocked =
        ws.vaultUnlocked || mergedFlags.includes('vault_unlocked') || data.unlockRoomId === 'vault';
      const lootNowSecured = ws.lootSecured || mergedFlags.includes('loot_secured');

      let resolvedEnding: EndingId | null = data.endingTriggered || null;
      if (!resolvedEnding && nextHeat >= 100) {
        resolvedEnding = 'comedy_bust';
      }

      if (data.heatDelta >= 15 || resolvedEnding === 'comedy_bust') {
        soundFx.playAlert();
      } else if (vaultNowUnlocked && !ws.vaultUnlocked) {
        soundFx.playVaultOpen();
      } else if (data.trustDelta > 0 || data.discoveredClue) {
        soundFx.playSuccess();
      }

      if (data.propEffect) {
        triggerEffect(data.propEffect);
      }

      applyFlagsToRooms(vaultNowUnlocked ? [...mergedFlags, 'vault_unlocked'] : mergedFlags, {
        unlockRoomId: data.unlockRoomId,
        cameraDisabledInRoom: data.cameraDisabledInRoom,
      });

      setNpcs((prevNpcs) => {
        const next = { ...prevNpcs };
        const t = next[targetId];
        const beliefs = keepLast(
          [
            // a new statement about the same thing replaces the old one
            ...t.beliefs.filter((b) => !data.beliefUpdates.some((u) => u.text === b.text)),
            ...data.beliefUpdates.map((u) => ({ ...u, turn: nextTurn })),
          ],
          10
        );
        const relationships = { ...t.relationships };
        if (data.relationshipChange) {
          const { npcId, delta } = data.relationshipChange;
          relationships[npcId] = Math.max(-100, Math.min(100, (relationships[npcId] ?? 50) + delta));
        }
        const leaving = data.leftBuilding;
        next[targetId] = {
          ...t,
          trust: Math.max(0, Math.min(100, t.trust + data.trustDelta)),
          suspicion: Math.max(0, Math.min(100, t.suspicion + data.suspicionDelta)),
          stress: Math.max(0, Math.min(100, t.stress + data.stressDelta)),
          emotion: data.emotion || t.emotion,
          mood: data.newMood || t.mood,
          beliefs,
          relationships,
          observedContradictions: data.contradictionNoted
            ? keepLast([...t.observedContradictions, data.contradictionNoted], 6)
            : t.observedContradictions,
          unresolvedQuestions: data.unresolvedQuestion
            ? keepLast([...t.unresolvedQuestions, data.unresolvedQuestion], 4)
            : t.unresolvedQuestions,
          lastInteractionTurn: nextTurn,
          animationState: data.animationState || 'talking',
          distractedBy: data.distractedBy ?? t.distractedBy,
          currentRoomId: leaving ? null : data.moveTargetNpcToRoom || t.currentRoomId,
          offsiteLocation: leaving ? 'Left the bank' : t.offsiteLocation,
          dialogueHistory: [
            ...t.dialogueHistory,
            {
              id: `npc-${Date.now()}`,
              sender: 'npc',
              text: data.npcReply,
              innerThought: data.innerThought,
              rationale: data.decisionRationale || undefined,
              turn: nextTurn,
              voice: voiceStatus,
            },
          ],
        };

        if (data.gossipBroadcast) {
          const gId = data.gossipBroadcast.targetNpcId;
          if (next[gId]) {
            next[gId] = {
              ...next[gId],
              knownGossip: keepLast([...next[gId].knownGossip, data.gossipBroadcast.gossipText], 8),
            };
          }
        }

        // a family member's call takes someone out of the building
        for (const { flag, npcId, where } of LEAVES_ON_FLAG) {
          if (addedFlags.includes(flag) && next[npcId].currentRoomId !== null) {
            next[npcId] = { ...next[npcId], currentRoomId: null, offsiteLocation: where, availability: 'busy' };
          }
        }
        return next;
      });

      setWorldState((prev) => ({
        ...prev,
        turnCount: nextTurn,
        heatLevel: nextHeat,
        alarmTriggered: nextHeat >= 85 || prev.alarmTriggered,
        vaultUnlocked: vaultNowUnlocked,
        lootSecured: lootNowSecured,
        discoveredClues: data.discoveredClue
          ? Array.from(new Set([...prev.discoveredClues, data.discoveredClue]))
          : prev.discoveredClues,
        activeFlags: mergedFlags,
        eventLog: appendEvent(prev.eventLog, data.eventHeadline),
        endingReached: resolvedEnding || prev.endingReached,
      }));

      if (resolvedEnding) {
        recordEndingUnlocked(resolvedEnding);
      }

      if (data.scenePrompt && data.sceneTitle) {
        triggerLiveVisual(
          data.sceneTitle,
          data.scenePrompt,
          data.eventHeadline,
          nextTurn,
          ws.playerRoomId,
          targetId
        );
      }
    },
    [applyFlagsToRooms, recordEndingUnlocked, triggerEffect, triggerLiveVisual]
  );
  applyInteractionRef.current = applyInteraction;
  appendPlayerLineRef.current = appendPlayerLine;

  /** Scripted lines (story starters) go through HTTP; live speech goes through the voice socket. */
  const dispatchSpokenLine = useCallback(
    async (spokenText: string, overrideTargetNpc?: NpcId) => {
      const targetId = overrideTargetNpc || selectedNpcId;
      if (isProcessingVoice || worldState.endingReached || !spokenText.trim()) return;

      setApiError(null);
      setIsProcessingVoice(true);
      setLastTranscript(spokenText);
      appendPlayerLine(targetId, spokenText);

      try {
        const res = await fetch('/api/heist/interact', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            worldState,
            npcs,
            targetNpcId: targetId,
            playerMessage: spokenText,
          }),
        });

        const data = (await res.json()) as InteractApiResponse & { error?: string };
        if (!res.ok) {
          throw new Error(data.error || 'Failed to reach the character engine.');
        }
        applyInteraction(targetId, data);
        void speakNpcReply(targetId, data.npcReply);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to reach the character engine.';
        setApiError(msg);
      } finally {
        setIsProcessingVoice(false);
      }
    },
    [
      appendPlayerLine,
      applyInteraction,
      isProcessingVoice,
      npcs,
      selectedNpcId,
      speakNpcReply,
      worldState,
    ]
  );

  const handleToggleRecording = useCallback(() => {
    if (worldState.endingReached) return;
    if (voice.phase === 'idle') soundFx.playTerminal();
    void voice.toggle();
  }, [voice.phase, voice.toggle, worldState.endingReached]);

  // Tab / click to switch target while listening → the server answers as the new character.
  useEffect(() => {
    voice.setTarget(selectedNpcId);
  }, [selectedNpcId, voice.setTarget]);

  const resetHeist = useCallback((starter?: StoryStarter) => {
    soundFx.playStep();
    if (audioPlayerRef.current) {
      audioPlayerRef.current.pause();
      audioPlayerRef.current = null;
    }
    voice.cancel();
    voicedAttemptRef.current.clear();

    const freshRooms = cloneInitialRooms();
    const freshNpcs = cloneInitialNpcs();
    const startRoom = starter?.startingRoom || 'lobby';
    if (startRoom === 'breakroom') {
      freshRooms.server_closet.locked = false;
    }

    setRooms(freshRooms);
    setNpcs(freshNpcs);
    setWorldState({
      ...INITIAL_WORLD,
      playerRoomId: startRoom,
      eventLog: [
        starter && starter.id !== 'freeform'
          ? `Started "${starter.title}"! Click the cube or press Space to improvise next.`
          : 'Stepped into the Meridian Trust lobby. Click the cube or press Space to talk.',
      ],
    });
    setSelectedNpcId(starter?.initialPromptTarget || 'jamie');
    setFrames([INITIAL_SCENE_FRAME]);
    setLastTranscript('');
    setApiError(null);
    setVoiceNotice(null);
    setFallbackPreview(null);
    setModalMode('none');
  }, [voice.cancel]);

  const handleSelectStarter = (starter: StoryStarter) => {
    resetHeist(starter);
    if (starter.openingVoiceLine) {
      setPendingStarter({
        npcId: starter.initialPromptTarget,
        line: starter.openingVoiceLine,
      });
    }
  };

  useEffect(() => {
    if (pendingStarter && worldState.turnCount === 0 && !isProcessingVoice) {
      const { npcId, line } = pendingStarter;
      setPendingStarter(null);
      dispatchSpokenLine(line, npcId);
    }
  }, [pendingStarter, worldState.turnCount, isProcessingVoice, dispatchSpokenLine]);

  // Every character answers in voice: when the player turns to someone whose
  // latest line has not been voiced yet (e.g. their greeting), speak it.
  const voicedAttemptRef = useRef(new Set<string>());
  useEffect(() => {
    if (modalMode !== 'none' || pendingStarter || isProcessingVoice || mutedRef.current) return;
    // never during a live turn; if someone else is talking, turning away interrupts them
    if (['connecting', 'listening', 'hearing', 'thinking'].includes(voice.phase)) return;
    const npc = npcsRef.current[selectedNpcId];
    const last = npc.dialogueHistory.slice().reverse().find((m) => m.sender === 'npc');
    if (!last || last.voice !== undefined || voicedAttemptRef.current.has(last.id)) return;
    voicedAttemptRef.current.add(last.id);
    void speakNpcReply(selectedNpcId, last.text);
    // only when the player turns to someone (or closes a modal), not on every state change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedNpcId, modalMode, pendingStarter]);

  const handleMoveToRoom = useCallback(
    (roomId: RoomId) => {
      if (roomId === worldState.playerRoomId) return;
      const targetRoom = rooms[roomId];

      if (targetRoom.locked) {
        soundFx.playAlert();
        setWorldState((prev) => ({
          ...prev,
          eventLog: appendEvent(
            prev.eventLog,
            `Locked (${targetRoom.shortLabel}): ${targetRoom.unlockHint}`
          ),
        }));
        return;
      }

      soundFx.playStep();
      const npcsThere = Object.values(npcs).filter((n) => n.currentRoomId === roomId);
      if (npcsThere.length > 0) {
        setSelectedNpcId(npcsThere[0].id);
      }

      setWorldState((prev) => ({
        ...prev,
        playerRoomId: roomId,
        eventLog: appendEvent(prev.eventLog, `Walked into ${targetRoom.name}.`),
      }));
    },
    [npcs, rooms, worldState.playerRoomId]
  );

  const handleTriggerProp = useCallback(
    (roomId: RoomId, prop: RoomProp) => {
      if (worldState.endingReached) return;
      const nextTurn = worldState.turnCount + 1;
      const flags = new Set(worldState.activeFlags);
      const witnesses = Object.values(npcs).filter((n) => n.currentRoomId === roomId);
      const elena = npcs.elena;
      const elenaWatching = elena.currentRoomId === 'antechamber';
      const covert = COVERT_PROPS.has(prop.id);

      let headline = `Used: ${prop.label}`;
      let newClue: string | null = null;
      let sceneTitle: string | null = null;
      let scenePrompt: string | null = null;
      let ending: EndingId | null = null;
      let heatDelta = 0;
      let succeeded = true;
      const suspicionBumps: Partial<Record<NpcId, number>> = {};

      if (prop.id === 'inspect_visitor_log') {
        newClue = 'Front-desk tablet: Richard golf at 4 pm · Elena on fraud review all day · Margaret Sterling phones every Friday';
        headline = 'Read today’s schedule off Jamie’s unlocked visitor tablet.';
        soundFx.playSuccess();
      } else if (prop.id === 'squeeze_sourdough') {
        headline = 'Asked Jamie about his team scarf. He has opinions. Lots of them.';
        soundFx.playSuccess();
        setNpcs((prev) => ({
          ...prev,
          jamie: {
            ...prev.jamie,
            trust: Math.min(100, prev.jamie.trust + 15),
            emotion: 'excited',
            mood: 'Talking football',
            animationState: 'cheering',
          },
        }));
      } else if (prop.id === 'grab_coldbrew') {
        newClue = 'Item: Alex’s emergency cold brew (a peace offering)';
        headline = 'Took Alex’s cold brew from the breakroom fridge.';
        soundFx.playSuccess();
      } else if (prop.id === 'sabotage_espresso') {
        heatDelta = 15;
        flags.add('espresso_overloaded');
        headline = 'Flooded the vault V-LAN through the smart espresso machine. The controller just lost its heartbeat.';
        sceneTitle = 'The Espresso Backdoor';
        scenePrompt =
          'A chrome smart espresso machine on a breakroom counter, its status screen flashing red with a tangle of glowing network cables behind it.';
        soundFx.playAlert();
      } else if (prop.id === 'clone_vp_keycard') {
        if (npcs.richard.currentRoomId === 'vp_office') {
          succeeded = false;
          heatDelta = 25;
          suspicionBumps.richard = 30;
          headline = 'Richard looked up from his charts just as you reached for his badge. You pocket the cloner.';
          soundFx.playAlert();
        } else {
          newClue = 'Cloned badge: Richard Sterling (manager tier) opens the server closet and security';
          headline = 'Cloned Richard’s manager badge while his office was empty.';
          soundFx.playSuccess();
        }
      } else if (prop.id === 'spin_peloton') {
        newClue = 'Office photo: a 1930s storefront, “Sterling & Sons”. On the frame: “Ask Gran, she remembers it all.”';
        headline = 'Studied Richard’s old family photo. Margaret might know the story behind it.';
        soundFx.playSuccess();
      } else if (prop.id === 'pull_patch_cable') {
        headline = 'Patched the CCTV recorder onto its maintenance loop. Cameras are showing yesterday.';
        soundFx.playSuccess();
      } else if (prop.id === 'read_sticky_notes') {
        flags.add('iot_subnet_known');
        newClue = 'Alex’s tickets: smart espresso machine shares the vault controller’s V-LAN; controller fails open (F-S-7)';
        headline = 'Read Alex’s rejected change tickets. The espresso machine is on the vault network.';
        soundFx.playSuccess();
      } else if (prop.id === 'trigger_compliance_audit') {
        flags.add('vault_unlocked');
        if (elenaWatching) suspicionBumps.elena = 10;
        headline = 'Presented Richard’s audit authorization. The vault door unlocks.';
        soundFx.playVaultOpen();
      } else if (prop.id === 'wave_espresso_cup') {
        flags.add('vault_unlocked');
        if (elenaWatching) {
          heatDelta = 15;
          suspicionBumps.elena = 20;
        }
        headline = 'The vault controller lost its heartbeat and failed open, exactly as procedure F-S-7 says.';
        soundFx.playVaultOpen();
      } else if (prop.id === 'enter_override_phrase') {
        if (elenaWatching) {
          succeeded = false;
          heatDelta = 30;
          suspicionBumps.elena = 30;
          headline = 'Elena watched you reach for the manager override panel. “Step away from that, please.”';
          soundFx.playAlert();
        } else {
          flags.add('vault_unlocked');
          headline = 'Typed “Sterling and Sons 1931” into the manager override. The vault door unlocks.';
          sceneTitle = 'A Family Secret';
          scenePrompt =
            'A brass vault override keypad glowing green beside a faded 1930s photograph of a small bank storefront.';
          soundFx.playVaultOpen();
        }
      } else if (prop.id === 'bag_the_loot') {
        soundFx.playVaultOpen();
        if (flags.has('espresso_overloaded')) {
          ending = 'decaf_chaos';
        } else if (flags.has('audit_active')) {
          ending = 'series_b_con';
        } else {
          ending = 'ghost_protocol';
        }
        headline = 'Bagged the gold bars and hardware wallets and walked out calmly.';
        sceneTitle = 'Out the Front Door';
        scenePrompt =
          'A canvas tote bag stuffed with shiny gold bars and small hardware wallets resting on the floor of an open round steel vault.';
        recordEndingUnlocked(ending);
      }

      if (succeeded) {
        if (prop.consumedFlag) flags.add(prop.consumedFlag);
        triggerEffect(prop.effect);
        // covert actions are noticed by anyone in the room, and by Elena on live cameras
        if (covert) {
          for (const w of witnesses) {
            heatDelta += 10;
            suspicionBumps[w.id] = (suspicionBumps[w.id] ?? 0) + 20;
          }
          if (witnesses.length) headline += ` ${witnesses.map((w) => w.shortName).join(' and ')} saw that.`;
          if (rooms[roomId].cameraActive && elena.currentRoomId !== null && !flags.has('cctv_looped')) {
            heatDelta += 5;
            suspicionBumps.elena = (suspicionBumps.elena ?? 0) + 8;
          }
        }
      } else {
        triggerEffect('alarm_flash');
      }

      if (Object.keys(suspicionBumps).length) {
        setNpcs((prev) => {
          const next = { ...prev };
          for (const [id, bump] of Object.entries(suspicionBumps) as [NpcId, number][]) {
            next[id] = {
              ...next[id],
              suspicion: Math.min(100, next[id].suspicion + bump),
              emotion: 'suspicious',
              knownGossip:
                next[id].currentRoomId === roomId
                  ? keepLast([...next[id].knownGossip, `Saw the visitor ${prop.label.toLowerCase()}.`], 8)
                  : next[id].knownGossip,
            };
          }
          return next;
        });
      }

      const updatedFlags = Array.from(flags);
      const nextHeat = Math.max(0, Math.min(100, worldState.heatLevel + heatDelta));
      if (!ending && nextHeat >= 100) {
        ending = 'comedy_bust';
        recordEndingUnlocked(ending);
      }
      applyFlagsToRooms(updatedFlags);

      setWorldState((prev) => ({
        ...prev,
        turnCount: nextTurn,
        heatLevel: nextHeat,
        alarmTriggered: nextHeat >= 85 || prev.alarmTriggered,
        vaultUnlocked: prev.vaultUnlocked || updatedFlags.includes('vault_unlocked'),
        lootSecured: prev.lootSecured || updatedFlags.includes('loot_secured'),
        activeFlags: updatedFlags,
        discoveredClues: newClue
          ? Array.from(new Set([...prev.discoveredClues, newClue]))
          : prev.discoveredClues,
        eventLog: appendEvent(prev.eventLog, headline),
        endingReached: ending || prev.endingReached,
      }));

      if (sceneTitle && scenePrompt) {
        triggerLiveVisual(sceneTitle, scenePrompt, headline, nextTurn, roomId);
      }
    },
    [applyFlagsToRooms, npcs, recordEndingUnlocked, rooms, triggerEffect, triggerLiveVisual, worldState]
  );

  // Desktop Widescreen Keyboard Controls
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (modalMode !== 'none' || worldState.endingReached) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (e.code === 'Space') {
        e.preventDefault();
        if (e.repeat) return; // holding Space must not re-toggle the cube
        handleToggleRecording();
      } else if (e.key === 'ArrowLeft' || e.key.toLowerCase() === 'a') {
        const idx = ROOM_ORDER.indexOf(worldState.playerRoomId);
        handleMoveToRoom(ROOM_ORDER[(idx - 1 + ROOM_ORDER.length) % ROOM_ORDER.length]);
      } else if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'd') {
        const idx = ROOM_ORDER.indexOf(worldState.playerRoomId);
        handleMoveToRoom(ROOM_ORDER[(idx + 1) % ROOM_ORDER.length]);
      } else if (e.key === 'Tab') {
        e.preventDefault();
        const idx = NPC_ORDER.indexOf(selectedNpcId);
        setSelectedNpcId(NPC_ORDER[(idx + 1) % NPC_ORDER.length]);
      } else if (e.key.toLowerCase() === 'm') {
        setMuted((prev) => !prev);
      } else if (['1', '2', '3', '4'].includes(e.key)) {
        const currentProps = rooms[worldState.playerRoomId].props.filter((p) => {
          if (p.consumedFlag && worldState.activeFlags.includes(p.consumedFlag)) return false;
          if (p.requiresFlag && !worldState.activeFlags.includes(p.requiresFlag)) return false;
          return true;
        });
        const matched = currentProps.find((p) => p.hotkey === e.key);
        if (matched) {
          handleTriggerProp(worldState.playerRoomId, matched);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleMoveToRoom,
    handleToggleRecording,
    handleTriggerProp,
    modalMode,
    rooms,
    selectedNpcId,
    worldState.activeFlags,
    worldState.endingReached,
    worldState.playerRoomId,
  ]);

  useEffect(() => {
    soundFx.muted = muted;
  }, [muted]);

  const currentScene = frames[frames.length - 1] || INITIAL_SCENE_FRAME;
  const heatStatusLabel =
    worldState.heatLevel >= 75
      ? 'PANIC'
      : worldState.heatLevel >= 45
        ? 'SHAKY'
        : 'COOL';

  return (
    <div id="top" className="min-h-screen bg-[#161D31] text-slate-100 flex flex-col">
      <TopBar
        activeSection={
          modalMode === 'storyboard'
            ? 'storyboard'
            : modalMode === 'endings'
              ? 'endings'
              : 'stage'
        }
        onNavigate={(section) => {
          if (section === 'stage') setModalMode('none');
          else setModalMode(section);
        }}
        onNewHeist={() => setModalMode('briefing')}
      />

      {/* Game HUD Strip */}
      <div className="border-b-2 border-[#0F172A] bg-[#1A233B] px-6 py-2">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2">
              <ShieldAlert
                className={`h-4 w-4 ${
                  worldState.heatLevel >= 75
                    ? 'text-rose-400'
                    : worldState.heatLevel >= 45
                      ? 'text-amber-300'
                      : 'text-emerald-400'
                }`}
                aria-hidden="true"
              />
              <span className="text-slate-300">Heat:</span>
              <span className="font-mono-tabular font-extrabold text-white">
                {worldState.heatLevel}% · {heatStatusLabel}
              </span>
            </div>

            <span className="text-slate-600" aria-hidden="true">|</span>
            <div className="text-slate-300">
              <span>Turn </span>
              <span className="font-mono-tabular font-extrabold text-white">
                {worldState.turnCount}
              </span>
            </div>

            <span className="text-slate-600" aria-hidden="true">|</span>
            <div>
              <span className="text-slate-300">Vault: </span>
              <span
                className={`font-extrabold ${
                  worldState.vaultUnlocked ? 'text-emerald-400' : 'text-amber-300'
                }`}
              >
                {worldState.vaultUnlocked ? 'OPEN' : 'LOCKED'}
              </span>
            </div>

            <span className="hidden lg:inline text-slate-600" aria-hidden="true">|</span>
            <p className="hidden lg:block max-w-lg truncate font-medium text-slate-200">
              {worldState.eventLog[0]}
            </p>
          </div>

          <div className="flex items-center gap-3">
            <PWAInstallButton />
            <button
              type="button"
              onClick={() => setMuted((m) => !m)}
              className="inline-flex items-center gap-1.5 font-semibold text-slate-300 hover:text-white whitespace-nowrap shrink-0"
            >
              {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
              <span>{muted ? 'Muted [M]' : 'Audio [M]'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Error / Mic Permission Banner */}
      {(apiError || voice.micError) && (
        <div className="mx-auto mt-3 w-full max-w-[1440px] px-6">
          <div className="comic-card flex items-center justify-between gap-4 rounded-xl bg-rose-600 px-4 py-2.5 text-xs font-bold text-white">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{voice.micError || apiError}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setApiError(null);
                voice.clearMicError();
              }}
              className="rounded-lg border border-white/40 px-2.5 py-1 hover:bg-rose-700"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Gradium voice fallback notice: the line is shown as text instead */}
      {voiceNotice && (
        <div className="mx-auto mt-3 w-full max-w-[1440px] px-6">
          <div className="comic-card flex items-center justify-between gap-4 rounded-xl bg-amber-300 px-4 py-2.5 text-xs font-bold text-slate-950">
            <div className="flex items-center gap-2">
              <VolumeX className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{voiceNotice}</span>
            </div>
            <button
              type="button"
              onClick={() => setVoiceNotice(null)}
              className="rounded-lg border border-slate-950/40 px-2.5 py-1 hover:bg-amber-400"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Main Widescreen Cartoon Heist Stage + Voice Control Deck */}
      <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-4 p-4 sm:p-6">
        <CartoonStage
          rooms={rooms}
          npcs={npcs}
          playerRoomId={worldState.playerRoomId}
          selectedNpcId={selectedNpcId}
          activeFlags={worldState.activeFlags}
          activeEffect={activeEffect}
          speakingNpcId={speakingNpcId}
          muted={muted}
          fallbackPreview={fallbackPreview}
          latestScene={currentScene}
          totalFrames={frames.length}
          isGeneratingVisual={isGeneratingVisual}
          onMoveToRoom={handleMoveToRoom}
          onSelectNpc={setSelectedNpcId}
          onTriggerProp={handleTriggerProp}
          onReplayNpcVoice={(id) => {
            const lastNpcMsg = npcs[id].dialogueHistory
              .slice()
              .reverse()
              .find((m) => m.sender === 'npc');
            if (lastNpcMsg) speakNpcReply(id, lastNpcMsg.text);
          }}
          onOpenStoryboard={() => setModalMode('storyboard')}
        />

        <VoiceControlDeck
          npcs={npcs}
          selectedNpcId={selectedNpcId}
          playerRoomId={worldState.playerRoomId}
          worldState={worldState}
          voicePhase={voice.phase}
          micLevel={voice.micLevel}
          partialTranscript={voice.partial}
          isBusy={isProcessingVoice}
          speakingNpcId={speakingNpcId}
          lastTranscript={lastTranscript}
          latency={voice.latency}
          onSelectNpc={setSelectedNpcId}
          onToggleVoice={handleToggleRecording}
        />
      </main>

      {/* Offline PWA Indicator */}
      {!isOnline && (
        <div className="comic-card fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-xl bg-amber-400 px-3 py-1.5 text-xs font-extrabold text-slate-950">
          <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Offline Mode — Cached Assets Active</span>
        </div>
      )}

      {modalMode === 'briefing' && (
        <BriefingModal
          onSelectStarter={handleSelectStarter}
          onStartMission={() => setModalMode('mission')}
          onClose={() => setModalMode('none')}
        />
      )}

      {modalMode === 'mission' && (
        <MissionMode muted={muted} onExit={() => setModalMode('briefing')} />
      )}

      {(modalMode === 'storyboard' || modalMode === 'endings') && (
        <StoryboardModal
          mode={modalMode}
          frames={frames}
          unlockedEndings={unlockedEndings}
          onClose={() => setModalMode('none')}
        />
      )}

      {worldState.endingReached && modalMode === 'none' && (
        <EndingModal
          endingId={worldState.endingReached}
          turnCount={worldState.turnCount}
          heatLevel={worldState.heatLevel}
          latestScene={currentScene}
          onViewStoryboard={() => setModalMode('storyboard')}
          onPlayAgain={() => setModalMode('briefing')}
        />
      )}
    </div>
  );
}
