import { Simulation } from '../packages/sim-core/simulation.ts';
import { MASSIVE } from '../packages/sim-core/model.ts';
import { stateDigest } from '../packages/sim-format/checkpoint.ts';

// Run with node bench/massive.mjs. Compare digests between revisions before
// comparing costs. Starting from the same seed keeps the terrain identical.
function timings(samples) {
  samples.sort((a,b)=>a-b);
  return {
    medianMs:samples[Math.floor(samples.length/2)],
    p95Ms:samples[Math.floor(samples.length*.95)],
    maxMs:samples.at(-1)
  };
}

for (const population of [100,512]) {
  const sim=Simulation.create({size:MASSIVE,seed:42,populationLimit:512});
  sim.frame();
  for(let id=101;id<=population;id++) {
    const tile=sim.inspect(id%100+1).tile;
    sim.intervene({type:'create',id,tile,sex:id%2?'female':'male'});
  }
  for(let i=0;i<48;i++) sim.step();
  const steps=[],frames=[];
  // The previous renderer used frame() for both baselines and live updates.
  const update=sim.displayFrame?.bind(sim) ?? sim.frame.bind(sim);
  for(let i=0;i<240;i++) {
    const start=performance.now();
    sim.step();
    steps.push(performance.now()-start);
    if(i%4===0) {
      const before=performance.now();
      update();
      frames.push(performance.now()-before);
    }
  }
  console.log(JSON.stringify({
    population, tick:sim.tick, steps:timings(steps), frames:timings(frames),
    digest:await stateDigest(sim.snapshot())
  }));
}
