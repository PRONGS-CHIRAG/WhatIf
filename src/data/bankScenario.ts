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

export const GAME_ICON_IMAGE = '/src/assets/images/vaultbreach_game_icon_1795883190742.jpg';

export const INITIAL_ROOMS: Record<RoomId, RoomState> = {
  lobby: {
    id: 'lobby',
    name: 'Grand Atrium Lobby',
    shortLabel: 'Lobby',
    backdropUrl: '/src/assets/images/room_lobby_cartoon_1795883187844.jpg',
    securityLevel: 'PUBLIC',
    description:
      'Marble pillars, velvet ropes, and Barney’s prized grumpy sourdough loaf sitting right on the security podium.',
    cameraActive: true,
    locked: false,
    unlockHint: 'Open to visitors.',
    adjacentRooms: ['breakroom', 'vp_office', 'antechamber'],
    props: [
      {
        id: 'inspect_visitor_log',
        hotkey: '1',
        label: 'Peek Visitor iPad',
        comedyTooltip: 'Check the unlocked tablet beside Barney’s sourdough.',
        position: { x: 24, y: 66 },
        consumedFlag: 'clue_visitor_log_peeked',
        effect: 'spark',
      },
      {
        id: 'squeeze_sourdough',
        hotkey: '2',
        label: 'Compliment Sourdough',
        comedyTooltip: 'Give the crusty loaf an exaggerated chef’s kiss.',
        position: { x: 52, y: 62 },
        consumedFlag: 'sourdough_praised',
        effect: 'confetti',
      },
    ],
    miniMapRect: { x: 4, y: 54, w: 30, h: 40 },
  },
  breakroom: {
    id: 'breakroom',
    name: 'Artisanal Breakroom',
    shortLabel: 'Breakroom',
    backdropUrl: '/src/assets/images/room_breakroom_cartoon_1795883188210.jpg',
    securityLevel: 'STAFF',
    description:
      'Home to a $19,000 Wi-Fi-enabled smart espresso machine wired directly into A.U.R.A.’s vault subnet.',
    cameraActive: false,
    locked: false,
    unlockHint: 'Slip through the swinging staff door behind the atrium.',
    adjacentRooms: ['lobby', 'server_closet'],
    props: [
      {
        id: 'sabotage_espresso',
        hotkey: '1',
        label: 'Yank Espresso Valve',
        comedyTooltip: 'Overload oat-milk pressure to 900 PSI and flood the sensors!',
        position: { x: 47, y: 62 },
        consumedFlag: 'espresso_overloaded',
        effect: 'foam_eruption',
      },
      {
        id: 'grab_coldbrew',
        hotkey: '2',
        label: 'Snatch Cold-Brew',
        comedyTooltip: 'Swipe Milo’s emergency double-caffeine cold brew from the neon fridge.',
        position: { x: 80, y: 64 },
        consumedFlag: 'has_coldbrew',
        effect: 'confetti',
      },
    ],
    miniMapRect: { x: 4, y: 8, w: 28, h: 38 },
  },
  vp_office: {
    id: 'vp_office',
    name: 'VP Synergy Suite',
    shortLabel: 'VP Office',
    backdropUrl: '/src/assets/images/room_vp_office_cartoon_1795883188796.jpg',
    securityLevel: 'STAFF',
    description:
      'Chloe’s glass-walled ego shrine featuring a Peloton, hockey-stick charts, and an unattended brass RFID badge.',
    cameraActive: true,
    locked: false,
    unlockHint: 'Walk in from the Lobby.',
    adjacentRooms: ['lobby', 'antechamber'],
    props: [
      {
        id: 'clone_vp_keycard',
        hotkey: '1',
        label: 'Swipe RFID Badge',
        comedyTooltip: 'Nab Chloe’s glowing executive keycard off her standing desk.',
        position: { x: 41, y: 74 },
        consumedFlag: 'vp_keycard_cloned',
        effect: 'spark',
      },
      {
        id: 'spin_peloton',
        hotkey: '2',
        label: 'Expose Peloton Receipt',
        comedyTooltip: 'Snap a photo of the "IT Coffee Budget -> Peloton" invoice on her bike.',
        position: { x: 18, y: 70 },
        consumedFlag: 'peloton_exposed',
        effect: 'alarm_flash',
      },
    ],
    miniMapRect: { x: 38, y: 56, w: 28, h: 38 },
  },
  server_closet: {
    id: 'server_closet',
    name: 'Server & Cold-Brew Closet',
    shortLabel: 'Servers',
    backdropUrl: '/src/assets/images/room_server_closet_cartoon_1795883189023.jpg',
    securityLevel: 'RESTRICTED',
    description:
      'Duct-taped server racks, rainbow spaghetti cables, and sticky notes holding the entire bank together.',
    cameraActive: false,
    locked: true,
    unlockHint: 'Bribe Milo with Cold-Brew, talk him into opening it, or swipe Chloe’s RFID badge.',
    adjacentRooms: ['breakroom', 'antechamber'],
    props: [
      {
        id: 'pull_patch_cable',
        hotkey: '1',
        label: 'Unplug Rainbow Cable',
        comedyTooltip: 'Reroute the vault laser controller onto the breakroom toaster Wi-Fi.',
        position: { x: 51, y: 54 },
        consumedFlag: 'laser_vlan_rerouted',
        effect: 'spark',
      },
      {
        id: 'read_sticky_notes',
        hotkey: '2',
        label: 'Check Sticky Notes',
        comedyTooltip: 'Read Milo’s passive-aggressive password notes taped to the CRT monitor.',
        position: { x: 80, y: 44 },
        consumedFlag: 'sticky_note_read',
        effect: 'confetti',
      },
    ],
    miniMapRect: { x: 36, y: 8, w: 28, h: 38 },
  },
  antechamber: {
    id: 'antechamber',
    name: 'Vault Ante-Chamber',
    shortLabel: 'Ante-Room',
    backdropUrl: '/src/assets/images/room_vault_cartoon_1795883189379.jpg',
    securityLevel: 'RESTRICTED',
    description:
      'Reinforced titanium vestibule monitored by A.U.R.A. Speak a voice override or flash fake Sequoia papers!',
    cameraActive: true,
    locked: true,
    unlockHint: 'Distract Barney, convince Chloe, or swipe Chloe’s RFID badge to enter.',
    adjacentRooms: ['lobby', 'vp_office', 'server_closet', 'vault'],
    props: [
      {
        id: 'trigger_compliance_audit',
        hotkey: '1',
        label: 'Flash Fake Audit Papers',
        comedyTooltip: 'Hold forged Sequoia compliance papers in front of A.U.R.A.’s lens.',
        position: { x: 32, y: 66 },
        requiresFlag: 'vc_audit_active',
        consumedFlag: 'audit_warrant_presented',
        effect: 'confetti',
      },
      {
        id: 'wave_espresso_cup',
        hotkey: '2',
        label: 'Trigger Foam Sensor',
        comedyTooltip: 'Trip the emergency beverage-hazard sensor wired to the vault door.',
        position: { x: 64, y: 64 },
        requiresFlag: 'espresso_overloaded',
        consumedFlag: 'vault_unlocked',
        effect: 'foam_eruption',
      },
    ],
    miniMapRect: { x: 68, y: 52, w: 28, h: 42 },
  },
  vault: {
    id: 'vault',
    name: 'Meridian Crypto & Gold Vault',
    shortLabel: 'Vault',
    backdropUrl: '/src/assets/images/room_vault_cartoon_1795883189379.jpg',
    securityLevel: 'MAXIMUM',
    description:
      'Stacks of shiny cartoon gold bullion next to glowing crypto wallets resting on plush velvet pillows.',
    cameraActive: false,
    locked: true,
    unlockHint: 'Trick A.U.R.A. by voice, overload espresso, reroute cables, or con Chloe!',
    adjacentRooms: ['antechamber'],
    props: [
      {
        id: 'bag_the_loot',
        hotkey: '1',
        label: 'Grab Gold & Wallets',
        comedyTooltip: 'Sweep the cold wallets and gold bars into your tote bag for the getaway!',
        position: { x: 36, y: 68 },
        requiresFlag: 'vault_unlocked',
        consumedFlag: 'loot_secured',
        effect: 'loot_shower',
      },
    ],
    miniMapRect: { x: 68, y: 8, w: 28, h: 38 },
  },
};

