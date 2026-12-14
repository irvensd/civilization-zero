import { CAUSES } from '../packages/sim-core/model.ts';
import { writeFileSync } from 'node:fs';
import { Simulation } from '../packages/sim-core/simulation.ts';
import { stateDigest } from '../packages/sim-format/checkpoint.ts';

// Baseline and held-out sets are fixed before tuning. Change them only with a recorded reason.
const baseline = [0, 17, 42, 2027, 0xffffffff];
const heldOut = [3, 11, 23, 53, 59, 71, 83, 97, 101, 127, 211, 311, 419, 511, 997, 4093, 17713, 135791, 2654435761, 0xfffffffe];
const all = [];
for (const [set, seeds] of [['baseline', baseline], ['held-out', heldOut]]) {
  for (const seed of seeds) {
    const sim = Simulation.create({ seed });
    const deaths = Object.fromEntries(CAUSES.map(cause => [cause, 0]));
    for (let i = 0; i < 720; i++) for (const event of sim.step()) if (event.kind === 'death') deaths[event.cause]++;
    const result = { set, seed, living: sim.summary().living, deaths, digest: await stateDigest(sim.snapshot()) };
    console.log(JSON.stringify(result));
    all.push(result);
  }
}
const held = all.filter(r => r.set === 'held-out').map(r => r.living).sort((a, b) => a - b);
const baselinePassed = all.filter(r => r.set === 'baseline').every(r => r.living >= 60);
const summary = { baselinePassed, heldOutWorst: held[0], heldOutMedian: (held[9] + held[10]) / 2 };
console.log(JSON.stringify(summary));
const reportAt = process.argv[2];
if (reportAt) writeFileSync(reportAt, JSON.stringify({ ...summary, results: all }, null, 2) + '\n');
if (!baselinePassed) process.exitCode = 1;
