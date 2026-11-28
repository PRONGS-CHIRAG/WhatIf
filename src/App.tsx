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
const NPC_ORDER: NpcId[] = ['barney', 'chloe', 'milo', 'aura'];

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
  const [selectedNpcId, setSelectedNpcId] = useState<NpcId>('barney');
  const [frames, setFrames] = useState<StoryboardFrame[]>([INITIAL_SCENE_FRAME]);
  const [isGeneratingVisual, setIsGeneratingVisual] = useState(false);
  const [isProcessingVoice, setIsProcessingVoice] = useState(false);
  const [activeEffect, setActiveEffect] = useState<PropEffect | null>(null);
  const [lastTranscript, setLastTranscript] = useState('');
  const [apiError, setApiError] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [modalMode, setModalMode] = useState<'none' | 'storyboard' | 'endings' | 'briefing'>('briefing');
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
  const applyInteractionRef = useRef<(targetId: NpcId, data: InteractApiResponse) => void>(() => {});
  const appendPlayerLineRef = useRef<(targetId: NpcId, text: string) => void>(() => {});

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
      onResult: (npcId, _transcript, data) => applyInteractionRef.current(npcId, data),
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

  const speakNpcReply = useCallback(
    async (npcId: NpcId, text: string) => {
      if (muted || !text.trim()) return;
      if (audioPlayerRef.current) {
        audioPlayerRef.current.pause();
        audioPlayerRef.current = null;
      }
      // streamed over the live voice socket (gapless PCM); HTTP only as a fallback
      if (await voice.speak(npcId, text)) return;
      try {
        const res = await fetch('/api/voice/speak', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ npcId, text }),
        });
        const data = await res.json();
        if (!res.ok || !data.audioDataUrl) return;
        const audio = new Audio(data.audioDataUrl);
        audioPlayerRef.current = audio;
        await audio.play().catch(() => {});
      } catch {
        // voice is optional
      }
    },
    [muted, voice.speak]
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

  /** Apply a character's response to the world. Reads state via refs (safe from async voice events). */
  const applyInteraction = useCallback(
    (targetId: NpcId, data: InteractApiResponse) => {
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
      } else if (vaultNowUnlocked) {
        soundFx.playVaultOpen();
      } else if (data.trustDelta > 0 || data.discoveredClue) {
        soundFx.playSuccess();
      }

      if (data.propEffect) {
        triggerEffect(data.propEffect);
      }

      setRooms((prevRooms) => {
        const updated = { ...prevRooms };
        if (mergedFlags.includes('server_unlocked') || data.unlockRoomId === 'server_closet') {
          updated.server_closet = { ...updated.server_closet, locked: false };
        }
        if (
          mergedFlags.includes('barney_distracted') ||
          mergedFlags.includes('vc_audit_active') ||
          mergedFlags.includes('vp_keycard_cloned') ||
          data.unlockRoomId === 'antechamber'
        ) {
          updated.antechamber = { ...updated.antechamber, locked: false };
        }
        if (data.cameraDisabledInRoom && updated[data.cameraDisabledInRoom]) {
          updated[data.cameraDisabledInRoom] = {
            ...updated[data.cameraDisabledInRoom],
            cameraActive: false,
          };
        }
        if (mergedFlags.includes('cctv_looped')) {
          updated.lobby = { ...updated.lobby, cameraActive: false };
          updated.vp_office = { ...updated.vp_office, cameraActive: false };
          updated.antechamber = { ...updated.antechamber, cameraActive: false };
        }
        if (vaultNowUnlocked) {
          updated.antechamber = { ...updated.antechamber, locked: false };
          updated.vault = { ...updated.vault, locked: false };
        }
        return updated;
      });

      setNpcs((prevNpcs) => {
        const next = { ...prevNpcs };
        const currentTarget = next[targetId];
        next[targetId] = {
          ...currentTarget,
          trust: Math.max(0, Math.min(100, currentTarget.trust + data.trustDelta)),
          suspicion: Math.max(0, Math.min(100, currentTarget.suspicion + data.suspicionDelta)),
          mood: data.newMood || currentTarget.mood,
          animationState: data.animationState || 'talking',
          distractedBy: data.distractedBy ?? currentTarget.distractedBy,
          currentRoomId: data.moveTargetNpcToRoom || currentTarget.currentRoomId,
          dialogueHistory: [
            ...currentTarget.dialogueHistory,
            {
              id: `npc-${Date.now()}`,
              sender: 'npc',
              text: data.npcReply,
              innerThought: data.innerThought,
              turn: nextTurn,
            },
          ],
        };

        if (data.gossipBroadcast) {
          const gId = data.gossipBroadcast.targetNpcId;
          if (next[gId]) {
            next[gId] = {
              ...next[gId],
              knownGossip: [...next[gId].knownGossip, data.gossipBroadcast.gossipText],
            };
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
    [recordEndingUnlocked, triggerEffect, triggerLiveVisual]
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
        speakNpcReply(targetId, data.npcReply);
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
          : 'Stepped into Meridian Trust Lobby. Click the cube or press Space to speak!',
      ],
    });
    setSelectedNpcId(starter?.initialPromptTarget || 'barney');
    setFrames([INITIAL_SCENE_FRAME]);
    setLastTranscript('');
    setApiError(null);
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
      const flag = prop.consumedFlag;
      const nextTurn = worldState.turnCount + 1;
      const updatedFlags = flag
        ? Array.from(new Set([...worldState.activeFlags, flag]))
        : [...worldState.activeFlags];

      let headline = `Triggered: ${prop.label}`;
      let newClue: string | null = null;
      let sceneTitle: string | null = null;
      let scenePrompt: string | null = null;
      let ending: EndingId | null = null;
      let heatDelta = 0;

      triggerEffect(prop.effect);

      if (prop.id === 'inspect_visitor_log') {
        newClue = 'Barney Tablet PIN: "SirBaguette" · Executive Wi-Fi: "synergee2026"';
        headline = 'Peeked at the Lobby iPad and spotted Barney’s sourdough PIN ("SirBaguette").';
        soundFx.playSuccess();
      } else if (prop.id === 'squeeze_sourdough') {
        headline = 'Gave Barney’s crusty sourdough a dramatic chef’s kiss—Barney is beaming!';
        soundFx.playSuccess();
        setNpcs((prev) => ({
          ...prev,
          barney: {
            ...prev.barney,
            trust: Math.min(100, prev.barney.trust + 18),
            mood: 'Flattered Baker',
            animationState: 'cheering',
          },
        }));
      } else if (prop.id === 'grab_coldbrew') {
        newClue = 'Bribe Item: Double-Caffeine Cold-Brew for Milo';
        headline = 'Snatched an emergency cold-brew from the glowing breakroom fridge!';
        soundFx.playSuccess();
      } else if (prop.id === 'sabotage_espresso') {
        heatDelta = 15;
        headline = 'Yanked the smart espresso valve! 900 PSI oat-milk foam is everywhere!';
        sceneTitle = 'The Great Oat-Milk Eruption';
        scenePrompt =
          'A shiny cartoon smart espresso machine blasts giant whipped oat-milk clouds across a tech bank breakroom while alarm lights blink.';
        soundFx.playAlert();
        updatedFlags.push('vault_unlocked');
        setRooms((prev) => ({
          ...prev,
          antechamber: { ...prev.antechamber, locked: false },
          vault: { ...prev.vault, locked: false },
        }));
      } else if (prop.id === 'clone_vp_keycard') {
        newClue = 'Cloned RFID Badge: Chloe Sterling (Executive Tier)';
        headline = 'Swiped Chloe’s golden RFID badge off her desk! Server & Ante-Room unlocked.';
        soundFx.playSuccess();
        setRooms((prev) => ({
          ...prev,
          server_closet: { ...prev.server_closet, locked: false },
          antechamber: { ...prev.antechamber, locked: false },
        }));
      } else if (prop.id === 'spin_peloton') {
        newClue = 'Dirt on Chloe: Bought a $2,400 Peloton using Milo’s Cold-Brew Budget';
        headline = 'Found Chloe’s secret Peloton receipt! Tell Milo or expose her by voice.';
        sceneTitle = 'The Peloton Receipt Scandal';
        scenePrompt =
          'A sneaky cartoon thief snaps a Polaroid of a glowing Peloton invoice labeled IT COFFEE FUND inside a fancy corner office.';
        soundFx.playSuccess();
      } else if (prop.id === 'pull_patch_cable') {
        headline = 'Unplugged the rainbow vault fiber cable! Main Vault door popped open!';
        soundFx.playVaultOpen();
        updatedFlags.push('vault_unlocked');
        setRooms((prev) => ({
          ...prev,
          vault: { ...prev.vault, locked: false },
        }));
      } else if (prop.id === 'read_sticky_notes') {
        newClue = 'Voice Override Phrase: "COMPLIANCE IS ESPRESSO"';
        headline = 'Read Milo’s neon sticky note: Speak "COMPLIANCE IS ESPRESSO" to A.U.R.A.!';
        soundFx.playSuccess();
      } else if (prop.id === 'trigger_compliance_audit') {
        headline = 'Flashed forged Sequoia audit papers at A.U.R.A.—Vault unlocked!';
        soundFx.playVaultOpen();
        updatedFlags.push('vault_unlocked');
        setRooms((prev) => ({
          ...prev,
          vault: { ...prev.vault, locked: false },
        }));
      } else if (prop.id === 'wave_espresso_cup') {
        headline = 'Tripped the espresso hazard sensor—A.U.R.A. dropped the Vault Lasers!';
        soundFx.playVaultOpen();
        updatedFlags.push('vault_unlocked');
        setRooms((prev) => ({
          ...prev,
          vault: { ...prev.vault, locked: false },
        }));
      } else if (prop.id === 'bag_the_loot') {
        soundFx.playVaultOpen();
        if (updatedFlags.includes('espresso_overloaded')) {
          ending = 'decaf_chaos';
        } else if (updatedFlags.includes('vc_audit_active')) {
          ending = 'series_b_con';
        } else {
          ending = 'ghost_protocol';
        }
        headline = 'Grabbed the gold bars and crypto wallets! Getaway complete!';
        sceneTitle = 'Grand Vault Getaway';
        scenePrompt =
          'A triumphant cartoon heist mastermind stuffs shiny gold bullion and glowing crypto hardware wallets into a canvas bag inside an open bank vault.';
        recordEndingUnlocked(ending);
      }

      const nextHeat = Math.max(0, Math.min(100, worldState.heatLevel + heatDelta));

      setWorldState((prev) => ({
        ...prev,
        turnCount: nextTurn,
        heatLevel: nextHeat,
        vaultUnlocked: prev.vaultUnlocked || updatedFlags.includes('vault_unlocked'),
        lootSecured: prev.lootSecured || updatedFlags.includes('loot_secured'),
        activeFlags: Array.from(new Set(updatedFlags)),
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
    [recordEndingUnlocked, triggerEffect, triggerLiveVisual, worldState]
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
          onClose={() => setModalMode('none')}
        />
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
