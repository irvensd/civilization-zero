import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Simulation } from '../packages/sim-core/simulation.ts';
import { decodeSave, encodeSave, stateDigest } from '../packages/sim-format/checkpoint.ts';
import { childName } from '../packages/sim-core/names.ts';
import { Crowd, activity, appearance } from '../apps/diagnostics/humans.ts';
import { HOURS_PER_YEAR } from '../packages/sim-core/model.ts';

test('founders and created residents have stable personal names and create no new random stream', async () => {
  const sim = Simulation.create({seed:42}), first = sim.inspect(1);
  sim.intervene({type:'create',id:101,tile:first.tile,sex:'male'});
  const world = sim.snapshot();
  assert.equal(new Set(world.agents.map(a=>a.name)).size,101);
  for (const a of world.agents) assert.match(a.name,/^[A-Z][a-z]+ [A-Z][a-z]+$/);
  assert.notEqual(first.name,Simulation.create({seed:43}).inspect(1).name);
  const decoded = await decodeSave(await encodeSave(world));
  assert.equal(await stateDigest(Simulation.replay(decoded).snapshot()), await stateDigest(world));
  const child = childName(102,42,'female',[1,51],world.agents);
  assert.ok([first.name,world.agents[50].name].some(n=>child.endsWith(n.split(' ')[1])));
});

test('numbered v12 residents upgrade after checksum verification and keep player names and replay', async () => {
  const sim=Simulation.create();
  sim.intervene({type:'person',action:'heal',id:2});
  sim.intervene({type:'edit',id:1,name:'River',religion:null,traits:{
    curiosity:15,genius:50,thrift:26,temper:15,openness:9,ambition:40,loyalty:2,generosity:1,forgiveness:1}});
  const save=JSON.parse(await encodeSave(sim.snapshot()));
  save.versions.schema=save.versions.rules=12;
  for (const a of save.payload.agents) if (a.id!==1) a.name='Person '+a.id;
  save.payload.chronicle[0].message='Person 2 · Healed';
  const canonical=JSON.stringify([save.versions,save.payload],(_,v)=>v && typeof v==='object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])) : v);
  save.digest=createHash('sha256').update(canonical).digest('hex');
  const world=await decodeSave(JSON.stringify(save));
  assert.equal(world.agents[0].name,'River');
  assert.equal(world.agents[1].name,sim.inspect(2).name);
  assert.equal(await stateDigest(world),await stateDigest(Simulation.replay(world).snapshot()));
  save.payload.agents[2].name='Changed';
  await assert.rejects(decodeSave(JSON.stringify(save)), /digest mismatch/);
});

test('movement interpolates only real hourly walks, never teleports or history jumps',()=>{
  const crowd = new Crowd(), at=t=>[t%128,Math.floor(t/128)];
  const show=(tick,tile,viewing=null)=>({summary:{tick},viewing,size:128,people:[{id:1,tile}]});
  crowd.sync(show(0,129),0,false);
  const moved=show(1,130);
  crowd.sync(moved,50,false);crowd.sync(moved,250,false);
  assert.deepEqual(crowd.position(moved.people[0],at),[1.5,1]);
  crowd.sync(show(1,160),251,false);
  assert.deepEqual(crowd.position({tile:160,id:1},at),[32,1]);
  crowd.sync(show(2,161,2),255,false);
  assert.equal(crowd.travelling,false);
  crowd.sync(show(3,162),300,true);
  assert.equal(crowd.travelling,false);
});

test('portraits age consistently and actions match resources and outcomes',()=>{
  const a=Simulation.create().inspect(1);
  a.initialAge=0;
  const baby=appearance(42,a,0),adult=appearance(42,a,22*HOURS_PER_YEAR);
  assert.ok(baby.height<adult.height);
  assert.equal(baby.skin,adult.skin);
  assert.deepEqual(adult,appearance(42,{...a,name:'Willow'},22*HOURS_PER_YEAR));
  a.decision={kind:'gather',resource:'water',outcome:'applied'};
  assert.equal(activity(a),'Fetching water');
  a.decision.outcome='unavailable';
  assert.equal(activity(a),'Waiting');
});
