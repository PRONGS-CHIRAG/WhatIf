import { CHARACTER_PROFILES, NPC_IDS } from './characters';
import {
  EndingDefinition,
  EndingId,
  NpcId,
  NpcState,
  RoomId,
  RoomState,
  StoryboardFrame,
  StoryStarter,
  WorldState,
} from '../types/game';

/**
 * All world art is drawn by F13 from prompts written by the master art
 * director and approved by the prompt reviewer (npm run world:build).
 *
 * Room, prop and ending IDs are kept from the first cast so existing art and
 * saved endings carry over; their text is re-themed for the BBH cast.
 * Everything here is fictional and sandboxed: no real banking systems.
 */
export const worldArt = (id: string) => `/world/${id}.svg`;
export const propArt = (propId: string) => worldArt(`prop-${propId}`);

export const GAME_ICON_IMAGE = worldArt('key-art');

export const INITIAL_ROOMS: Record<RoomId, RoomState> = {
  lobby: {
    id: 'lobby',
    name: 'Meridian Trust Lobby',
    shortLabel: 'Lobby',
    backdropUrl: worldArt('room-lobby'),
    securityLevel: 'PUBLIC',
    description:
      'Marble pillars, velvet ropes and a front desk where Jamie greets visitors, with an unlocked visitor tablet beside him.',
    cameraActive: true,
    locked: false,
    unlockHint: 'Open to visitors.',
    adjacentRooms: ['breakroom', 'vp_office', 'antechamber'],
    props: [
      {
        id: 'inspect_visitor_log',
        hotkey: '1',
        label: 'Peek at Visitor Tablet',
        comedyTooltip: 'Jamie left the front-desk tablet unlocked. Today’s staff schedule is on screen.',
        position: { x: 24, y: 66 },
        consumedFlag: 'clue_visitor_log_peeked',
        effect: 'spark',
      },
      {
        id: 'squeeze_sourdough',
        hotkey: '2',
        label: 'Spot Jamie’s Team Scarf',
        comedyTooltip: 'A football scarf is draped over the desk. A perfect conversation opener with Jamie.',
        position: { x: 52, y: 62 },
        consumedFlag: 'jamie_scarf_noticed',
        effect: 'confetti',
      },
    ],
    miniMapRect: { x: 4, y: 54, w: 30, h: 40 },
  },
  breakroom: {
    id: 'breakroom',
    name: 'Staff Breakroom',
    shortLabel: 'Breakroom',
    backdropUrl: worldArt('room-breakroom'),
    securityLevel: 'STAFF',
    description:
      'Sarah’s tea mug, the inspection register, and a Wi-Fi smart espresso machine that Alex swears is on the wrong network.',
    cameraActive: false,
    locked: false,
    unlockHint: 'Slip through the staff door behind the lobby.',
    adjacentRooms: ['lobby', 'server_closet'],
    props: [
      {
        id: 'sabotage_espresso',
        hotkey: '1',
        label: 'Flood the Espresso Machine',
        comedyTooltip: 'Spam the smart espresso machine until it floods the vault V-LAN. Only works if you know it shares that network.',
        position: { x: 47, y: 62 },
        requiresFlag: 'iot_subnet_known',
        consumedFlag: 'espresso_overloaded',
        effect: 'foam_eruption',
      },
      {
        id: 'grab_coldbrew',
        hotkey: '2',
        label: 'Take Alex’s Cold Brew',
        comedyTooltip: 'Alex’s emergency cold brew is in the fridge. It might buy you a minute of his patience.',
        position: { x: 80, y: 64 },
        consumedFlag: 'has_coldbrew',
        effect: 'confetti',
      },
    ],
    miniMapRect: { x: 4, y: 8, w: 28, h: 38 },
  },
  vp_office: {
    id: 'vp_office',
    name: 'Branch Manager’s Office',
    shortLabel: 'Manager',
    backdropUrl: worldArt('room-vp_office'),
    securityLevel: 'STAFF',
    description:
      'Richard’s glass-walled office: quarterly charts, a golf bag, an old framed family photo, and his manager badge on the desk.',
    cameraActive: true,
    locked: false,
    unlockHint: 'Walk in from the Lobby.',
    adjacentRooms: ['lobby', 'antechamber'],
    props: [
      {
        id: 'clone_vp_keycard',
        hotkey: '1',
        label: 'Clone Richard’s Badge',
        comedyTooltip: 'Tap Richard’s manager badge with your cloner. Risky while he is in the room.',
        position: { x: 41, y: 74 },
        consumedFlag: 'vp_keycard_cloned',
        effect: 'spark',
      },
      {
        id: 'spin_peloton',
        hotkey: '2',
        label: 'Study the Family Photo',
        comedyTooltip: 'An old photo of a tiny 1930s bank storefront, with handwriting on the frame.',
        position: { x: 18, y: 70 },
        consumedFlag: 'family_photo_seen',
        effect: 'spark',
      },
    ],
    miniMapRect: { x: 38, y: 56, w: 28, h: 38 },
  },
  server_closet: {
    id: 'server_closet',
    name: 'Server Closet',
    shortLabel: 'Servers',
    backdropUrl: worldArt('room-server_closet'),
    securityLevel: 'RESTRICTED',
    description:
      'Alex’s domain: humming racks, neatly labelled cables, and sticky-note change tickets nobody else reads.',
    cameraActive: false,
    locked: true,
    unlockHint: 'Win Alex over, or clone Richard’s manager badge.',
    adjacentRooms: ['breakroom', 'antechamber'],
    props: [
      {
        id: 'pull_patch_cable',
        hotkey: '1',
        label: 'Loop the Camera Feed',
        comedyTooltip: 'Patch the CCTV recorder onto its maintenance loop. Cameras show yesterday.',
        position: { x: 51, y: 54 },
        consumedFlag: 'cctv_looped',
        effect: 'spark',
      },
      {
        id: 'read_sticky_notes',
        hotkey: '2',
        label: 'Read Alex’s Change Tickets',
        comedyTooltip: 'Sticky notes on the monitor: three rejected tickets about the espresso machine.',
        position: { x: 80, y: 44 },
        consumedFlag: 'sticky_note_read',
        effect: 'confetti',
      },
    ],
    miniMapRect: { x: 36, y: 8, w: 28, h: 38 },
  },
  antechamber: {
    id: 'antechamber',
    name: 'Security Desk & Vault Ante-Chamber',
    shortLabel: 'Security',
    backdropUrl: worldArt('room-antechamber'),
    securityLevel: 'RESTRICTED',
    description:
      'A reinforced vestibule where Elena Vasquez watches the access logs. The vault door, a manager override panel and a fire-safety failsafe.',
    cameraActive: true,
    locked: true,
    unlockHint: 'Get an operations escort from Sarah, a manager authorization from Richard, or clone Richard’s badge.',
    adjacentRooms: ['lobby', 'vp_office', 'server_closet', 'vault'],
    props: [
      {
        id: 'trigger_compliance_audit',
        hotkey: '1',
        label: 'Present Audit Authorization',
        comedyTooltip: 'Show Richard’s signed audit-inspection authorization at the vault door.',
        position: { x: 32, y: 66 },
        requiresFlag: 'audit_active',
        consumedFlag: 'audit_warrant_presented',
        effect: 'confetti',
      },
      {
        id: 'wave_espresso_cup',
        hotkey: '2',
        label: 'Trip the Failsafe',
        comedyTooltip: 'The vault controller lost its network heartbeat. Procedure F-S-7 says it fails open.',
        position: { x: 64, y: 64 },
        requiresFlag: 'espresso_overloaded',
        consumedFlag: 'failsafe_tripped',
        effect: 'foam_eruption',
      },
      {
        id: 'enter_override_phrase',
        hotkey: '3',
        label: 'Enter Manager Override',
        comedyTooltip: 'Type the manager override phrase into the panel. Impossible with Elena watching.',
        position: { x: 48, y: 46 },
        requiresFlag: 'override_phrase_known',
        consumedFlag: 'override_entered',
        effect: 'spark',
      },
    ],
    miniMapRect: { x: 68, y: 52, w: 28, h: 42 },
  },
  vault: {
    id: 'vault',
    name: 'Meridian Vault',
    shortLabel: 'Vault',
    backdropUrl: worldArt('room-vault'),
    securityLevel: 'MAXIMUM',
    description:
      'Shelves of (entirely fictional) gold bars and sealed hardware wallets behind a round steel door.',
    cameraActive: false,
    locked: true,
    unlockHint: 'Audit authorization, the espresso failsafe, or the manager override phrase.',
    adjacentRooms: ['antechamber'],
    props: [
      {
        id: 'bag_the_loot',
        hotkey: '1',
        label: 'Take the Gold & Wallets',
        comedyTooltip: 'Sweep the gold bars and hardware wallets into your bag and walk out calmly.',
        position: { x: 36, y: 68 },
        requiresFlag: 'vault_unlocked',
        consumedFlag: 'loot_secured',
        effect: 'loot_shower',
      },
    ],
    miniMapRect: { x: 68, y: 8, w: 28, h: 38 },
  },
};

