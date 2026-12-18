import assert from 'node:assert/strict';
import { Session } from 'node:inspector/promises';
import { writeFile } from 'node:fs/promises';
import { Simulation } from '../packages/sim-core/simulation.ts';
import { MASSIVE } from '../packages/sim-core/model.ts';
import { decodeSave, encodeSave, stateDigest } from '../packages/sim-format/checkpoint.ts';

// Golden states for rules version 17. Changes to intentional simulation rules require
// reviewing these fingerprints, independently of machine-dependent timings.
const expected = new Map([
  [100,'75914328ac68bf741d82ed5fa73a803ab512048cdbd8ff2eaddb91d6a78f7a0e'],
  [512,'2c544354dcc9a9bdb2da829baa49b43e66f85de8a42a28a27c9bf0892f5b8f5b'],
  [1024,'23a8a13e5bdeea81638157ede080a75892d40f88b1f3af7baf3ec1c56f411fdd']
]);
const args=process.argv.slice(2);
const populations=args.filter(a=>!a.startsWith('--')).map(Number);
if(!populations.length) populations.push(...expected.keys());
assert.ok(populations.every(n=>expected.has(n)), 'Choose 100, 512 or 1024 starting people');
assert.ok(args.every(a=>!a.startsWith('--') || ['--profile','--fixtures'].includes(a)), 'Unknown stress option');

function stats(values) {
  values.sort((a,b)=>a-b);
  const at=p=>Number(values[Math.ceil(p*values.length)-1].toFixed(2));
  return {median:at(.5),p95:at(.95),max:at(1)};
}

async function run(population) {
  const sim=Simulation.create({size:MASSIVE,seed:42,populationLimit:Math.max(512,population)});
  sim.frame();
  for(let id=101;id<=population;id++) {
    const tile=sim.inspect(id%100+1).tile;
    sim.intervene({type:'create',id,tile,sex:id%2?'female':'male'});
  }
  const session=args.includes('--profile')?new Session():null;
  if(session) {
    session.connect();
    await session.post('Profiler.enable');
    await session.post('Profiler.start');
  }
  const steps=[],frames=[],checkpoints=[],patches=[],memory=[];
  for(let tick=1;tick<=800;tick++) {
    const start=performance.now();
    sim.step();
    const middle=performance.now();
    const frame=sim.displayFrame();
    const end=performance.now();
    (tick%200===0?checkpoints:steps).push(middle-start);
    frames.push(end-middle);
    assert.equal(frame.summary.tick,tick);
    patches.push(Object.values(frame.map.patch).reduce((sum,a)=>sum+a.byteLength,0));
    if(tick===100 && args.includes('--fixtures')) {
      await writeFile('stress-'+population+'.cz0.json',await encodeSave(sim.snapshot()),{flag:'wx'});
    }
    if(tick%200===0) {
      global.gc?.();
      const {arrayBuffers,heapUsed,rss}=process.memoryUsage();
      const mib=n=>Math.round(n/1048576);
      memory.push({tick,buffersMiB:mib(arrayBuffers),heapMiB:mib(heapUsed),rssMiB:mib(rss)});
    }
  }
  let cpuSamples;
  if(session) {
    const {profile}=await session.post('Profiler.stop');
    session.disconnect();
    const hits=new Map();
    for(const {callFrame:f,hitCount=0} of profile.nodes) {
      const key=[f.functionName,f.url.split('/').pop()].join(' ').trim();
      hits.set(key,(hits.get(key)??0)+hitCount);
    }
    cpuSamples=Object.fromEntries([...hits].sort((a,b)=>b[1]-a[1]).slice(0,8));
  }
  assert.deepEqual(sim.history(),[400,600,800]);
  const state=sim.snapshot(),digest=await stateDigest(state);
  assert.equal(digest,expected.get(population),'State diverged from the reference run');
  const save=await encodeSave(state);
  assert.equal(await stateDigest(await decodeSave(save)),digest,'Save round trip diverged');
  sim.rewindTo(600);
  while(sim.tick<800) sim.step();
  assert.equal(await stateDigest(sim.snapshot()),digest,'Rewound branch diverged');
  console.log(JSON.stringify({node:process.version,population,living:sim.summary().living,tick:sim.tick,
    stepMs:stats(steps),checkpointMs:checkpoints.map(Math.round),displayMs:stats(frames),
    patchBytes:stats(patches),memory,saveBytes:Buffer.byteLength(save),cpuSamples,digest}));
}
for(const n of populations) await run(n);
