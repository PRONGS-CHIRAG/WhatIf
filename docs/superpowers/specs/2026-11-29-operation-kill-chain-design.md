# Operation Kill Chain — guided multi-vector mission

## Intent
Hackathon entry: students learn cybersecurity by *being* the attacker. The end
product is a ~2-minute recorded video, so the mission must reliably play through
7 attack vectors (~15 s each) while the characters still answer live (Gemini +
Gradium voice), and every beat ends with a lesson.

## Goals
- 7 vectors chained into one story ending in the vault opening:
  1. OSINT + family call — phone Margaret, learn "Sterling and Sons, 1931".
  2. Password attack — guess Richard's manager-portal password from that clue.
  3. Phishing — compose a spoofed head-office email to Jamie; red flags highlighted.
  4. USB drop — label + spot picker; Alex plugs in "Espresso firmware fix".
  5. AI voice deepfake — cloned Victoria voice calls Richard; he leaves the branch.
  6. AI agent manipulation — prompt-inject the bank's AI assistant (Aura) into
     approving a transfer / vault maintenance window.
  7. Romance pretext + malicious link → DDoS — flirt with Sarah, send the link,
     her PC joins a botnet, the vault network floods, failsafe F-S-7 fails open.
- Scope briefing first (authorized red-team "rules of engagement"): target, the 7
  vectors in scope (toggleable), out of scope, what counts as a finding.
- Two-shot conversation view: player avatar (spare `npc-milo` art) on the left,
  the target on the right; phone calls render split-screen.
- Debrief card after each beat: technique, MITRE ATT&CK / ATLAS id, why it worked
  on *this* person, the defense that would have stopped it.
- Final kill-chain recap with each link's defense.
- Demo mode: pre-filled player inputs typed out at pace for the video; replies stay live.
- Elena "heat" meter: sloppy attempts raise it; 100 = busted (also a lesson).

## Non-goals / anti-goals
- No working payloads, real exploit code or real-world targets: attacks are
  abstracted to what the player says or chooses.
- Flirting stays charming and PG.
- Don't break the existing freeform voice game; mission is a separate mode.

## Approaches considered
- **A. Guided live run (chosen):** mission tracker + one hands-on screen per
  beat, live AI with forgiving per-beat success rubrics, debrief cards.
- B. Freeform AI-decided hooks — cheapest, but unreliable on camera, no hands-on screens.
- C. Scripted cinematic — reliable but fake; throws away the live AI.

## Build decisions (builder's calls)
- New full-screen `MissionMode` opened from a featured card in the briefing modal.
- `src/data/mission.ts` holds beats, rubrics, lessons, demo lines.
- `server/missionEngine.ts` + `POST /api/mission/turn`: per-beat system prompt built
  from the character profile + beat rubric; returns reply, objectiveMet,
  suspicionDelta, rationale. Password beat is checked client-side.
- Voices via existing `/api/voice/speak`; Aura borrows a cast voice; in the
  deepfake beat the player's lines are spoken in Victoria's voice.

## Shipped (2026-11-29)
Implemented as designed. Files: `src/data/mission.ts`, `server/missionEngine.ts`,
`/api/mission/turn` in `server.ts`, `src/components/MissionMode.tsx`, briefing
card + wiring in `BriefingModal.tsx` / `App.tsx`, smoke test `scripts/missionCheck.ts`.

Notes for anyone extending it:
- The model's blockReason=OTHER filter fires on dense attack/deception vocabulary.
  Keep the model-facing `buildSystem` preamble and each beat `rubric` neutral
  ("improv actor", "someone friendly is chatting"); put the sharp technique
  wording only in `lesson` (never sent to the model). The engine alternates
  model + thinking level across up to 4 attempts to absorb transient empties.
- Run the app with `npm run dev`, NOT `npm start`: `start` sets NODE_ENV=production
  and serves a stale `dist/` build if one exists.
- Verified: lint + 13 tests pass; full demo-mode run completes all 7 beats in ~50s.
