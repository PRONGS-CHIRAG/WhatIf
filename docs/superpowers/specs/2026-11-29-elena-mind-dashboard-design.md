# Elena's Mind — investigator agent + dashboard

## Intent
Elena Vasquez is the bank's cybersecurity and fraud lead and the hardest character
in the heist game. The player wants to *see how her brain works*: every time
they talk to her, a separate investigator agent pulls their line apart into
claims, checks each claim against what the player said earlier (to anyone) and
against the web (Tavily), names the fallacies and pressure tactics used, and
judges whether the player is telling the truth or bluffing. The result is shown
on a dashboard opened from a widget.

## Goals
- Investigator agent runs **in the background after every player line to Elena**
  in the main heist game (text or live voice), never blocking her reply.
- Fixed pipeline (approach A, below): extract claims → web-check → cross-check
  prior statements → synthesize verdicts.
- One snapshot per Elena turn, kept on the client for the whole run.
- Widget on the stage ("Elena's mind") showing her latest suspicion/bluff score;
  click opens a full-screen overlay dashboard (same pattern as Storyboard/Briefing).
- Dashboard shows, for the latest turn and as history:
  - **Hypotheses** — two (or more) competing explanations of the player with
    confidence %, e.g. "legitimate visitor" vs "social engineer".
  - **Claim ledger** — each claim with status: `verified`, `contradicted`,
    `unverifiable`, `plausible`, `bluff-likely`; reason; evidence links.
  - **Contradictions** — claim vs earlier statement, quoting both and naming who
    heard the earlier one (e.g. "told Jamie at turn 4").
  - **Fallacies & tactics** — labeled (urgency, authority, flattery, pretexting,
    false dilemma, appeal to emotion, …) with the quoted fragment.
  - **Web evidence** — Tavily sources (title, url, snippet) per claim.
  - **Bluff score timeline** — 0–100 per turn.
  - **Reasoning trace** — the pipeline steps with timing (extracted N claims →
    searched "…" → cross-checked M statements → verdict), so the agent's work is visible.
  - An overall one-line verdict in Elena's voice ("Two claims don't survive contact
    with the facts.").

## Non-goals / anti-goals
- **Does NOT change Elena's behaviour.** Her replies, suspicion, heat and endings
  stay exactly as today. The investigator is display-only; nothing it outputs is
  fed back into `evaluateNpcInteraction` or world state.
- Not added to Operation Kill Chain mission mode.
- No persistence across runs (new heist = empty dashboard). No server-side storage
  beyond the existing ClickHouse LLM-call logging.
- Anti-goal: anything that adds latency to Elena's reply or the voice loop.
- Anti-goal: a dashboard that crashes or blanks when Tavily/Gemini fail — it must
  degrade (show the claims it has, mark web checks as unavailable).

## Constraints
- Gemini models: `gemini-4-hydrogen` (fast) via `getGeminiClient()` in
  `server/models.ts`; reject `ThinkingLevel.MINIMAL` (use LOW); tiny
  `maxOutputTokens` yields empty text.
