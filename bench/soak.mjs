import assert from 'node:assert/strict';
import { Simulation } from '../packages/sim-core/simulation.ts';
import { decodeSave, encodeSave, stateDigest } from '../packages/sim-format/checkpoint.ts';
import { MEMORY_LIMIT } from '../packages/sim-core/model.ts';

const ticks = Number(process.argv[2] ?? 10_000);
if (!Number.isSafeInteger(ticks) || ticks < 1 || ticks > 1_000_000) throw new Error('Choose a tick count between 1 and 1,000,000');
for (const [name, config] of Object.entries({ provisioned: { seed: 42 }, scarce: { seed: 17, replenishment: 0 } })) {
  let sim = Simulation.create(config);
  let previousEvent = 0, living = 100, agentTicks = 0;
  for (let tick = 1; tick <= ticks; tick++) {
    agentTicks += living;
    for (const event of sim.step()) {
      assert.equal(event.tick, tick);
      assert.equal(event.seq, ++previousEvent);
      if (event.kind === 'death') living--;
      if (event.kind === 'birth') living++;
    }
    if (tick !== ticks && tick % 1000 !== 0) continue;
    const state = sim.snapshot();
    assert.equal(state.tick, tick);
    assert.equal(sim.summary().living, living);
    assert(state.agents.every(a => a.memory.length <= MEMORY_LIMIT));
    // Round-trip through the real checkpoint validator to check caps, positions,
    // status and resource balance; periodically resume to exercise index rebuilds.
    const restored = await decodeSave(await encodeSave(state));
    sim = Simulation.restore(restored);
  }
  const summary = sim.summary();
  console.log(JSON.stringify({ name, config, ticks, living, births: summary.births, shelters: summary.shelters,
    businesses: summary.businesses, fights: summary.fights, agentTicks, events: previousEvent, digest: await stateDigest(sim.snapshot()) }));
}