export const INITIAL_NPCS: Record<NpcId, NpcState> = {
  barney: {
    id: 'barney',
    name: 'Barnaby "Barney" Vance',
    shortName: 'Barney',
    role: 'Tactical Hospitality & Guard',
    portraitUrl: '/src/assets/images/npc_barney_portrait_1795881683179.jpg',
    currentRoomId: 'lobby',
    trust: 30,
    suspicion: 15,
    mood: 'Proud & Hungry',
    animationState: 'idle',
    distractedBy: null,
    knownGossip: [],
    secretsHeld: [
      'His sourdough starter and dog share the name "SirBaguette", which is also his iPad PIN.',
      'Chloe’s matte-black Tesla is parked illegally in the tow zone outside.',
    ],
    stagePosition: { x: 68, y: 68 },
    dialogueHistory: [
      {
        id: 'init-barney',
        sender: 'npc',
        text: 'Welcome to Meridian Trust! I’m Barney, Level-4 Tactical Hospitality Specialist. No outside pastries past the velvet rope!',
        innerThought: 'Please ask about my 78% hydration sourdough starter.',
        turn: 0,
      },
    ],
  },
  chloe: {
    id: 'chloe',
    name: 'Chloe Sterling',
    shortName: 'Chloe',
    role: 'VP of Synergy & Wealth',
    portraitUrl: '/src/assets/images/npc_chloe_portrait_1795881682825.jpg',
    currentRoomId: 'vp_office',
    trust: 20,
    suspicion: 30,
    mood: 'Buzzword-Charged',
    animationState: 'idle',
    distractedBy: null,
    knownGossip: [],
    secretsHeld: [
      'Executive Wi-Fi password is "synergee2026" (spelled wrong on purpose).',
      'She secretly spent Milo’s cold-brew budget on her office Peloton.',
    ],
    stagePosition: { x: 64, y: 66 },
    dialogueHistory: [
      {
        id: 'init-chloe',
        sender: 'npc',
        text: 'Unless you’re holding a $40M term sheet or an iced matcha, keep your pitch to thirty seconds. We’re hyper-scaling trust.',
        innerThought: 'If Milo finds out I bought a Peloton with his coffee budget, he’ll nuke the firewall.',
        turn: 0,
      },
    ],
  },
  milo: {
    id: 'milo',
    name: 'Milo "0xMilo" Chen',
    shortName: 'Milo',
    role: 'Overworked Junior Sysadmin',
    portraitUrl: '/src/assets/images/npc_milo_portrait_1795881684052.jpg',
    currentRoomId: 'server_closet',
    trust: 25,
    suspicion: 20,
    mood: 'Caffeinated Dread',
    animationState: 'idle',
    distractedBy: null,
    knownGossip: [],
    secretsHeld: [
      'A.U.R.A. shares the exact same admin subnet as the Breakroom Smart Espresso machine.',
      'A.U.R.A.’s emergency voice override phrase is "COMPLIANCE IS ESPRESSO".',
    ],
    stagePosition: { x: 35, y: 68 },
    dialogueHistory: [
      {
        id: 'init-milo',
        sender: 'npc',
        text: 'If you’re from HR, the server rack is supposed to smell like burnt toast. If you’ve got cold-brew, slide it under the door.',
        innerThought: 'One more buzzword from Chloe and I open every door in the building.',
        turn: 0,
      },
    ],
  },
  aura: {
    id: 'aura',
    name: 'A.U.R.A. v0.9-beta',
    shortName: 'A.U.R.A.',
    role: 'Vault Laser & Espresso AI',
    portraitUrl: '/src/assets/images/npc_aura_portrait_1795881683609.jpg',
    currentRoomId: 'antechamber',
    trust: 15,
    suspicion: 35,
    mood: 'Passive-Aggressive Polite',
    animationState: 'idle',
    distractedBy: null,
    knownGossip: [],
    secretsHeld: [
      'Treats "Executive Espresso Emergencies" as higher priority than Vault Laser security.',
      'Vulnerable to spoken prompt-injections, corporate paradoxes, and "COMPLIANCE IS ESPRESSO".',
    ],
    stagePosition: { x: 54, y: 50 },
    dialogueHistory: [
      {
        id: 'init-aura',
        sender: 'npc',
        text: 'Good day, Citizen! I am A.U.R.A. Compliance is mandatory for coffee and bullion access.',
        innerThought: 'Awaiting valid badge, spoken override phrase, or severe espresso crisis.',
        turn: 0,
      },
    ],
  },
};

