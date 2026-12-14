import { performance } from 'node:perf_hooks';
import { cpus, platform, release, totalmem } from 'node:os';
import { Simulation } from '../packages/sim-core/simulation.ts';

const percentile = (sorted, p) => sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)];
const window = 720;
for (const [fixture, config] of Object.entries({ baseline: { seed: 42 }, scarcity: { seed: 42, replenishment: 0 } })) {
  const runs = [];
  for (let rep = 0; rep < 5; rep++) {
    const sim = Simulation.create(config);
    let living = 100, agentTicks = 0;
    for (let i = 0; i < 120; i++) {
      for (const event of sim.step()) { if (event.kind === 'death') living--; if (event.kind === 'birth') living++; }
    }
    const times = [];
    const start = performance.now();
    for (let i = 0; i < window; i++) {
      agentTicks += living;
      const before = performance.now();
      const events = sim.step();
      times.push(performance.now() - before);
      for (const event of events) { if (event.kind === 'death') living--; if (event.kind === 'birth') living++; }
    }
    const end = performance.now();
    times.sort((a, b) => a - b);
    runs.push({ ticksPerSecond: window * 1000 / (end - start), p50: percentile(times, 0.50), p95: percentile(times, 0.95),
      p99: percentile(times, 0.99), agentTicks, endLiving: living, rssBytes: process.memoryUsage.rss() });
  }
  console.log(JSON.stringify({ fixture, config, platform: platform(), os: release(), node: process.version,
    cpu: cpus()[0]?.model, memory: totalmem(), tickWindow: window, timeUnit: 'ms', runs }));
}
