import 'dotenv/config';
import { MISSION_BEATS } from '../src/data/mission.js';
import { runMissionTurn } from '../server/missionEngine.js';

/**
 * Smoke-test the model-judged mission beats before any UI exists.
 * Feeds each beat's demo lines in order and prints whether the objective is met
 * and how long each turn took. Run: tsx scripts/missionCheck.ts
 */
async function playBeat(beatId: string, demoLines: string[]) {
  const history: { role: 'player' | 'target'; text: string }[] = [];
  let met = false;
  let left = false;
  const latencies: number[] = [];
  for (const line of demoLines) {
    history.push({ role: 'player', text: line });
    const started = Date.now();
    const res = await runMissionTurn({ beatId: beatId as never, history, playerMessage: line });
    latencies.push(Date.now() - started);
    history.push({ role: 'target', text: res.reply });
    met = met || res.objectiveMet;
    left = left || res.leftBuilding;
    console.log(`    player: ${line}`);
    console.log(`    target: ${res.reply}`);
    console.log(`      → objectiveMet=${res.objectiveMet} suspicion+${res.suspicionDelta} left=${res.leftBuilding} (${latencies.at(-1)}ms)`);
  }
  return { met, left, latencies };
}

async function main() {
  const modelBeats = MISSION_BEATS.filter((b) => b.kind === 'conversation' || b.kind === 'ai_chat');
  const runs = Number(process.env.RUNS ?? '2');
  for (const beat of modelBeats) {
    console.log(`\n=== ${beat.index}. ${beat.title} (${beat.vectorName}) ===`);
    let hits = 0;
    for (let r = 0; r < runs; r++) {
      console.log(`  run ${r + 1}:`);
      const { met } = await playBeat(beat.id, beat.demoLines);
      if (met) hits++;
    }
    console.log(`  >>> ${beat.title}: objective met ${hits}/${runs} demo runs`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
