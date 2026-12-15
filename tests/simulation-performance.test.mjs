import test from 'node:test';
import assert from 'node:assert/strict';
import { Simulation } from '../packages/sim-core/simulation.ts';
import { decide, firstStep, RouteSearch } from '../packages/sim-core/policy.ts';

test('display updates match the full public view and cannot mutate simulation state',()=>{
  const sim=Simulation.create();
  assert.throws(()=>sim.displayFrame(),/baseline/);
  sim.frame();
  for(let i=0;i<80;i++) sim.step();
  const full=sim.snapshot();
  const {state,map,summary}=sim.displayFrame();
  assert.ok(map.patch.paths);
  assert.deepEqual(summary,sim.summary());
  assert.deepEqual(state.agents,full.agents.map(({memory,goal,discoveries,...person})=>person));
  assert.deepEqual(state.chronicle,full.chronicle.slice(-400));
  for(const a of state.agents) {
    a.partners.push(0);
    if(a.parents) a.parents[0]=0;
    if(a.decision) a.decision.score=999;
    if(a.plan) a.plan.until=0;
    for(const b of a.social.bonds) b.trust=999;
    for(const m of a.social.moments) m.id=0;
  }
  assert.deepEqual(sim.snapshot(),full);
  assert.deepEqual(sim.displayFrame().map.patch,{});
});

test('reused route searches preserve first steps, visibility and memory isolation',()=>{
  const route=new RouteSearch(), a=Simulation.create().inspect(1);
  a.tile=16*128+25;
  a.food=0;
  a.water=2;
  a.hunger=250;
  const choose=()=>decide(a,128,10,new Map(),[],null,[],0,route);
  // The distant observation and the first step share a lookup bucket.
  a.memory=[a.tile+1+128-17,a.tile+1,a.tile+128,a.tile+129].map(tile=>({
    tile,seen:10,food:Number(tile===a.tile+129),water:0,game:0,visits:0,waterSource:false
  }));
  for(const expected of [a.tile+1,a.tile+128]) {
    const choice=choose();
    assert.equal(choice.tile,a.tile+129);
    assert.equal(route.step,expected);
    assert.equal(route.step,firstStep(a,choice.tile,128,10));
    a.memory.find(m=>m.tile===expected).seen=9;
  }
  assert.notEqual(choose().kind,'move');
  assert.equal(route.step,undefined);
  a.memory=[];
  assert.notEqual(choose().kind,'move');
});

test('worn soil recovers on its scheduled day after restore, terrain edit and undo',()=>{
  const state=Simulation.create().snapshot();
  const tile=state.grid.terrain.findIndex((kind,t)=>kind===2 && (t+3)%7===0 &&
    state.agents.every(a=>Math.abs(a.tile-t)>128*5));
  assert.ok(tile>=0);
  state.grid.soil[tile]=2;
  const sim=Simulation.restore(state);
  sim.frame();
  sim.intervene({type:'paint',brush:'forest',radius:0,tiles:[tile]},true);
  sim.undo();
  for(let i=0;i<3;i++) sim.step();
  assert.equal(sim.snapshot().grid.soil[tile],1);
});