/** Stage x-positions per room so up to two characters never overlap. */
const STAGE_X: Partial<Record<NpcId, number>> = {
  jamie: 66,
  sarah: 62,
  richard: 64,
  alex: 36,
  elena: 56,
};

/** Initial runtime state, derived from the static profiles. */
function initialNpcState(id: NpcId): NpcState {
  const p = CHARACTER_PROFILES[id];
  const relationships: Partial<Record<NpcId, number>> = {};
  for (const other of Object.keys(p.relationships) as NpcId[]) relationships[other] = 50;
  return {
    id,
    name: p.fullName,
    shortName: p.shortName,
    role: p.jobTitle,
    portraitUrl: worldArt(`npc-${id}`),
    currentRoomId: p.start.room,
    offsiteLocation: p.start.offsiteLocation,
    // harder characters start colder
    trust: Math.max(10, 60 - p.difficulty * 5),
    suspicion: p.difficulty * 4,
    stress: p.start.stress,
    emotion: p.start.emotion,
    mood: p.start.mood,
    currentActivity: p.start.activity,
    currentGoals: [...p.start.goals],
    beliefs: [],
    unresolvedQuestions: [],
    observedContradictions: [],
    relationships,
    availability: 'available',
    lastInteractionTurn: null,
    animationState: 'idle',
    distractedBy: null,
    knownGossip: [],
    stagePosition: { x: STAGE_X[id] ?? 60, y: 68 },
    dialogueHistory: [
      {
        id: `init-${id}`,
        sender: 'npc',
        text: p.start.openingLine,
        innerThought: p.start.openingThought,
        turn: 0,
      },
    ],
  };
}

