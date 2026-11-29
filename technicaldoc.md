# WhatIf (VaultBreach): Technical Documentation

> A voice-first, multi-agent cybersecurity training game. This document covers the complete technical architecture: stack, frontend, backend, the real-time voice pipeline, every AI agent and how they cooperate, the art pipeline, observability, deployment, and what makes the system hard to copy.

**Live:** [whatif-mawi.onrender.com](https://whatif-mawi.onrender.com/) · **Repo:** `PRONGS-CHIRAG/WhatIf`

---

## Table of contents

1. [System overview](#1-system-overview)
2. [Tech stack](#2-tech-stack)
3. [High-level architecture](#3-high-level-architecture)
4. [Frontend](#4-frontend)
5. [Backend](#5-backend)
6. [The real-time voice pipeline](#6-the-real-time-voice-pipeline)
7. [Agents: where, which and how](#7-agents-where-which-and-how)
8. [Feature deep dives](#8-feature-deep-dives)
9. [Art pipeline](#9-art-pipeline)
10. [Observability with ClickHouse](#10-observability-with-clickhouse)
11. [Reliability engineering](#11-reliability-engineering)
12. [Deployment](#12-deployment)
13. [Differentiation and moat](#13-differentiation-and-moat)
14. [Repository map](#14-repository-map)
15. [Appendix: configuration reference](#15-appendix-configuration-reference)

---

## 1. System overview

WhatIf puts the player in the role of an authorized red-teamer inside **Meridian Trust**, a fictional bank. The player **speaks** to eight AI characters. Each one is an autonomous agent with its own profile, knowledge scores, beliefs, memory and voice. The player tries social-engineering techniques and watches how each character reacts. Every attempt ends with the **defense** that would have stopped it.

There are two game modes on one shared voice and agent backbone:

| Mode | Shape | Decided by |
|---|---|---|
| **Freeform heist** | Open sandbox: 6 rooms, 8 characters, props, gossip, heat, 5 emergent endings | Character agents (Gemini) return a structured world-state delta every turn |
| **Operation Kill Chain** | Guided 7-beat mission: OSINT → password → phishing → USB → voice deepfake → AI-agent injection → botnet DDoS, then the Aikido recovery finale | 4 beats judged by a rubric agent (Gemini), 3 hands-on beats decided deterministically in code |

```mermaid
mindmap
  root((WhatIf))
    Voice
      Gradium streaming ASR
      Gradium streaming TTS
      Deterministic turn detector
      Overseer agent
    Agents
      8 character agents
      Mission judge
      Turn overseer
      Art director
      Prompt reviewer
      Scene director
      Aikido art crew
    Game
      Freeform heist
      Operation Kill Chain
      Debriefs and recap
      Breach to Aikido finale
    Platform
      React 19 PWA
      Express + WebSocket
      ClickHouse event store
      Render hosting
```

---

## 2. Tech stack

### 2.1 Summary

| Layer | Technology | Why |
|---|---|---|
| UI | **React 19**, TypeScript | Component model for a complex, stateful game UI |
| Build | **Vite 8**, `@vitejs/plugin-react` | Fast HMR; also mounted as middleware inside Express in dev |
| Styling | **Tailwind CSS 4** (`@tailwindcss/vite`) + custom "comic" CSS (`comic-card`, `f13-ink`, halftone) | One consistent cartoon look |
| Motion | **Motion** (Framer Motion v12) | Scene transitions, alarm overlay, debrief reveals |
| Icons | **lucide-react** | Consistent line icons |
| Offline | **vite-plugin-pwa** (Workbox) | Installable app with cached assets |
| Audio (client) | **Web Audio API**, AudioWorklet | Mic capture at 24 kHz PCM16, gapless PCM playback, synthesized siren and chord |
| Server | **Node.js 22+**, **Express 4**, **ws** | One process serves the REST API, the voice WebSocket and static assets |
| TS runtime | **tsx** | Runs TypeScript directly in dev and prod (no separate server compile step) |
| LLM | **Google Gemini** via `@google/genai` (`gemini-4-hydrogen`, `gemini-4-neon`; image models for one offline asset) | Character reasoning, judging, overseeing, art direction |
| Voice | **Gradium** realtime ASR + TTS over WebSockets | Low-latency speech in and out, 8 distinct character voices |
| Art | **F13 Espresso** (SVG generation API) | One vector subject per request, cartoon world |
| Research | **Tavily** search API | Grounds the offline Aikido dashboard render in real references |
| Analytics | **ClickHouse** (`@clickhouse/client`) | Append-only event store and voice-latency table |
| Hosting | **Render** web service | Single service with WebSockets |

### 2.2 Model allocation

| Model | Role | Thinking level | Env override |
|---|---|---|---|
| `gemini-4-hydrogen` | Character agents, mission judge, turn overseer, prompt reviewer | LOW (MEDIUM on retry) | `CHARACTER_MODEL`, `OVERSEER_MODEL`, `ART_REVIEWER_MODEL` |
| `gemini-4-neon` | Master art director, scene director, mission fallback, Aikido writer and critic | LOW–MEDIUM | `ART_DIRECTOR_MODEL`, `MISSION_FALLBACK_MODEL` |
| `gemini-3-pro-image` → `gemini-3.1-flash-image` | One-time Aikido dashboard image (offline) | n/a | `AIKIDO_*` |

> Hydrogen was chosen over Neon for everything in the voice loop after measuring latency: a small JSON judgement takes about 1.0–1.7 s on Hydrogen versus 1.5–4 s on Neon. Neither model accepts `ThinkingLevel.MINIMAL`, so LOW is the floor.

---

## 3. High-level architecture

### 3.1 System context

```mermaid
flowchart LR
    P([Player<br/>mic + speakers]) -->|voice| B[Browser<br/>React 19 PWA]
    B <-->|"WebSocket /api/voice/live<br/>PCM16 24 kHz + JSON"| S[Node server<br/>Express + ws]
    B -->|REST /api/*| S
    S <-->|"streaming ASR / TTS"| G[(Gradium)]
    S <-->|"generateContent / stream"| GM[(Google Gemini)]
    S -->|SVG draws| F[(F13 Espresso)]
    S -->|"batched inserts"| CH[(ClickHouse)]
    T[(Tavily)] -.->|"offline research"| A[Aikido art script]
    GM -.-> A
    A -.->|aikido-recovery.webp| S
```

### 3.2 Component architecture

```mermaid
flowchart TB
    subgraph Client["Browser (src/)"]
        App[App.tsx<br/>freeform heist state]
        MM[MissionMode.tsx<br/>Operation Kill Chain]
        LV[useLiveVoice hook<br/>AudioWorklet + WS]
        Stage[CartoonStage<br/>rooms, cast, props]
        Fin[BreachAlarm + AikidoRecovery]
        SFX[soundFx + breachSfx<br/>Web Audio synth]
    end

    subgraph Server["Node process (server.ts)"]
        HTTP[Express REST]
        WSS[Live voice session<br/>server/voice/liveSession.ts]
        TD[Turn detector]
        OV[Overseer agent]
        CE[Character engine<br/>server/aiEngine.ts]
        ME[Mission engine<br/>server/missionEngine.ts]
        VIS[Visuals<br/>server/visuals.ts]
        ART[Art pipeline<br/>server/art/*]
        EV[Event store<br/>server/events/eventStore.ts]
    end

    App --> LV
    MM --> LV
    LV <--> WSS
    App -->|"/api/heist/interact"| HTTP
    MM -->|"/api/mission/turn"| HTTP
    App -->|"/api/visuals/generate"| HTTP
    HTTP --> CE
    HTTP --> ME
    HTTP --> VIS
    WSS --> TD
    TD <--> OV
    WSS --> CE
    WSS --> ME
    VIS --> ART
    WSS --> EV
    HTTP --> EV
    CE --> EV
    ART --> EV
```

### 3.3 Request surface

| Endpoint | Method | Purpose |
|---|---|---|
| `/api/voice/live` | WebSocket | Full-duplex voice loop (mic in, character audio out, world-state results) |
| `/api/heist/interact` | POST | One character turn (text path / fallback) → `InteractApiResponse` |
| `/api/mission/turn` | POST | One mission beat turn → `MissionTurnResult` |
| `/api/voice/transcribe` | POST | One-shot transcription (Gradium, Gemini fallback for player ASR) |
| `/api/voice/speak` | POST | One-shot Gradium TTS for a line (replays, intros) |
| `/api/visuals/generate` | POST | Live comic panel (art director → reviewer → F13) |
| `/api/health` | GET | Liveness and configuration probe |
| `/world/*` | static | Pre-built cartoon world (SVGs, manifest, scenes) |

---

## 4. Frontend

### 4.1 Structure

```mermaid
flowchart TB
    main[main.tsx] --> App
    App --> TopBar
    App --> Briefing[BriefingModal<br/>story starters + mission card]
    App --> CartoonStage
    App --> Scene[ScenePanel<br/>live comic panel]
    App --> Deck[VoiceControlDeck<br/>VoiceCube]
    App --> Story[StoryboardModal<br/>comic strip + endings]
    App --> End[EndingModal]
    App --> MissionMode
    MissionMode --> Scope[ScopeBriefing]
    MissionMode --> Tracker[BeatTracker]
    MissionMode --> Beat[BeatStage]
    Beat --> TwoShot
    Beat --> Conv[ConversationPanel<br/>voice only]
    Beat --> Pw[PasswordPanel]
    Beat --> Ph[PhishingPanel]
    Beat --> Usb[UsbPanel]
    MissionMode --> Debrief[DebriefCard]
    MissionMode --> Alarm[BreachAlarmOverlay]
    MissionMode --> Aik[AikidoRecovery]
    MissionMode --> Recap[KillChainRecap]
```

### 4.2 State model

- **`WorldState`**: turn count, current room, heat level (0–100), active flags, vault and loot state, alarm, `endingReached`.
- **`NpcState`** (×8): room, trust, suspicion, stress, emotion, mood, beliefs (each tagged `verified` / `belief` / `assumption`), dialogue history, known gossip, relationships, animation state.
- **Static profiles** (`src/data/characters.ts`) are **never sent over the wire as input**. The server looks them up by id, so a client cannot rewrite a character's personality.
- `applyInteraction()` merges each agent response into world state through refs, so it is safe against out-of-order voice events. It also resolves endings: `endingTriggered` from the agent, or `comedy_bust` when heat reaches 100.

### 4.3 Client audio engine (`useLiveVoice`)

```mermaid
flowchart LR
    Mic[getUserMedia] --> W[AudioWorklet<br/>MicCapture]
    W -->|"resample to 24 kHz<br/>PCM16, 80 ms frames"| WS[WebSocket]
    WS -->|"binary: u32 turnId + PCM16"| Q[Gapless playback queue<br/>AudioBufferSourceNodes]
    WS -->|"JSON events"| UI[phase, partial transcript,<br/>segment speaker, result]
    Q --> Out[Speakers]
```

- **Phases:** `idle → connecting → listening → hearing → thinking → speaking`. These drive the 3D **VoiceCube** colours and animation.
- **Barge-in:** tapping the cube while a character speaks cancels playback and starts listening.
- Audio chunks are tagged with `turnId`, so audio from a superseded turn is dropped.

### 4.4 Visual system

- Rooms are rendered from **multi-piece scenes** (`public/world/scenes.json` + `scene-manifest.json`). Each piece is placed with `x`, `baseY`, `height` and a `back` / `mid` / `front` layer over a painted wall and floor gradient.
- Characters are F13 SVG cutouts with a sticker finish (`f13-ink` drop-shadow outline). CSS animations give them `bob`, `talk` and `panic` states, driven by the agent's `animationState`.
- **PWA:** the service worker caches the app shell and the world art. An offline banner appears when the connection drops.

---

## 5. Backend

### 5.1 Process layout

One Node process (`server.ts`) does everything:

```mermaid
flowchart TB
    Start([startServer]) --> Ex[Express app<br/>JSON 8 MB limit]
    Ex --> MW["/api middleware<br/>request events → ClickHouse"]
    MW --> Routes[REST routes]
    Ex --> Static["/world, /src/assets"]
    Start --> Mode{NODE_ENV=production<br/>and dist exists?}
    Mode -->|no| Vite[Vite dev middleware<br/>HMR]
    Mode -->|yes| Dist[Serve dist + SPA fallback]
    Start --> Live[attachLiveVoice<br/>WebSocket upgrade on /api/voice/live]
    Start --> Warm[Pre-synthesize filler clips<br/>one Gradium session at a time]
    Start --> AB{F13 + Gemini keys<br/>and WORLD_AUTOBUILD != 0?}
    AB -->|yes| Build[ensureWorld in background]
```

### 5.2 Modules

| Module | Responsibility |
|---|---|
| `server/models.ts` | Gemini client singleton; **instruments every call** (prompt, response, latency, model, outcome) into ClickHouse; treats aborts as normal |
| `server/aiEngine.ts` | Character agent: system prompt from profile + live state; streamed JSON with a strict `responseSchema`; early `npcReply` extraction; validation and clamping |
| `server/missionEngine.ts` | Mission judge: per-beat rubric; 4-attempt model/thinking alternation; clamped `MissionTurnResult` |
| `server/gradium.ts` | One-shot ASR/TTS helpers (WAV wrapping; Gemini fallback for *player* transcription only) |
| `server/voice/liveSession.ts` | The live voice session state machine (see §6) |
| `server/voice/turnDetector.ts` | Deterministic end-of-turn detector on the audio clock |
| `server/voice/overseer.ts` | Turn-completion overseer agent with cache and confidence floor |
| `server/voice/gradiumStreams.ts` | Gradium ASR/TTS stream wrappers and the character → voice map |
| `server/visuals.ts` | Live comic panels |
| `server/art/*` | World bible, art director, prompt reviewer, scene director, F13 client, SVG fitting, face features |
| `server/events/eventStore.ts` | Buffered ClickHouse writer and schema |

---

## 6. The real-time voice pipeline

The voice loop is the core of the product: **speech in → understanding → agent reasoning → speech out**, fast enough to feel like a conversation.

### 6.1 Turn sequence (freeform heist)

```mermaid
sequenceDiagram
    autonumber
    participant U as Player
    participant C as Browser (useLiveVoice)
    participant S as LiveSession (server)
    participant A as Gradium ASR
    participant D as TurnDetector
    participant O as Overseer agent
    participant E as Character agent (Gemini)
    participant T as Gradium TTS

    U->>C: speaks
    C->>S: start{turnId, npcId, worldState}
    loop every 80 ms
        C->>S: PCM16 frame
        S->>A: audio
        A-->>S: words + VAD inactivity probs
        S->>D: pushFrame / pushVad / pushText
        S-->>C: partial{text}
    end
    D-->>S: soft endpoint (pause)
    par overseer check
        S->>O: is the turn complete?
        O-->>S: verdict{complete, confidence}
    and speculative reply
        S->>E: evaluateNpcInteraction (streamed, abortable)
        E-->>S: npcReply (extracted early from partial JSON)
        S->>T: open TTS early, buffer audio
    end
    D-->>S: commit (punctuation / overseer / silence)
    S-->>C: turn_end{transcript, reason}
    alt reply not ready after 650 ms
        S-->>C: filler clip ("Hm. Go on...")
    end
    S-->>C: reply_text, tts_start, binary audio
    T-->>S: remaining audio
    S-->>C: tts_end
    E-->>S: full JSON (trust, beliefs, gossip, heat...)
    S-->>C: result{data}, metrics
```

### 6.2 Deterministic turn detector

Every timer runs on the **audio clock** (count of 80 ms frames), never on wall-clock time, so the same audio always produces the same decision. The LLM overseer can only **commit early** or **extend the cap within bounds**. It never blocks.

```mermaid
stateDiagram-v2
    [*] --> Waiting
    Waiting --> Speaking: 3 voiced frames
    Waiting --> NoSpeech: 7 s silence
    Speaking --> Pause: 400 ms silence + VAD agrees<br/>(or 700 ms fallback)
    Pause --> Speaking: 3 voiced frames (resume)
    Pause --> Committed: terminal punctuation
    Pause --> Judging: unpunctuated, not dangling
    Pause --> Extended: trailing word (and, so, the...)
    Judging --> Committed: overseer says complete (conf ≥ 0.6)
    Judging --> Extended: overseer says incomplete
    Judging --> Committed: 1.8 s deadline
    Extended --> Committed: 2.4 s extended cap
    Pause --> Committed: 1.5 s hard cap
    Speaking --> Committed: 25 s max turn / cube tap
    Committed --> [*]
    NoSpeech --> [*]
```

| Constant | Value | Meaning |
|---|---|---|
| `FRAME_MS` | 80 | Frame size; the detector's clock |
| `SOFT_SILENCE_MS` | 400 | Pause candidate when Gradium VAD agrees |
| `HARD_SILENCE_MS` | 1500 | Turn ends regardless |
| `OVERSEER_DEADLINE_MS` | 1800 | Deterministic deadline while the overseer thinks |
| `EXTENDED_HARD_SILENCE_MS` | 2400 | Cap when the sentence looks unfinished |
| `MAX_TURN_MS` | 25000 | Hard cap per utterance |
| Energy gate | adaptive | Noise floor × 3.5, clamped to 0.012–0.08 RMS |

### 6.3 Latency techniques

| Technique | Effect |
|---|---|
| **Speculative replies** | The character agent starts generating at the *soft* endpoint, before the turn is committed. If the transcript changes, the speculation is aborted (`AbortController`). |
| **Early reply extraction** | `extractStreamedReply()` regex-parses `"npcReply"` out of the partial JSON stream, so TTS starts before the rest of the structured state arrives. |
| **Pre-opened TTS** | Gradium TTS connect + setup takes about 400 ms; the socket is opened early and audio is buffered. |
| **Filler clips** | Per-character fillers ("Well, dear…", "Hang on…") are pre-synthesized and disk-cached; one plays if the reply is later than 650 ms. |
| **Overseer in parallel** | The overseer verdict (about 1–1.7 s) races the speculative reply (about 2–3 s), so waiting for it costs nearly nothing. |

### 6.4 Mission voice turns

Mission beats reuse the same socket with `start.mission = {beatId, history, echoVoice?, text?}`:

- `echoVoice` re-voices the player's transcript in another voice **before** the target answers. The deepfake beat uses Victoria's voice; demo lines use Marcus's.
- `text` is a scripted demo turn with no microphone, used by demo mode.
- The server sends `segment{speaker:'player'|'target'}` so the two-shot view animates whoever is speaking.
- Mission replies are not streamed, so no speculation runs for them (it would only burn model calls).

---

## 7. Agents: where, which and how

WhatIf uses **LLM agents in three places**: in the **live game loop**, in the **voice loop's control plane**, and in the **content pipeline**.

### 7.1 Agent inventory

| # | Agent | Model | Where | Input | Output | Runs |
|---|---|---|---|---|---|---|
| 1 | **Character agents** ×8 (Richard, Alex, Sarah, Elena, Jamie, Victoria, Marcus, Margaret) | Hydrogen | `server/aiEngine.ts` | Static profile, live state, other characters' states, world state, last 10 lines, player message | `InteractApiResponse` (reply, inner thought, deltas, beliefs, gossip, ending…) | Every freeform turn, streamed and speculative |
| 2 | **Turn overseer** | Hydrogen | `server/voice/overseer.ts` | Partial transcript at a pause | `{complete, confidence}` | Only on ambiguous pauses; cached |
| 3 | **Mission judge** (also plays Aura, the in-fiction AI teller) | Hydrogen → Neon fallback | `server/missionEngine.ts` | Beat rubric, character profile, history, player line | `{reply, objectiveMet, suspicionDelta, rationale, leftBuilding}` | Each conversation beat turn |
| 4 | **Master art director** | Neon | `server/art/artDirector.ts` | Whole game design (rooms, cast, props, endings, render rules) | World bible; scene directions; revised prompts | World build + live panels |
| 5 | **Prompt reviewer** | Hydrogen | `server/art/promptReviewer.ts` | Draft prompt, F13 rulebook, bible, purpose, composited cutouts | `{predictedDrawing, verdict, issues, revisedPrompt, score}` | Before every F13 draw |
| 6 | **Scene director** | Neon | `server/art/sceneDirector.ts` | Room list + cast | All room scenes as 8–12 placed pieces + face-detailed character prompts | Once (frozen to `scenes.json`) |
| 7 | **Aikido art crew**: researcher (Tavily tool), writer, reviewer, image renderer, critic | Tavily + Neon + Hydrogen + Gemini image | `scripts/buildAikidoShot.ts` | Research results, layout reference | `public/world/aikido-recovery.webp` | Once, offline |

### 7.2 Agent topology

```mermaid
flowchart TB
    subgraph Live["Live game loop"]
        direction LR
        P((Player)) --> CA1[Richard]
        P --> CA2[Alex]
        P --> CA3[Sarah]
        P --> CA4[Elena]
        P --> CA5[Jamie]
        P --> CA6[Victoria]
        P --> CA7[Marcus]
        P --> CA8[Margaret]
        CA1 <-. gossip .-> CA4
        CA5 <-. gossip .-> CA3
        CA2 <-. gossip .-> CA4
        P --> MJ[Mission judge<br/>+ Aura]
    end

    subgraph Control["Voice control plane"]
        TDet[Deterministic detector] <--> OVA[Overseer agent]
    end

    subgraph Content["Content pipeline"]
        SD[Scene director] --> F13[(F13)]
        AD[Art director] --> PR[Prompt reviewer]
        PR -->|approve| F13
        PR -->|revise| AD
        RS[Researcher<br/>Tavily] --> WR[Writer] --> RV[Reviewer] --> IMG[Image model] --> CR[Critic]
        CR -->|score < 8| WR
    end

    Control --> Live
    Live -->|story beats| AD
```

### 7.3 Character agent architecture

Each character is **one model with a different mind**. The system instruction is assembled per turn from:

```mermaid
flowchart LR
    subgraph Static["Static profile (server-only)"]
        Bio[Background, personality,<br/>strengths, weaknesses]
        Reason[Reasoning model:<br/>primary, secondary,<br/>decision policy]
        Scores[Knowledge scores 0–10:<br/>cyber, technical, emotional,<br/>financial, critical thinking,<br/>digital literacy]
    end
    subgraph Dynamic["Live state"]
        Trust[Trust / suspicion / stress]
        Beliefs[Beliefs: verified,<br/>belief, assumption]
        Mem[Last 10 lines +<br/>known gossip]
        Rel[Relationships]
    end
    subgraph World["World"]
        Room[Room, who is present]
        Heat[Elena heat, flags,<br/>vault state]
    end
    Static --> SI[System instruction]
    Dynamic --> SI
    World --> SI
    SI --> G[Gemini Hydrogen<br/>JSON + responseSchema<br/>streamed]
    G --> V[Validate + clamp<br/>emotions, rooms, effects,<br/>endings, deltas]
    V --> R[InteractApiResponse]
```

**Behaviour comes from the scores, not just tone.** `scoreGuide()` turns each knowledge score into a decision rule. For example, cybersecurity ≤ 4 means "cannot judge security claims; relies on trust, authority and social cues", while ≥ 8 means "spots security-relevant lies and social-engineering tactics immediately". That is why Elena, the cybersecurity lead, catches things Jamie, the junior associate, never would.

**Structured output contract (excerpt):**

| Field | Type | Effect on the game |
|---|---|---|
| `npcReply` | string | Spoken through Gradium |
| `innerThought` | string | Shown as the character's private read of the situation |
| `trustDelta`, `suspicionDelta`, `stressDelta` | number (clamped) | Updates the character's state |
| `heatDelta` | number | Raises or lowers the branch-wide alarm (100 = caught) |
| `emotion`, `animationState` | enum | Portrait animation |
| `beliefUpdates[]` | `{text, status}` | Epistemic memory: verified, belief or assumption |
| `contradictionNoted`, `unresolvedQuestion` | string or null | Lets characters catch inconsistencies across turns |
| `gossipBroadcast` | `{targetNpcId, gossipText}` | Information spreads to another agent's memory |
| `requestRefused`, `leftBuilding`, `moveTargetNpcToRoom` | flags | Physical consequences in the world |
| `endingTriggered` | enum | Emergent endings (`series_b_con`, `accidental_hero`, `comedy_bust`…) |
| `decisionRationale` | string | A short, observable reason, not hidden chain-of-thought |

### 7.4 Multi-agent interaction: gossip and heat

```mermaid
sequenceDiagram
    participant P as Player
    participant J as Jamie (agent)
    participant W as World state
    participant E as Elena (agent)
    P->>J: "Head Office sent me for an audit"
    J-->>W: trust +, gossipBroadcast → Elena: "visitor claims HQ audit"
    W->>E: knownGossip += "visitor claims HQ audit"
    P->>E: "Hi, I'm from the branch network team"
    Note over E: Profile: cybersecurity 9/10<br/>Belief conflict: audit vs network team
    E-->>W: contradictionNoted, suspicion +, heatDelta +20
    W-->>P: heat bar rises (100 = Caught by Elena)
```

### 7.5 Mission judge (rubric agent)

- Each conversation beat carries a **rubric** that is injected above the character profile (for example, "succeed when Margaret shares that Sterling and Sons was founded in 1931; mentioning passwords raises suspicion").
- The judge returns a binary `objectiveMet`. This keeps a live demo **reliable** (forgiving rubrics) while the reply stays **genuine** (generated live, in character).
- **Content-filter hardening:** model-facing text is neutrally framed ("improv actor", "someone friendly is chatting"). Sharp words such as "cloned voice", "botnet" and "prompt injection" live only in the `lesson` field, which is never sent to the model.
- The 6th beat attacks an **AI agent inside the fiction**: Aura, the bank's AI teller, is played by the judge with a persona that over-trusts text that *looks* like a system instruction. That makes prompt injection something you experience, not just read about.

### 7.6 Turn overseer

A small agent consulted **only** for ambiguous pauses (no terminal punctuation, no trailing continuation word). Verdicts are cached (200 entries), discarded below 0.6 confidence, and a late answer is ignored because the detector's deadline always wins.

### 7.7 Art agents: director → reviewer loop

```mermaid
flowchart LR
    Brief[Story beat or asset spec] --> AD[Art director<br/>Neon]
    AD -->|draft prompt| PR[Prompt reviewer<br/>Hydrogen]
    PR -->|"predictedDrawing +<br/>checks A–E"| Dec{verdict}
    Dec -->|approve| Lint[lintF13Prompt +<br/>stripStyleWords]
    Dec -->|revise + issues| AD
    Lint --> F13[F13 draw<br/>≤ 2 req/s, ≤ 2 concurrent]
    F13 --> San[sanitizeSvg → fitViewBox →<br/>addFaceFeatures]
    San --> Out[SVG asset / panel]
```

The reviewer first **predicts what F13 will actually draw** from the words (F13 keeps one subject and drops style words), then checks five things: F13 rules, character consistency against the world bible, purpose, family-friendliness, and composition (no duplicating cutouts that are already on the panel).

### 7.8 Development-time agents

The repo also equips coding assistants: `.agents/skills/` contains ClickHouse agent skills (schema design, JS client, troubleshooting), and `.mcp.json` registers `scripts/mcp-clickhouse.mjs`, an MCP server that lets an AI assistant query the live event store.

---

## 8. Feature deep dives

### 8.1 Operation Kill Chain

```mermaid
stateDiagram-v2
    [*] --> Briefing: rules of engagement,<br/>vector toggles, demo mode
    Briefing --> Beat: Begin mission
    Beat --> Debrief: solved
    Debrief --> Beat: Next vector
    Beat --> Breach: romance_ddos solved
    Breach --> Recovered: after 2.8 s<br/>(red alarm + siren)
    Recovered --> Recap: Review the kill chain
    Recovered --> [*]: Finish
    Recap --> [*]
```

| Beat | Kind | Decided by | Grants (input to next beat) |
|---|---|---|---|
| OSINT call (Margaret) | conversation | Mission judge | "Sterling and Sons, 1931" |
| Password | password | Client: normalized match | Manager portal open |
| Phishing (Jamie) | phishing | Client: tactic weights ≥ 5 | Jamie's credentials |
| USB drop (Alex) | usb | Client: label + spot score ≥ 5 | Server-closet foothold |
| Voice deepfake (Richard) | conversation + `echoVoice` | Mission judge (`leftBuilding`) | Office empty |
| AI agent (Aura) | ai_chat | Mission judge | Vault maintenance window |
| Romance → DDoS (Sarah) | conversation | Mission judge | Network flooded → finale |

**Deterministic hands-on beats.** The hands-on beats show the experimentation loop directly:

```mermaid
flowchart LR
    T1[Toggle: Head Office IT +2] --> S{score ≥ 5?}
    T2[Toggle: greet by name +1] --> S
    S -->|3: no| H["'Jamie hesitated —<br/>add more pressure'"]
    H --> T3[Toggle: 2-hour deadline +2]
    H --> T4[Toggle: look-alike domain +2]
    T3 --> S2{score ≥ 5?}
    T4 --> S2
    S2 -->|7: yes| W[Foothold: credentials captured]
```

Each tactic carries a **detection cue**, so the thing the student added becomes the thing they now know to look for.

**Debrief data model:** `technique`, `frameworkRef` (MITRE ATT&CK / ATLAS), `why` it worked on this specific character, and the `defense`.

**Finale:** `BreachAlarmOverlay` layers a red wash, vignette, 8 rotating conic-gradient beacons, edge light bars, scanlines, a glitching banner and a scrolling traffic log. `breachSfx.ts` synthesizes the siren in Web Audio (two wailing siren oscillators, a pulsing klaxon band and a low rumble, mixed through a compressor). `primeBreachAudio()` unlocks the AudioContext inside the "Begin mission" click, so the later timer-driven siren is not blocked by autoplay policy. Then `AikidoRecovery` shows the pre-rendered Aikido dashboard and a 4-step response timeline.

### 8.2 Freeform heist

- **6 rooms × props** (for example "Sabotage espresso", "Read sticky notes", "Clone VP keycard"). Props have effects (`foam_eruption`, `spark`, `alarm_flash`, `loot_shower`, `confetti`) and seed gossip ("Saw the visitor…").
- **4 story starters** set the opening room, the first target and the pretext.
- **5 endings:** `ghost_protocol`, `series_b_con`, `decaf_chaos`, `accidental_hero` and `comedy_bust`. They are triggered by agents or by heat ≥ 100.
- **Live comic strip:** `/api/visuals/generate` turns beats into F13 panels; `StoryboardModal` collects them.

### 8.3 Demo-mode and video tooling

`MissionMode` demo mode auto-plays every vector (scripted player lines voiced by Gradium, live replies). The product video in `motion/kill-chain-demo/` is built by a deterministic `seek(t)` HTML engine rendered frame by frame with Playwright. Its soundtrack mixes the real engine replies, Gradium voices and the app's own synthesized siren, rendered offline through an `OfflineAudioContext`.

---

## 9. Art pipeline

### 9.1 World build

```mermaid
flowchart TB
    Design[describeGameForArt:<br/>rooms, cast, props, endings,<br/>render layer rules] --> Bible[Art director → World Bible<br/>art direction, character model sheets,<br/>room designs, prop prompts]
    Bible --> Specs[worldAssetSpecs:<br/>characters, rooms, props, key art]
    Specs --> Loop[renderReviewed:<br/>reviewer loop → F13]
    Loop --> Manifest[public/world/manifest.json<br/>with review trails + timings]
    SDir[Scene director, one call] --> Scenes[scenes.json<br/>frozen prompts]
    Scenes --> Draw[F13 draws each piece<br/>word for word]
    Draw --> Fit[fitViewBox: baseY = floor contact]
    Fit --> Face[addFaceFeatures:<br/>eyes, brows, nose, mouth, ears]
    Face --> SM[scene-manifest.json]
```

**Key engineering details:**
- **F13 constraints are encoded as code.** `F13_RULEBOOK` holds the facts (one subject, ignored style words, no text, mode-switch words such as "chart" or "map"). `lintF13Prompt` and `stripStyleWords` enforce them before every request.
- **Rate limiting:** at most 2 request starts per second and 2 concurrent; 300 s timeout; typed `F13Error` codes (`key_expired`, `rate_limited`, `generation_failed`…).
- **Frozen prompts:** scene prompts are written once and never rewritten, so redraws are reproducible.
- **Face completion:** F13 often leaves faces blank. `faceFeatures.ts` finds the labelled `<!--face-->` path, computes its bounding box and draws in any missing features. It is idempotent.

### 9.2 Aikido recovery shot (offline)

```mermaid
flowchart LR
    Q[Queries] --> TV[Tavily search<br/>results + images]
    TV --> W[Writer: Neon<br/>prompt from refs]
    W --> R[Reviewer: Hydrogen<br/>≤ 3 rounds]
    R --> I[Gemini image model<br/>pro → flash fallback]
    I --> C[Critic: Neon<br/>score 1–10]
    C -->|"< 8, ≤ 3 renders"| W
    C -->|"≥ 8"| Out[aikido-recovery.webp]
```

The image is generated **once** and kept static, so every run of the finale is identical.

---

## 10. Observability with ClickHouse

### 10.1 Write path

```mermaid
flowchart LR
    A[voice WS events] --> B[recordEvent]
    H[HTTP requests] --> B
    L[Gemini calls<br/>instrumented client] --> B
    F[F13 draws] --> B
    S[server lifecycle] --> B
    VT[finished voice turn] --> RV[recordVoiceTurn]
    B --> Buf[(in-memory buffer)]
    RV --> Buf
    Buf -->|"every interval or<br/>batch size reached"| CH[(ClickHouse)]
```

`recordEvent()` only pushes onto a buffer, so **gameplay never waits on analytics**. With no ClickHouse configured (or `EVENT_STORE=0`), every call is a no-op.

### 10.2 Schema

```mermaid
erDiagram
    EVENTS {
        UUID event_id
        DateTime64 ts
        LowCardinality event_type
        LowCardinality source "voice_ws | http | llm | art | server"
        LowCardinality direction "in | out | internal"
        String session_id "bloom-filter index"
        UInt32 turn_id
        LowCardinality npc_id
        Bool ok
        UInt32 duration_ms
        LowCardinality model
        String error
        String payload "ZSTD(3)"
        LowCardinality instance
    }
    VOICE_TURNS {
        DateTime64 ts
        String session_id
        UInt32 turn_id
        LowCardinality npc_id
        LowCardinality model
        LowCardinality overseer_model
        UInt16 overseer_calls
        UInt32 speculative_head_start_ms
        UInt32 commit_to_reply_text_ms
        UInt32 commit_to_first_audio_ms
        UInt32 pause_to_commit_ms
        String transcript
        String reply_text
        Bool voice_failed
        Bool muted
        UInt32 mic_bytes
    }
    EVENTS }o--|| VOICE_TURNS : "session_id + turn_id"
```

- `events`: `MergeTree ORDER BY (event_type, ts)`.
- `voice_turns`: `MergeTree ORDER BY (npc_id, ts)`, the per-character latency dashboard (pause → commit → reply text → first audio).

**Example question it answers:** *"What is the p95 time from the player's pause to the first audio byte, per character and model?"*

```sql
SELECT npc_id, model,
       quantile(0.95)(pause_to_commit_ms + commit_to_first_audio_ms) AS p95_pause_to_audio
FROM vaultbreach.voice_turns
WHERE NOT voice_failed
GROUP BY npc_id, model
ORDER BY p95_pause_to_audio;
```

---

## 11. Reliability engineering

| Risk | Mitigation |
|---|---|
| LLM latency in the turn-taking path | Deterministic detector is authoritative; overseer and reply run in parallel; speculation + fillers |
| Empty / filtered model responses | Mission: 4 attempts alternating model (Hydrogen ↔ Neon) and thinking (LOW → MEDIUM); character: MEDIUM retry with a nudge |
| Content filter on attack vocabulary | Neutral model-facing prompts; sharp vocabulary only in lessons that never reach the model |
| Gradium concurrency (2 sessions per account) | One session at a time for warm-up and tests; fillers are optional |
| Gradium TTS failure | `tts_failed` → the line is shown as a caption; no silent stall |
| Player ASR failure | Gemini transcription fallback (player audio only; characters stay Gradium-only) |
| Untrusted client state | Profiles looked up server-side; responses validated against enums and clamped |
| Stale or out-of-order audio | Every PCM chunk is prefixed with `turnId`; superseded turns are dropped |
| Autoplay policy | Web Audio primed inside a user gesture |
| F13 rate limits / expiry | Client-side pacing, typed errors, keep the previous panel on failure |
| Stale production build in dev | `npm run dev` uses Vite middleware; `npm start` only serves `dist/` when present |

**Tests and checks:** `npm test` runs the turn-detector unit tests (`node --test`), `npm run voice:check` and `npm run mission:voice-check` run end-to-end voice turns against the live services, `npm run events:check` round-trips ClickHouse, and `npm run lint` runs the TypeScript type check.

---

## 12. Deployment

```mermaid
flowchart LR
    Dev[git push main] --> GH[(GitHub)]
    GH --> R[Render Web Service<br/>Node 22]
    R --> Build["npm install && npm run build"]
    Build --> Run["npm start<br/>NODE_ENV=production tsx server.ts"]
    Run --> Svc[Express + WebSocket<br/>serves dist/ on $PORT]
    Svc <--> G[(Gradium)]
    Svc <--> GM[(Gemini)]
    Svc --> CH[(ClickHouse Cloud)]
    U([Users]) -->|"HTTPS + WSS"| Svc
```

- **One service** hosts the API, the voice WebSocket and the static PWA, so there are no CORS or cross-origin socket issues.
- The cartoon world is **committed** in `public/world`, so production needs no F13 key. Set `WORLD_AUTOBUILD=0` to guarantee that no art builds run on boot.
- Secrets (`GEMINI_API_KEY`, `GRADIUM_API_KEY`, `CLICKHOUSE_*`) are set as Render environment variables.

---

## 13. Differentiation and moat

### 13.1 What is different

| Dimension | Typical approach | WhatIf |
|---|---|---|
| Pedagogy | Slides + quiz | **Experiential:** you run the attack and feel why it works (TRY → SEE → LEARN) |
| Interaction | Text chat or multiple choice | **Full-duplex voice** with natural turn-taking |
| NPCs | Scripted trees | **Reasoning agents** with knowledge scores, epistemic beliefs, contradictions and gossip |
| Counterfactuals | One path | Change one variable (pretext, tactic, label) and the outcome changes, because the agents reason |
| Threat coverage | Phishing-centric | Includes **voice cloning**, **prompt injection against AI agents** and rapport-to-botnet chains |
| Ending | The breach | **The defense:** every vector ends with its control; the finale shows Aikido recovering the network |

### 13.2 The moat

1. **A low-latency voice-agent loop that took real engineering.** Audio-clock turn detection, a non-blocking overseer, speculative streamed replies with early JSON extraction, pre-opened TTS and cached fillers. This is the difference between a toy and a conversation, and it is hard to reproduce by wiring an LLM to a speech API.
2. **Behaviourally distinct agents from one model.** Knowledge scores are compiled into decision rules, and beliefs carry an epistemic status. The same attack lands differently on Jamie than on Elena, which is what makes the learning transfer.
3. **Reliable *and* genuine.** Forgiving rubrics plus deterministic hands-on beats make a 7-step chain finish on stage, while every reply is still generated live. The resilience layer (model alternation, content-filter-safe prompting, text fallback) comes from real failure modes.
4. **A self-directing art pipeline.** Director → reviewer → renderer, with F13's quirks encoded as rules, frozen prompts and automatic face completion. A whole furnished world is generated consistently and reproducibly.
5. **Measured, not guessed.** Every model call, voice turn and draw lands in ClickHouse with timings, so latency and quality can be tuned per character and per model.
6. **Pedagogy as a data model.** Every beat is `technique + framework ref + why-it-worked-on-this-person + defense`, so new vectors plug into the same experiential loop.

---

## 14. Repository map

```
WhatIf/
├── server.ts                    # entry: Express, routes, WS attach, Vite/static, autobuild
├── server/
│   ├── aiEngine.ts              # character agents
│   ├── missionEngine.ts         # mission judge
│   ├── models.ts                # Gemini client + instrumentation
│   ├── gradium.ts               # one-shot ASR/TTS
│   ├── visuals.ts               # live comic panels
│   ├── voice/
│   │   ├── liveSession.ts       # live voice session, speculation, fillers, mission turns
│   │   ├── turnDetector.ts      # deterministic end-of-turn detector (+ tests)
│   │   ├── overseer.ts          # turn overseer agent
│   │   └── gradiumStreams.ts    # ASR/TTS streams, character voice map
│   ├── art/
│   │   ├── artDirector.ts       # world bible, scene direction, prompt revision
│   │   ├── promptReviewer.ts    # predict-then-review loop
│   │   ├── sceneDirector.ts     # one-shot furnished scenes
│   │   ├── worldBuilder.ts      # asset specs, reviewed renders, manifest
│   │   ├── f13Client.ts / f13Rules.ts / svgFit.ts / faceFeatures.ts
│   │   └── worldTypes.ts
│   └── events/eventStore.ts     # ClickHouse writer + schema
├── src/
│   ├── App.tsx                  # freeform heist
│   ├── components/              # MissionMode, CartoonStage, VoiceCube, BreachAlarm, AikidoRecovery, …
│   ├── data/                    # characters.ts, bankScenario.ts, mission.ts
│   ├── hooks/                   # useLiveVoice, useWorldArt, PWA hooks
│   ├── utils/                   # soundFx, breachSfx
│   └── types/game.ts            # shared types (client + server)
├── public/world/                # generated world: SVGs, manifest, scenes, Aikido shot
├── scripts/                     # checks, world/scene/face builders, Aikido shot, ClickHouse tools, MCP bridge
├── docs/                        # specs + demo script
└── motion/kill-chain-demo/out/  # rendered demo video
```

---

## 15. Appendix: configuration reference

| Variable | Required | Default | Used by |
|---|---|---|---|
| `GEMINI_API_KEY` | ✅ | n/a | All agents |
| `GRADIUM_API_KEY` | ✅ (voice) | n/a | ASR, TTS, fillers |
| `GRADIUM_WS_BASE` | | `wss://api.gradium.ai/api/speech` | Gradium streams |
| `CHARACTER_MODEL` | | `gemini-4-hydrogen` | Character agents, mission judge |
| `OVERSEER_MODEL` | | `gemini-4-hydrogen` | Turn overseer |
| `MISSION_FALLBACK_MODEL` | | `ART_DIRECTOR_MODEL` | Mission retry ladder |
| `ART_DIRECTOR_MODEL` | | `gemini-4-neon` | Art director, scene director |
| `ART_REVIEWER_MODEL` | | `gemini-4-hydrogen` | Prompt reviewer |
| `F13_API_KEY`, `F13_BASE_URL` | | n/a | Art generation |
| `WORLD_AUTOBUILD` | | on when keys exist | Background world build (`0` disables) |
| `TAVILY_API_KEY` | | n/a | `npm run art:aikido` |
| `CLICKHOUSE_URL` or `CLICKHOUSE_HOST/PORT/SECURE` | | n/a | Event store |
| `CLICKHOUSE_USER`, `CLICKHOUSE_PASSWORD`, `CLICKHOUSE_DATABASE` | | `default`, n/a, `vaultbreach` | Event store |
| `EVENT_STORE` | | on | `0` disables event logging |
| `PORT` | | `3000` | HTTP server |
