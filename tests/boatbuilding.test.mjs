import test from 'node:test';
import assert from 'node:assert/strict';
import { boatJobs, deliverTimber, workAtYard, TIMBER_COST } from '../packages/sim-core/boatbuilding.ts';
import { Simulation } from '../packages/sim-core/simulation.ts';
import { MASSIVE, MASSIVE_V16, MASSIVE_V17, PLANET_VERSIONS } from '../packages/sim-core/model.ts';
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
  const learned=new Set(),ready=new Set(), launches=[];
  for(let t=1;t<=240;t++) {
    for(const e of sim.step()) {
      if(e.kind==='boat-launched') {
        launches.push(e);
        const builder=sim.inspect(e.agent);
        assert.equal(builder.decision.reason,'shipyard');
        assert.equal(builder.decision.outcome,'applied');
        assert.notEqual(builder.tile,e.tile);
      }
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
  assert.equal(state.villages.filter(v=>(v.boat?.timber??0)+(v.boat?.yard?.used??0)===TIMBER_COST).length,ready.size);
  assert.ok(launches.length);
  for(const e of launches) {
    const v=state.villages.find(v=>v.name===e.name);
    const {yard,timber}=v.boat;
    assert.equal(timber,0);
    assert.equal(yard.used,8);
    assert.equal(yard.berth,e.tile);
    assert.equal(state.grid.terrain[e.tile],0);
    assert.ok(state.grid.terrain[yard.shore]);
    assert.deepEqual(yard.vessel,{name:e.vessel,owner:v.center,builder:e.agent,capacity:4,launched:e.tick});
    assert.equal(launches.filter(other=>other.tile===e.tile).length,1);
    assert.throws(()=>sim.intervene({type:'paint',brush:'plains',radius:0,tiles:[e.tile]}),/protected/);
    assert.throws(()=>sim.intervene({type:'paint',brush:'ocean',radius:0,tiles:[yard.shore]}),/protected/);
  }
  const text=await encodeSave(state);
  assert.deepEqual(JSON.parse(text).versions,PLANET_VERSIONS);
  const loaded=await decodeSave(text);
  assert.deepEqual(loaded.villages,state.villages);
  assert.equal(await stateDigest(Simulation.replay(loaded).snapshot()),await stateDigest(state));
  const tampered=JSON.parse(text);
  const changed=tampered.payload.villages.find(v=>v.boat?.yard?.vessel).boat;
  changed.yard.vessel.capacity++;
  await assert.rejects(decodeSave(JSON.stringify(tampered)),/Invalid launched boat/);
  changed.yard.vessel.capacity--;
  changed.timber++;
  await assert.rejects(decodeSave(JSON.stringify(tampered)),/wood ledger/);
  const destination=state.agents.find(a=>a.tile%MASSIVE>1200).tile;
  const from=state.agents.find(a=>a.tile%MASSIVE<800);
  assert.throws(()=>sim.intervene({type:'teleport',id:from.id,tile:destination}),/landmass|boat/i);
});

test('version 16 saves begin studying after import and replay their original history',async()=>{
  const state=Simulation.create({size:MASSIVE}).snapshot();
  delete state.boatbuildingAfter;
  delete state.shipyardsAfter;
  delete state.sailingAfter;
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

test('a shipyard reserves a unique berth, pauses when cut off and cannot consume the same logs twice',()=>{
  const size=32, center=16*size+16, shore=center+2;
  const terrain=new Uint8Array(size*size).fill(2);
  terrain[shore+1]=0;
  const port=t=>({center:t,name:'Port '+t,houses:[t,t-1],boat:{learned:60,timber:8}});
  const v=port(center), other=port(center-size);
  const state={config:{size},grid:{terrain},boatbuildingAfter:0,shipyardsAfter:0,villages:[v,other]};
  const a={...Simulation.create().inspect(1),tile:center,wood:1};
  const jobs=new Map(), facts=[], emit=e=>facts.push(e.kind);
  boatJobs(state,[a],78,jobs,emit);
  assert.equal(v.boat.yard.shore,shore);
  assert.equal(other.boat.yard,undefined);
  assert.equal(jobs.get(a.id).tile,center+1);
  assert.equal(workAtYard(state,a,78,emit),false);
  a.tile=shore;
  assert.equal(workAtYard(state,a,79,emit),true);
  assert.equal(workAtYard(state,a,80,emit),false);
  for(let i=0;i<size;i++) terrain[i*size+17]=0;
  assert.equal(workAtYard(state,a,82,emit),false);
  assert.equal(v.boat.timber,7);
  terrain[center+1]=2;
  assert.equal(workAtYard(state,a,91,emit),false); // night
  for(const tick of [102,105,108,111,126,129,132,135]) {
    assert.equal(workAtYard(state,a,tick,emit),true);
    assert.equal(v.boat.timber+v.boat.yard.used,8);
  }
  assert.deepEqual(facts,['yard-started','dock-built','boat-launched']);
  assert.equal(workAtYard(state,a,150,emit),false);
  a.tile=center;
  assert.equal(deliverTimber(state,a,151,emit),false);
  assert.equal(a.wood,1);
});

test('a possessed adult can finish rigging and launch from shore',()=>{
  const state=Simulation.create().snapshot(),a=state.agents[0],t=a.tile;
  state.grid.terrain[t-1]=0;
  state.shipyardsAfter=state.boatbuildingAfter=0;
  state.tick=78;
  state.villages=[{center:t,name:'Cove',houses:[t,t+1],farms:[],roads:[],boat:{studies:3,learned:60,inventor:1,
    timber:1,yard:{shore:t,berth:t-1,used:7,lastWork:65}}}];
  state.shelters=[t,t+1].map(tile=>({tile,wood:4,completed:24,builders:[1,2]}));
  const sim=Simulation.restore(state);
  sim.intervene({type:'person',action:'possess',id:a.id});
  const order=action=>sim.intervene({type:'order',action,id:a.id});
  order('shipyard');
  assert.equal(sim.snapshot().villages[0].boat.timber,0);
  order('wait');order('wait');
  assert.ok(order('shipyard').some(e=>e.kind==='boat-launched' && e.agent===a.id));
  assert.equal(sim.inspect(a.id).tile,t);
  assert.throws(()=>order('west'),/Open water/);
});

test('v17 stockpiles start construction after import and preserve history through a mid-build save',async()=>{
  const state=Simulation.create({size:MASSIVE}).snapshot();
  delete state.shipyardsAfter;
  delete state.sailingAfter;
  const old=Simulation.restore(state);
  while(old.tick<240) old.step();
  const text=await encodeSave(old.snapshot());
  assert.deepEqual(JSON.parse(text).versions,MASSIVE_V17);
  const loaded=await decodeSave(text);
  assert.equal(loaded.shipyardsAfter,240);
  assert.ok(loaded.villages.some(v=>v.boat?.timber===8 && !v.boat.yard));
  const sim=Simulation.restore(loaded);
  while(sim.tick<257) sim.step();
  const active=await decodeSave(await encodeSave(sim.snapshot()));
  assert.ok(active.villages.some(v=>v.boat?.yard?.used && v.boat.timber));
  const next=Simulation.restore(active);
  while(next.tick<310) next.step();
  const done=next.snapshot();
  assert.ok(done.villages.some(v=>v.boat?.yard?.vessel?.launched>257));
  assert.equal(await stateDigest(Simulation.replay(done).snapshot()),await stateDigest(done));
});