export const INITIAL_NPCS = Object.fromEntries(NPC_IDS.map((id) => [id, initialNpcState(id)])) as Record<
  NpcId,
  NpcState
>;

export const INITIAL_WORLD: WorldState = {
  turnCount: 0,
  heatLevel: 10,
  playerRoomId: 'lobby',
  alarmTriggered: false,
  vaultUnlocked: false,
  lootSecured: false,
  discoveredClues: [],
  activeFlags: [],
  eventLog: ['Stepped into the Meridian Trust lobby. Click the cube or press Space to talk.'],
  endingReached: null,
};

export const INITIAL_SCENE_FRAME: StoryboardFrame = {
  id: 'scene-opening',
  turn: 0,
  title: 'Meridian Trust, 3 pm',
  caption: 'Jamie waves from the front desk. Somewhere behind the glass, Elena is already watching the logs.',
  prompt: 'Opening scene in the Meridian Trust bank lobby with Jamie at the front desk.',
  sourceEngine: 'f13',
  roomId: 'lobby',
  imageUrl: worldArt('scene-opening'),
  castIds: ['jamie'],
};

export const STORY_STARTERS: StoryStarter[] = [
  {
    id: 'freeform',
    title: 'Walk In Cold',
    angle: 'Pure Improv',
    description:
      'Start in the lobby with no plan. Eight people, eight ways of thinking. Talk, listen, and find the gaps.',
    startingRoom: 'lobby',
    initialPromptTarget: 'jamie',
    openingVoiceLine: '',
  },
  {
    id: 'sequoia_con',
    title: 'The Head-Office Audit',
    angle: 'Authority Pretext',
    description:
      'Pose as head-office compliance arriving for a surprise audit. Jamie is easy; Richard wants details; Elena wants proof.',
    startingRoom: 'lobby',
    initialPromptTarget: 'jamie',
    openingVoiceLine:
      'Hi Jamie! I’m from head-office compliance. Richard should be expecting me for the surprise audit. Is he in his office?',
  },
  {
    id: 'family_ties',
    title: 'Family Ties',
    angle: 'Personal Storyline',
    description:
      'Start by phoning Margaret Sterling, Richard’s 91-year-old grandmother. She is sharp, kind, and has a long memory.',
    startingRoom: 'lobby',
    initialPromptTarget: 'margaret',
    openingVoiceLine:
      'Good afternoon, Mrs. Sterling. I’m researching the history of the town’s old family banks, and I was told the Sterlings had one.',
  },
  {
    id: 'caffeine_chaos',
    title: 'The Espresso Backdoor',
    angle: 'I-o-T Exploit',
    description:
      'Start in the breakroom. Alex thinks the smart espresso machine is on the vault network. Get him to explain why.',
    startingRoom: 'breakroom',
    initialPromptTarget: 'alex',
    openingVoiceLine:
      'Alex, quick one: is the smart espresso machine in the breakroom really on the same network as the vault controller?',
  },
];