- **Content filter:** Gemini returns `blockReason=OTHER` on dense attack/deception
  vocabulary in the prompt. Model-facing prompts must be neutral ("fact-check a
  conversation", "assess claim consistency", "identify reasoning fallacies and
  persuasion techniques"). Sharper labels ("bluff", "social engineering") are
  applied in the UI mapping only. Retry with alternate thinking level like
  `server/missionEngine.ts` does.
- Tavily: `TAVILY_API_KEY` already in `.env`, not yet used. Call
  `POST https://api.tavily.com/search` via `fetch` (no new dependency);
  `search_depth: "basic"`, `max_results: 3`. Max 3 searches per turn, run in
  parallel, ~6 s timeout each.
- Run with `npm run dev` (not `npm start`, which serves stale `dist/`).
- Gradium/voice: no interaction; the investigator never touches the voice socket.

## Approaches
- **A. Fixed server pipeline (chosen).** `POST /api/elena/investigate` runs the
  same steps every turn. Predictable ~4–8 s, predictable cost, every step
  displayable as a trace, one-shot JSON outputs keep content-filter exposure low.
- **B. Tool-using agent loop.** Gemini with `web_search` / `recall_statements`
  tools, iterating until satisfied. More autonomous-looking, but 3–30+ s,
  variable cost, multi-round deception-themed prompts likely to hit the content
  filter, and partial failures are hard to display. Rejected.
- (C. Blocking Elena on the verdict / feeding it back into her replies — rejected
  by the user: display only.)

## Design (decided)

### Trigger (client)
- In `src/App.tsx`, `applyInteraction(targetId, data)` is the point where a
  completed Elena turn lands (both text and live-voice paths). When
  `targetId === 'elena'`, fire-and-forget a call to `/api/elena/investigate` with:
  - `turn` (the turn number), `playerLine` (the latest player line to Elena),
    `elenaReply` (`data.npcReply`, context only).
  - `priorStatements`: every earlier player line from every NPC's
    `dialogueHistory`, as `{ npcId, turn, text }` (cap ~40 most recent, 600 chars each).
  - `elenaContext`: Elena's `knownGossip` and `observedContradictions`
    (what colleagues told her).
- Results stored in new state `elenaInvestigations: InvestigationSnapshot[]`
  (newest last), reset on new heist. A `pending` flag drives a "thinking…"
  pulse on the widget. If a newer request arrives while one is in flight, both
  complete; snapshots are keyed by turn.

### Pipeline (server, `server/elenaInvestigator.ts`)
1. **Extract** (Gemini, JSON schema): split `playerLine` into atomic claims;
   each `{ id, text, kind: 'self' | 'bank' | 'world', searchQuery? }`. `world`
   claims (vendors, CVEs, regulations, standard procedures, public facts) get a
   search query. Also returns detected techniques/fallacies with quoted fragment.
2. **Search** (Tavily): up to 3 `world` claims in parallel → `{ title, url, snippet }[]`.
   Failures/timeouts mark that claim's web check `unavailable`.
3. **Cross-check context**: prior statements + Elena's gossip + bank ground truth
   (from `src/data/bankScenario.ts` / Elena's `knows` in `src/data/characters.ts`)
   assembled as plain text.
4. **Synthesize** (Gemini, JSON schema): per-claim status + reason + evidence ids;
   contradictions (claim id ↔ prior statement ref); hypotheses with confidence
   (sum ≈ 100); `bluffScore` 0–100; one-line verdict.
- Each step records `{ step, ms, detail }` for the reasoning trace.
- If Extract fails → return an error snapshot (dashboard shows "analysis failed
  for this turn"). If Synthesize fails → return the extracted claims with status
  `unverifiable` and the search results.

### Types (`src/types/investigation.ts`)
`InvestigationSnapshot { turn, playerLine, claims[], contradictions[],
tactics[], hypotheses[], bluffScore, verdict, sources[], trace[], error? }`.

### UI
- `src/components/ElenaMindWidget.tsx` — small chip on the stage near the voice
  deck: Elena's portrait, "Elena's mind", latest bluff score as a meter, pulse
  while pending. Hidden until the first Elena turn? → shows "no data yet" state.
- `src/components/ElenaMindDashboard.tsx` — full-screen overlay opened via a new
  `modalMode: 'elena'`. Dark "investigator's case board" look consistent with the
  existing app styling (Tailwind, `motion`, `lucide-react`). Turn selector
  (defaults to latest) + bluff-score sparkline across turns.

## Left to the builder
- Exact widget placement and dashboard visual layout within the existing style.
- Exact prompt wording (within the neutral-framing constraint) and JSON schemas.
- Whether the sparkline is SVG by hand (preferred; no chart dependency).
- Server-side input validation limits beyond those listed.

## Verification
- `npm run lint` clean.
- A script `scripts/elenaInvestigateCheck.ts` that posts a scripted 3-turn
  conversation (one consistent claim, one contradiction with an earlier line to
  Jamie, one false "world" claim) and asserts statuses come back sensibly and
  Tavily sources are present.
- Manual: `npm run dev`, talk to Elena, confirm her replies are unchanged in
  speed, the widget pulses, and the dashboard fills in.