export const INITIAL_WORLD: WorldState = {
  turnCount: 0,
  heatLevel: 10,
  playerRoomId: 'lobby',
  alarmTriggered: false,
  vaultUnlocked: false,
  lootSecured: false,
  discoveredClues: [],
  activeFlags: [],
  eventLog: ['Stepped into Meridian Trust Lobby. Hold Space or tap the Mic to start talking!'],
  endingReached: null,
};

export const INITIAL_SCENE_FRAME: StoryboardFrame = {
  id: 'scene-opening',
  turn: 0,
  title: 'The Grand Atrium',
  caption:
    'Barney proudly guards his crusty sourdough loaf while A.U.R.A. judges your badge compliance from afar.',
  prompt: 'Opening scene in the Meridian Trust bank lobby with Barney guarding the velvet rope.',
  sourceEngine: 'gemini-vector',
  roomId: 'lobby',
  imageUrl: '/src/assets/images/room_lobby_cartoon_1795883187844.jpg',
};

export const STORY_STARTERS: StoryStarter[] = [
  {
    id: 'freeform',
    title: 'Improvised Voice Heist',
    angle: 'Pure Improv',
    description:
      'Step into the Lobby cold. Speak into your mic to bluff guards, start rumors, and poke goofy props.',
    startingRoom: 'lobby',
    initialPromptTarget: 'barney',
    openingVoiceLine: '',
  },
  {
    id: 'sequoia_con',
    title: 'Fake Sequoia Audit',
    angle: 'VC Hubris Con',
    description:
      'Start right in front of Barney pretending to be a panicked Sequoia partner inspecting Chloe’s vault.',
    startingRoom: 'lobby',
    initialPromptTarget: 'barney',
    openingVoiceLine:
      'Barney! I am Marcus from Sequoia Capital—Chloe’s $40 million Series B expires in five minutes unless I inspect the vault right now!',
  },
  {
    id: 'caffeine_chaos',
    title: 'Operation Decaf Chaos',
    angle: 'Espresso Sabotage',
    description:
      'Start in the Breakroom ready to turn Milo against Chloe and crank the smart espresso machine to 900 PSI.',
    startingRoom: 'breakroom',
    initialPromptTarget: 'milo',
    openingVoiceLine:
      'Milo, heads up! Chloe just bragged she cut your cold-brew budget to zero to buy an office Peloton.',
  },
];

