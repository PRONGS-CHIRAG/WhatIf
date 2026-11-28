export type RoomId =
  | 'lobby'
  | 'breakroom'
  | 'vp_office'
  | 'server_closet'
  | 'antechamber'
  | 'vault';

export type NpcId =
  | 'richard'
  | 'alex'
  | 'sarah'
  | 'elena'
  | 'jamie'
  | 'victoria'
  | 'marcus'
  | 'margaret';

/** The 12 emotional states every character can be in (spec §12). */
export type EmotionalState =
  | 'neutral'
  | 'happy'
  | 'curious'
  | 'confused'
  | 'suspicious'
  | 'angry'
  | 'anxious'
  | 'disappointed'
  | 'excited'
  | 'frustrated'
  | 'concerned'
  | 'relaxed';

/** How a character holds a piece of information. */
export type BeliefStatus = 'verified' | 'belief' | 'assumption';

export interface NpcBelief {
  text: string;
  status: BeliefStatus;
  turn: number;
}

/** Whether a character's last line reached the player as Gradium speech or fell back to text. */
export type VoiceDelivery = 'spoken' | 'failed';

export type NpcAnimationState = 'idle' | 'talking' | 'sweating' | 'cheering' | 'panicking';

export type PropEffect = 'foam_eruption' | 'spark' | 'alarm_flash' | 'loot_shower' | 'confetti';

/** IDs kept from the first cast so saved endings carry over; their copy is re-themed. */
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
  /** npc lines only: the observable reason for the character's decision */
  rationale?: string;
  /** npc lines only: undefined until it has been voiced */
  voice?: VoiceDelivery;
}

/**
 * Dynamic runtime state of one character. The static profile (personality,
 * reasoning model, knowledge scores…) lives in src/data/characters.ts and is
 * never sent over the wire.
 */
export interface NpcState {
  id: NpcId;
  name: string;
  shortName: string;
  role: string;
  portraitUrl: string;
  /** a bank room, or null when the character is off-site (reachable by phone) */
  currentRoomId: RoomId | null;
  /** where an off-site character is, e.g. "Sterling Interiors studio" */
  offsiteLocation: string | null;
  trust: number;
  suspicion: number;
  stress: number;
  emotion: EmotionalState;
  /** short display phrase for the mood tag */
  mood: string;
  currentActivity: string;
  currentGoals: string[];
  beliefs: NpcBelief[];
  unresolvedQuestions: string[];
  observedContradictions: string[];
  /** affinity toward other characters, -100..100 */
  relationships: Partial<Record<NpcId, number>>;
  availability: 'available' | 'busy' | 'unavailable';
  lastInteractionTurn: number | null;
  animationState: NpcAnimationState;
  distractedBy: string | null;
  /** things other characters have told this character */
  knownGossip: string[];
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
  emotion: EmotionalState;
  stressDelta: number;
  beliefUpdates: { text: string; status: BeliefStatus }[];
  contradictionNoted: string | null;
  unresolvedQuestion: string | null;
  /** short, observable reason for what the character decided (not hidden reasoning) */
  decisionRationale: string;
  requestRefused: boolean;
  relationshipChange: { npcId: NpcId; delta: number } | null;
  /** the character leaves the bank building (becomes off-site) */
  leftBuilding: boolean;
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
