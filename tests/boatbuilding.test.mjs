import test from 'node:test';
import assert from 'node:assert/strict';
import { boatJobs, deliverTimber, TIMBER_COST } from '../packages/sim-core/boatbuilding.ts';
import { Simulation } from '../packages/sim-core/simulation.ts';
import { MASSIVE, MASSIVE_V16, PLANET_VERSIONS } from '../packages/sim-core/model.ts';
import { decodeSave, encodeSave, stateDigest } from '../packages/sim-format/checkpoint.ts';

test('discovery requires an inhabited hamlet and access to water, including after edits',()=>{
  const size=32, center=16*size+16;
  const terrain=new Uint8Array(size*size).fill(2);
  terrain[center]=1; // a painted beach without water
  const v={center,name:'Harbor',houses:[center,center+1]};
  const state={config:{size},grid:{terrain},boatbuildingAfter:0,villages:[v]};
  const a={...Simulation.create().inspect(1),tile:center};
  const facts=[];
  const study=t=>boatJobs(state,[a],t,new Map(),e=>facts.push(e));
  study(12);
  assert.equal(v.boat,undefined);
  terrain[center-1]=0;
  v.houses.pop();
  study(36);
  assert.equal(v.boat,undefined);
  v.houses.push(center+1);
  state.god={controlled:a.id};
  study(60);
  assert.equal(v.boat,undefined);
  delete state.god;
  study(84);
  terrain[center-1]=2;
  study(108);
  assert.equal(v.boat.studies,1);
  terrain[center-1]=0;
  study(132);study(156);
  assert.equal(v.boat.learned,156);
  assert.equal(facts[0].agent,a.id);
  a.wood=1;
  terrain[center-1]=2;
  assert.equal(deliverTimber(state,a,157,()=>{}),false);
  assert.equal(a.wood,1);
  terrain[center-1]=0;
  assert.equal(deliverTimber(state,a,158,()=>{}),true);
  assert.equal(a.wood,0);
  assert.equal(v.boat.timber,1);
});

test('a possessed adult can chop and deliver once at the founding house',()=>{
  const state=Simulation.create().snapshot();
  const a=state.agents[0],t=a.tile;
  state.grid.terrain[t-1]=0;
  state.grid.wood[t]=2;
  state.boatbuildingAfter=0;
  state.villages=[{center:t,name:'Port',houses:[t,t+1],farms:[],roads:[],
    boat:{studies:3,learned:60,inventor:a.id,timber:7}}];
  state.shelters=[t,t+1].map(tile=>({tile,wood:4,completed:24,builders:[1,2]}));
  state.tick=72;
  const game=Simulation.restore(state);
  game.intervene({type:'person',action:'possess',id:a.id});
  const order=action=>game.intervene({type:'order',action,id:a.id});
  order('chop');
  assert.equal(game.inspect(a.id).wood,1);
  assert.ok(order('deliver').some(e=>e.kind==='timber-ready'));
  assert.equal(game.inspect(a.id).wood,0);
  assert.equal(game.snapshot().villages[0].boat.timber,8);
  order('deliver');
  assert.equal(game.inspect(a.id).decision.outcome,'unavailable');
});

test('a strait separates researchers and timber sources from another hamlet',()=>{
  const size=32, center=16*size+16;
  const terrain=new Uint8Array(size*size).fill(2),wood=new Uint8Array(size*size);
  for(let i=0;i<size;i++) terrain[i*size+17]=0;
  const v={center,name:'West',houses:[center,center-1]};
  const state={config:{size},grid:{terrain,wood},boatbuildingAfter:0,villages:[v]};
  const a={...Simulation.create().inspect(1),tile:center+2,wood:0};
  const jobs=new Map();
  boatJobs(state,[a],12,jobs,()=>{});
  assert.equal(v.boat,undefined);
  a.tile=center;
  for(const t of [36,60,84]) boatJobs(state,[a],t,jobs,()=>{});
  wood[center+2]=2;
  boatJobs(state,[a],85,jobs,()=>{});
  assert.equal(jobs.size,0);
  wood[center-2]=1;
  boatJobs(state,[a],86,jobs,()=>{});
  assert.equal(jobs.get(a.id).tile,center-1);
});

test('autonomous timber deliveries use real logs, survive saves and replay without sea travel',async()=>{
  const sim=Simulation.create({size:MASSIVE});
  const learned=new Set(),ready=new Set();
  for(let t=1;t<=240;t++) {
    for(const e of sim.step()) {
      if(e.kind==='boatbuilding') {
        assert.ok(!learned.has(e.tile));
        learned.add(e.tile);
      }
      if(e.kind==='timber-ready') {
        assert.ok(learned.has(e.tile) && !ready.has(e.tile));
        ready.add(e.tile);
        const worker=sim.inspect(e.agent);
        assert.equal(worker.tile,e.tile);
        assert.equal(worker.wood,0);
        assert.equal(worker.decision.reason,'boatbuilding');
      }
    }
  }
  assert.ok(ready.size>0);
  const state=sim.snapshot();
  assert.equal(state.villages.filter(v=>v.boat?.timber===TIMBER_COST).length,ready.size);
  const text=await encodeSave(state);
  assert.deepEqual(JSON.parse(text).versions,PLANET_VERSIONS);
  const loaded=await decodeSave(text);
  assert.deepEqual(loaded.villages,state.villages);
  assert.equal(await stateDigest(Simulation.replay(loaded).snapshot()),await stateDigest(state));
  const tampered=JSON.parse(text);
  tampered.payload.villages.find(v=>v.boat?.timber).boat.timber--;
  await assert.rejects(decodeSave(JSON.stringify(tampered)),/wood ledger/);
  const destination=state.agents.find(a=>a.tile%MASSIVE>1200).tile;
  const from=state.agents.find(a=>a.tile%MASSIVE<800);
  assert.throws(()=>sim.intervene({type:'teleport',id:from.id,tile:destination}),/landmass|boat/i);
});

test('version 16 saves begin studying after import and replay their original history',async()=>{
  const state=Simulation.create({size:MASSIVE}).snapshot();
  delete state.boatbuildingAfter;
  const old=Simulation.restore(state);
  for(let i=0;i<96;i++) old.step();
  const text=await encodeSave(old.snapshot());
  assert.deepEqual(JSON.parse(text).versions,MASSIVE_V16);
  const loaded=await decodeSave(text);
  assert.equal(loaded.boatbuildingAfter,96);
  assert.ok(loaded.villages.every(v=>!v.boat));
  const sim=Simulation.restore(loaded);
  for(let i=0;i<96;i++) sim.step();
  const updated=sim.snapshot();
  assert.ok(updated.villages.some(v=>v.boat?.learned>96));
  assert.equal(await stateDigest(Simulation.replay(updated).snapshot()),await stateDigest(updated));
});