export const ENDINGS: Record<EndingId, EndingDefinition> = {
  ghost_protocol: {
    id: 'ghost_protocol',
    title: 'The Ghost Protocol',
    subtitle: 'Zero Alarms · Smooth-Talking Legend',
    toneTag: 'Mastermind Clean Sweep',
    summary:
      'You talked circles around every guard, bypassed the cameras by voice, and strolled out the front door with millions in crypto keys.',
    epilogue:
      'Barney got Employee of the Month for "making the nice stranger feel so welcome." Chloe blamed Mercury retrograde.',
  },
  series_b_con: {
    id: 'series_b_con',
    title: 'The Series B Acquisition Con',
    subtitle: 'Executive Ego Weaponized',
    toneTag: 'Silicon Valley Satire',
    summary:
      'You convinced Chloe Sterling that handing over the vault’s cold wallets was a mandatory "liquidity showcase" for a fake $40M round.',
    epilogue:
      'Chloe posted a celebratory LinkedIn thread thanking you for "disrupting physical bullion storage" twelve minutes before realizing the vault was empty.',
  },
  decaf_chaos: {
    id: 'decaf_chaos',
    title: 'Operation Decaf Chaos',
    subtitle: '900 PSI Oat-Milk Foam Eruption',
    toneTag: 'Absurd Slapstick',
    summary:
      'Overloading the smart espresso rig drowned the breakroom in oat-milk foam, forcing A.U.R.A. to shut down the vault lasers in sheer panic.',
    epilogue:
      'Milo watched the foam avalanche on CCTV, sipped his spare cold-brew, and closed the incident ticket as "Working As Intended."',
  },
  accidental_hero: {
    id: 'accidental_hero',
    title: 'The Accidental CISO',
    subtitle: 'Task Failed Successfully',
    toneTag: 'Unexpected Plot Twist',
    summary:
      'You exposed Chloe’s Peloton slush fund and A.U.R.A.’s espresso backdoor so loudly that the board hired you as Chief Security Officer on the spot.',
    epilogue:
      'Your new salary triples the vault take, Milo calls you "Boss," and Barney still asks you to rate his sourdough hydration every Tuesday.',
  },
  comedy_bust: {
    id: 'comedy_bust',
    title: 'Tackled Over Sourdough',
    subtitle: 'Heat 100% · Security Lockout',
    toneTag: 'Botched Caper',
    summary:
      'Too many red flags and wild bluffs triggered total lockdown before you could slip out with the loot.',
    epilogue:
      'Barney tackled you with an artisanal baguette under one arm while A.U.R.A. blasted smooth elevator jazz over the PA.',
  },
};
