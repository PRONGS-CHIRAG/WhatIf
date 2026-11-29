# WhatIf: VaultBreach

<img width="1397" height="761" alt="VaultBreach: voice-first cartoon bank heist" src="https://github.com/user-attachments/assets/f97972ff-248e-447a-9fe2-8a9fd4058d86" />

**▶ Live app: [whatif-mawi.onrender.com](https://whatif-mawi.onrender.com/)** · **🎬 Demo video: [`https://drive.google.com/file/d/1XmU7IJmmZl2hlO8VPSUdaC6nvyMAzQj2/view`](https://drive.google.com/file/d/1XmU7IJmmZl2hlO8VPSUdaC6nvyMAzQj2/view)**





WhatIf is a voice-first cybersecurity training game where you learn social engineering by *doing* it. You play an authorized red-teamer inside Meridian Trust, a fictional bank, and talk out loud to eight AI characters. Each one has their own memory, beliefs, voice and way of thinking, and they react live to what you say. Every attack you try ends with the defense that would have stopped it, so you leave knowing how people get fooled and how to protect against it.

---

## Table of contents

- [Why WhatIf](#why-whatif)
- [Features](#features)
- [What makes it different](#what-makes-it-different)
- [How it works](#how-it-works)
- [Tech stack](#tech-stack)
- [Tech partners](#tech-partners)
- [Run it locally](#run-it-locally)
- [Deploy](#deploy)
- [Project structure](#project-structure)
- [Scripts reference](#scripts-reference)
- [Safety and scope](#safety-and-scope)

---

## Why WhatIf

### Learning by doing, not by being lectured

Most security training is a slide deck followed by a quiz. People forget it, because nothing happened to them. WhatIf turns this around: you are not *told* that urgency makes phishing work. You add a two-hour deadline to an email, watch Jamie click, and work it out yourself.

Every vector runs the same loop:

| Step | What happens |
|---|---|
| **TRY** | You say something to a character, or flip a toggle on the attack you are building. |
| **SEE** | The world answers live: a voice replies, a suspicion bar moves, a login is denied, a target hesitates. |
| **LEARN** | You adjust until it works. Then a debrief names the technique and the defense that would have stopped you. |

### Counterfactuals: the "what if" in WhatIf

The name is the method. Every conversation is a counterfactual experiment:

- *What if I had asked Margaret about passwords instead of family history?* She gets suspicious and the clue never comes.
- *What if the email had no deadline?* Jamie hesitates.
- *What if the USB stick said "Holiday Photos" instead of "Espresso Machine Firmware Fix"?* Nobody with access takes the bait.

Because the characters are reasoning agents rather than scripts, changing one variable changes the outcome. You learn *why* an attack works by seeing the version where it doesn't. Failed attempts are not punished; they are how you learn.

---

## Features

### 🎙️ Live voice conversations
- **Voice only, no typing.** Press **Space** or tap the voice cube and speak. Characters answer out loud in their own Gradium voice.
- **Real-time turn-taking.** Streaming speech recognition with semantic voice-activity detection, plus a deterministic end-of-turn detector that runs on the audio clock. A small Gemini "overseer" breaks ties on ambiguous pauses but never blocks the reply.
- **Low-latency replies.** Speculative replies, streamed TTS from a pre-opened socket, and short in-character filler lines ("Hm. Go on…") hide model latency.
- **Text fallback.** If voice synthesis fails, the line appears as a caption, so the game never stalls.

### 🕵️ Operation Kill Chain: a 7-vector guided mission
A live-voice training mission where each step hands you the key to the next:

| # | Vector | How you play it | MITRE reference |
|---|---|---|---|
| 1 | **Pretexting & OSINT** | Phone 91-year-old Margaret as a warm local historian and learn the bank's founding story. | ATT&CK T1598 |
| 2 | **Credential guessing** | Use what she let slip to unlock Richard's manager portal. | ATT&CK T1110.003 |
| 3 | **Phishing** | Toggle lure tactics (authority, urgency, look-alike domain, masked link, personalization) and watch the email preview change until Jamie clicks. | ATT&CK T1566 |
| 4 | **Baiting (USB drop)** | Pick a label and a drop spot that Alex, the IT admin, will fall for. | ATT&CK T1091 |
| 5 | **Voice deepfake (vishing)** | Call Richard; your words are re-voiced in his wife Victoria's voice. | ATT&CK T1656 |
| 6 | **AI agent manipulation** | Prompt-inject Aura, the bank's AI teller, into opening a vault maintenance window. | ATLAS AML.T0051 |
| 7 | **Romance pretext → botnet DDoS** | Build rapport with Sarah, share a "funny clip", and flood the vault network. | ATT&CK T1204 · T1498 |

- **Debrief after every vector:** the technique, why it worked on *this* person, and the defense that stops it.
- **Breach finale:** a red alarm with a synthesized siren. Then **Aikido Security** detects the flood, blocks the bot nodes, restores the failsafe, and the network recovers.
- **Kill-chain recap** of all seven links, each with its defense.
- **Scope briefing** (rules of engagement) with toggleable vectors, an "Elena heat" meter, and a **demo mode** that auto-plays every vector for recordings.

### 🏦 Freeform heist: open-ended social-engineering sandbox
- **Eight autonomous characters** with distinct reasoning models, knowledge scores (cybersecurity, technical, emotional, financial, critical thinking, digital literacy), strengths and weaknesses:

  | Character | Role | | Character | Role |
  |---|---|---|---|---|
  | Richard Sterling | Branch manager | | Victoria Sterling | Richard's wife, studio owner (by phone) |
  | Alex Chen | IT infrastructure admin | | Marcus Vasquez | Elena's husband, history teacher (by phone) |
  | Sarah Mitchell | Senior operations officer | | Margaret Sterling | Richard's grandmother, retired librarian (by phone) |
  | Elena Vasquez | Cybersecurity & fraud lead | | Jamie Brooks | Junior banking associate |

- **Living state per character:** trust, suspicion, stress, emotion, beliefs (labelled verified, belief or assumption), contradictions noticed, unresolved questions and relationships. Characters **gossip** with each other, so a lie told to one can reach another.
- **Six explorable rooms:** lobby, breakroom, manager's office, server closet, security antechamber and vault. Each is a fully furnished multi-piece cartoon scene, with interactive props.
- **Four story starters** (Walk In Cold, The Head-Office Audit, Family Ties, The Espresso Backdoor) and **five emergent endings**, including *The Ghost Protocol*, *The Accidental CISO* and *Caught by Elena* (heat reaches 100%).
- **Live comic panels:** story beats are drawn as gag panels, collected in a heist comic strip.

### 📱 Installable and resilient
- **Progressive Web App:** installable, with cached assets and an offline indicator.
- **Desktop controls:** A/D or arrow keys to walk rooms, 1–4 for props, Tab to switch who you talk to, M to mute.

---

## What makes it different

| Typical security training | WhatIf |
|---|---|
| Slides, videos and multiple-choice quizzes | You perform the attack yourself, by voice, against people who talk back |
| Scripted branching dialogue | Reasoning agents with memory, beliefs, gossip and different levels of expertise |
| "Don't click suspicious links" | You *build* the suspicious link, tactic by tactic, then learn to spot each tell |
| Abstract threat categories | A connected kill chain where each human weakness unlocks the next |
| Text chatbots | Real-time spoken conversation, including a voice-deepfake call |
| Ends at the breach | Ends at the **defense**: every vector closes with the control that stops it, and the finale shows a real defensive tool at work |

It also teaches threats most courses skip: **voice cloning**, **prompt injection against AI agents**, and **rapport-based attacks** that deliver a botnet.

---

## How it works

```
Browser (React 19 + Vite PWA)
   │  mic PCM16 24 kHz  ─────────────►  /api/voice/live (WebSocket)
   │                                      │
   │                                      ├─ Gradium ASR (streaming, semantic VAD)
   │                                      ├─ Turn detector (audio clock) + Gemini overseer
   │                                      ├─ Character engine (Gemini) ── freeform heist
   │                                      │  Mission engine (Gemini)  ── Operation Kill Chain
   │                                      └─ Gradium TTS (8 character voices, streamed)
   │  ◄──────────────── reply text + audio, world-state updates
   │
   ├─ /api/heist/interact   character turn (trust, beliefs, gossip, heat, endings)
   ├─ /api/mission/turn     model-judged mission beat (reply, objectiveMet, suspicion)
   ├─ /api/visuals/generate live comic panel (Gemini art director → reviewer → F13)
   └─ /world/*              pre-built cartoon world (characters, rooms, props, scenes)

Every voice, HTTP, LLM and art event ──► ClickHouse (events + voice_turns), batched and non-blocking
```

- **Character engine** (`server/aiEngine.ts`): builds each reply from the character's static profile plus their live state, and returns structured JSON: the reply, trust/suspicion/heat deltas, emotion, belief updates, gossip, whether a request was refused, and whether the character leaves the building.
- **Mission engine** (`server/missionEngine.ts`): judges each conversation beat against a per-beat rubric, and alternates model and thinking level to absorb transient empty responses. The hands-on beats (password, phishing, USB) are decided in code.
- **Art pipeline** (`server/art/`): a Gemini "master art director" plans every picture from the game design. A Gemini reviewer approves or fixes each prompt, and F13 draws one SVG subject per request. Rooms are composed from placed pieces, and missing facial features are added automatically.

---

## Tech stack

| Layer | Technology |
|---|---|
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS 4, Motion (Framer Motion), Lucide icons, `vite-plugin-pwa` |
| **Backend** | Node.js 22+, Express, `ws` WebSockets, `tsx` (TypeScript at runtime) |
| **AI reasoning** | Google Gemini via `@google/genai`. Characters, overseer and mission judge use `gemini-4-hydrogen`; the art director uses `gemini-4-neon`. All are configurable by env var. |
| **Voice** | Gradium real-time ASR and TTS over WebSockets |
| **Observability** | ClickHouse (`@clickhouse/client`): event store plus a voice-turn latency table |
| **Art** | F13 Espresso (SVG generation), directed and reviewed by Gemini |
| **Audio** | Web Audio API synthesis for UI sounds, the breach siren and the recovery chord |
| **Hosting** | Render |

---

## Tech partners

### Google Gemini: the brains
- **Characters:** every one of the eight characters reasons with Gemini. Their replies follow their profile, knowledge scores, beliefs and trust in you.
- **Mission judge:** decides whether each Kill Chain beat succeeded, and how alarmed the target became.
- **Turn overseer:** a small agent that settles ambiguous pauses in the voice loop without ever blocking it.
- **Art direction:** plans the whole cartoon world, writes and reviews every drawing prompt, and generated the Aikido recovery dashboard image.

### Gradium: the voice
- **Streaming speech recognition** with semantic voice-activity detection for natural turn-taking.
- **Streaming text-to-speech** with a distinct catalog voice per character (Richard = Graham, Margaret = Tabitha, Victoria = Lauren, and so on).
- **The deepfake beat:** your own words are replayed in Victoria's voice before Richard answers, so you *hear* why voice cloning works.

### ClickHouse: the memory of every session
- Every server event is appended to `events`: voice WebSocket traffic, API calls, Gemini calls, F13 draws, server lifecycle.
- Each finished voice turn gets a typed row in `voice_turns`, with timings such as pause-to-commit, commit-to-reply-text and commit-to-first-audio.
- Writes are buffered and flushed in batches, so logging never slows gameplay. With no ClickHouse configured, it is a no-op.
- An MCP bridge (`scripts/mcp-clickhouse.mjs`) lets an AI assistant query the event store directly.

### Tavily: research for realism
- The offline art pipeline (`npm run art:aikido`) uses Tavily search to research what a real Aikido Security dashboard looks like. Those references ground the prompt writer and the image critic, so the finale scene looks like the real product.

### Aikido Security: the defense that ends the story
- The game never ends on the attack. In the finale, after the botnet floods the vault network, **Aikido** is shown spotting the abnormal traffic, fingerprinting and blocking 1,204 bot nodes, rate-limiting the network and restoring the failsafe, with no customer impact.
- This is the lesson of the whole mission: the right defensive tooling turns a breach into a recovered incident.

---

## Run it locally

### Prerequisites

| Requirement | Notes |
|---|---|
| **Node.js 22 or newer** | Check with `node -v` |
| **npm** (bundled with Node), or **Bun** | A `bun.lock` is included; npm works too |
| **A microphone** | Voice is the main input |
| **Chrome, Edge or Safari** | Microphone access needs `localhost` or HTTPS |
| **API keys** | Gemini (required), Gradium (required for voice), plus optional ClickHouse, F13 and Tavily keys |

### 1. Clone and install

```bash
git clone https://github.com/PRONGS-CHIRAG/WhatIf.git
cd WhatIf
npm install          # or: bun install
```

> The repo ships an `.npmrc` with `legacy-peer-deps=true`, so `npm install` resolves the React 19 peer ranges without extra flags.

### 2. Configure environment variables

Create a `.env` file in the project root:

```bash
# --- Required ---------------------------------------------------------
GEMINI_API_KEY=your_gemini_api_key        # characters, mission judge, overseer, art direction
GRADIUM_API_KEY=your_gradium_api_key      # real-time speech recognition + character voices

# --- Optional: ClickHouse event store ---------------------------------
# Leave unset to disable logging (the game works the same).
CLICKHOUSE_URL=https://<host>:8443        # or CLICKHOUSE_HOST / CLICKHOUSE_PORT / CLICKHOUSE_SECURE
CLICKHOUSE_USER=default
CLICKHOUSE_PASSWORD=your_password
CLICKHOUSE_DATABASE=vaultbreach

# --- Optional: art generation -----------------------------------------
# The cartoon world is already committed in public/world, so these are only
# needed to regenerate art or draw live comic panels.
F13_API_KEY=your_f13_key
WORLD_AUTOBUILD=0                         # set to 0 to skip background art builds at startup
TAVILY_API_KEY=your_tavily_key            # only for `npm run art:aikido`

# --- Optional: tuning ---------------------------------------------------
PORT=3000
# CHARACTER_MODEL=gemini-4-hydrogen
# OVERSEER_MODEL=gemini-4-hydrogen
# ART_DIRECTOR_MODEL=gemini-4-neon
```

### 3. Start the dev server

```bash
npm run dev
```

Open **http://localhost:3000**, allow microphone access, and choose:

- **Operation Kill Chain** (the "Live Voice Mission · NEW" card) for the guided 7-vector mission, or
- one of the **story starters** for the freeform heist.

> ⚠️ Use `npm run dev` while developing. `npm start` runs in production mode and serves the built `dist/` folder, so it will show a stale build until you run `npm run build` again.

### 4. Production build (optional)

```bash
npm run build        # bundle the client into dist/
npm start            # serve dist/ + API + voice WebSocket on $PORT
```

### 5. Verify your setup (optional)

```bash
npm run lint                  # TypeScript type check
npm test                      # turn-detector unit tests
npm run voice:check           # end-to-end voice loop against Gradium + Gemini
npm run mission:voice-check   # end-to-end Operation Kill Chain voice turns
npm run events:check          # create ClickHouse tables, write and read a probe event
```

### Troubleshooting

| Symptom | Fix |
|---|---|
| Characters answer in text instead of voice | `GRADIUM_API_KEY` is missing or invalid, or another session is using the account's concurrent voice sessions. Close other tabs and stop any check scripts. |
| "Concurrency limit exceeded" | A Gradium account allows a limited number of concurrent sessions (2 on the plan used here). Use one browser tab at a time. |
| Microphone does nothing | Open the app on `localhost` or HTTPS, and allow the mic in the browser's site settings. |
| My code changes don't appear | You started with `npm start`. Use `npm run dev`. |
| No siren in the finale | Unmute the app (**M**) and start the mission from **Begin mission**; that click unlocks browser audio. |

---

## Deploy

**Live:** [https://whatif-mawi.onrender.com/](https://whatif-mawi.onrender.com/)

The app runs as a single Render **Web Service**, with the Express API, the voice WebSocket and the static client on one port:

| Setting | Value |
|---|---|
| Runtime | Node 22+ |
| Build command | `npm install && npm run build` |
| Start command | `npm start` |
| Environment | `GEMINI_API_KEY`, `GRADIUM_API_KEY`, plus any optional keys from the `.env` above |

Render sets `PORT` automatically. WebSockets (`/api/voice/live`) work on Render web services without extra configuration.

---

## Project structure

```
WhatIf/
├── server.ts                  # Express app: API routes, voice WebSocket, Vite/static serving
├── server/
│   ├── aiEngine.ts            # freeform character engine (Gemini, structured JSON)
│   ├── missionEngine.ts       # Operation Kill Chain beat judge
│   ├── models.ts              # Gemini client + model selection
│   ├── gradium.ts             # Gradium ASR/TTS helpers
│   ├── voice/                 # live voice session, turn detector, overseer, Gradium streams
│   ├── art/                   # art director, prompt reviewer, F13 client, world + scene builder
│   ├── events/eventStore.ts   # ClickHouse event store
│   └── visuals.ts             # live comic panels
├── src/
│   ├── App.tsx                # freeform heist game
│   ├── components/            # MissionMode, CartoonStage, VoiceCube, BreachAlarm, AikidoRecovery…
│   ├── data/                  # characters, bank scenario (rooms, props, endings), mission beats
│   ├── hooks/                 # useLiveVoice, useWorldArt, PWA hooks
│   └── utils/                 # sound effects, breach siren synthesis
├── public/world/              # pre-built cartoon world (characters, rooms, props, scenes, Aikido shot)
├── scripts/                   # voice/mission checks, world + art builders, ClickHouse tools
├── docs/                      # design specs and the demo video script
└── motion/kill-chain-demo/    # rendered product demo video
```

---

## Scripts reference

| Command | What it does |
|---|---|
| `npm run dev` | Dev server with hot reload on http://localhost:3000 |
| `npm run build` | Build the client into `dist/` |
| `npm start` | Production server (serves `dist/`) |
| `npm run lint` | TypeScript type check |
| `npm test` | Turn-detector unit tests |
| `npm run voice:check` | End-to-end voice loop check |
| `npm run mission:voice-check` | End-to-end mission voice check |
| `npm run world:build` | Generate any missing world art (Gemini + F13) |
| `npm run world:scenes` | Plan furnished room scenes (runs once; the result is frozen in `public/world/scenes.json`) |
| `npm run world:faces` | Add missing facial features to character art |
| `npm run art:aikido` | Rebuild the Aikido recovery dashboard image (Tavily + Gemini) |
| `npm run events:schema` | Print the ClickHouse DDL |
| `npm run events:check` | Create the ClickHouse tables and run a write/read probe |

---

## Safety and scope

WhatIf is a **security-awareness** tool. Everything happens in a **fictional, sanctioned training range**:

- No real systems, people or organizations are targeted. Meridian Trust and its staff are invented.
- Attacks are abstracted to what you *say* or *choose*. There are no working payloads, exploit code or real-world instructions.
- Every vector ends with the **defense** that stops it, because the point is to make people harder to fool.
