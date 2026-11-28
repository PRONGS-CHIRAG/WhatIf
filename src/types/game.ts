export type RoomId =
  | 'lobby'
  | 'breakroom'
  | 'vp_office'
  | 'server_closet'
  | 'antechamber'
  | 'vault';

export type NpcId = 'barney' | 'chloe' | 'milo' | 'aura';

export type NpcAnimationState = 'idle' | 'talking' | 'sweating' | 'cheering' | 'panicking';

export type PropEffect = 'foam_eruption' | 'spark' | 'alarm_flash' | 'loot_shower' | 'confetti';

export type EndingId =
  | 'ghost_protocol'
  | 'series_b_con'
  | 'decaf_chaos'
  | 'accidental_hero'
  | 'comedy_bust';

export interface ChatMessage {
  id: string;
  sender: 'player' | 'npc' | 'system';
  text: string;
  innerThought?: string;
  turn: number;
}

export interface NpcState {
  id: NpcId;
  name: string;
  shortName: string;
  role: string;
  portraitUrl: string;
  currentRoomId: RoomId;
  trust: number;
  suspicion: number;
  mood: string;
  animationState: NpcAnimationState;
  distractedBy: string | null;
  knownGossip: string[];
  secretsHeld: string[];
  stagePosition: { x: number; y: number };
  dialogueHistory: ChatMessage[];
}

export interface RoomProp {
  id: string;
  hotkey: '1' | '2' | '3' | '4';
  label: string;
  comedyTooltip: string;
  position: { x: number; y: number };
  requiresFlag?: string;
  consumedFlag?: string;
  effect: PropEffect;
}

export interface RoomState {
  id: RoomId;
  name: string;
  shortLabel: string;
  backdropUrl: string;
  securityLevel: 'PUBLIC' | 'STAFF' | 'RESTRICTED' | 'MAXIMUM';
  description: string;
  cameraActive: boolean;
  locked: boolean;
  unlockHint: string;
  adjacentRooms: RoomId[];
  props: RoomProp[];
  miniMapRect: { x: number; y: number; w: number; h: number };
}

export interface WorldState {
  turnCount: number;
  heatLevel: number;
  playerRoomId: RoomId;
  alarmTriggered: boolean;
  vaultUnlocked: boolean;
  lootSecured: boolean;
  discoveredClues: string[];
  activeFlags: string[];
  eventLog: string[];
  endingReached: EndingId | null;
}

export interface StoryboardFrame {
  id: string;
  turn: number;
  title: string;
  caption: string;
  prompt: string;
  /** F13 drawing: a /world/*.svg path or an SVG data URL */
  imageUrl?: string;
  /** character cutouts composited beside the F13 subject */
  castIds?: NpcId[];
  sourceEngine: 'f13';
  roomId: RoomId;
}

export interface EndingDefinition {
  id: EndingId;
  title: string;
  subtitle: string;
  toneTag: string;
  summary: string;
  epilogue: string;
}

export interface StoryStarter {
  id: string;
  title: string;
  angle: string;
  description: string;
  startingRoom: RoomId;
  initialPromptTarget: NpcId;
  openingVoiceLine: string;
}

export interface InteractApiResponse {
  npcReply: string;
  innerThought: string;
  trustDelta: number;
  suspicionDelta: number;
  heatDelta: number;
  newMood: string;
  animationState: NpcAnimationState;
  propEffect?: PropEffect | null;
  distractedBy?: string | null;
  moveTargetNpcToRoom?: RoomId | null;
  gossipBroadcast?: {
    targetNpcId: NpcId;
    gossipText: string;
  } | null;
  discoveredClue?: string | null;
  worldFlagsToAdd?: string[];
  cameraDisabledInRoom?: RoomId | null;
  unlockRoomId?: RoomId | null;
  eventHeadline: string;
  sceneTitle?: string | null;
  scenePrompt?: string | null;
  endingTriggered?: EndingId | null;
}