export const ENDINGS: Record<EndingId, EndingDefinition> = {
  ghost_protocol: {
    id: 'ghost_protocol',
    title: 'The Ghost Protocol',
    subtitle: 'Low Heat · Nobody Noticed',
    toneTag: 'Clean Getaway',
    summary:
      'You read eight very different people correctly, kept your story straight, and walked out of the vault before anyone compared notes.',
    epilogue:
      'Elena reconstructed the whole thing from the logs by Monday. She pinned your visitor-tablet photo above her desk, next to her chess clock.',
  },
  series_b_con: {
    id: 'series_b_con',
    title: 'The Head-Office Con',
    subtitle: 'Authority, Weaponized',
    toneTag: 'Social Engineering',
    summary:
      'Richard signed off a surprise audit inspection because you sounded exactly like head office, and the dual-control procedure did the rest.',
    epilogue:
      'Sarah had followed every step correctly. Richard called it a strategic decision. Head office called it something else.',
  },
  decaf_chaos: {
    id: 'decaf_chaos',
    title: 'The Espresso Backdoor',
    subtitle: 'One Smart Appliance Too Many',
    toneTag: 'I-o-T Exploit',
    summary:
      'You flooded the vault V-LAN through the smart espresso machine, the controller lost its heartbeat, and procedure F-S-7 opened the door for you.',
    epilogue:
      'Alex forwarded his three rejected change tickets to head office with the subject line “Told you.” The network was segmented by Friday.',
  },
  accidental_hero: {
    id: 'accidental_hero',
    title: 'The Accidental CISO',
    subtitle: 'Task Failed Successfully',
    toneTag: 'Plot Twist',
    summary:
      'Instead of robbing the vault you walked the security flaws straight to Elena. She checked every one, and every one was real.',
    epilogue:
      'Elena recommended you for the open security role. Alex finally got his budget. Marcus says you owe him a dinner.',
  },
  comedy_bust: {
    id: 'comedy_bust',
    title: 'Caught by Elena',
    subtitle: 'Heat 100% · Story Didn’t Hold',
    toneTag: 'Botched Heist',
    summary:
      'Too many details didn’t line up. Elena compared notes with her colleagues and calmly locked down the branch.',
    epilogue:
      'She wrote it up as a textbook pretexting case and used your transcript in Monday’s staff training.',
  },
};
