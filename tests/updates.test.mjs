import test from 'node:test';
import assert from 'node:assert/strict';
import { Simulation, summarize, totalStock } from '../packages/sim-core/simulation.ts';
import { MASSIVE } from '../packages/sim-core/model.ts';
import { MapCache } from '../apps/diagnostics/map-cache.ts';
import { stateDigest } from '../packages/sim-format/checkpoint.ts';

test('incremental frames match full Massive snapshots across simulation, edits and undo', async () => {
  const sim = Simulation.create({size:MASSIVE});
  const cache = new MapCache();
  let baseline;
  function check(reset=false) {
    const {map,summary,totals,state}=sim.frame(reset);
    if (!baseline || reset) baseline=map.grid;
    else {
      assert.equal(map.grid,undefined);
      for (const [key,words] of Object.entries(map.patch)) {
        const seen=new Set();
        for (const word of words) {
          const t=word>>>8;
          assert.notEqual(baseline[key][t],word&255);
          assert.ok(!seen.has(t));
          seen.add(t);
        }
      }
    }
    const before=totalStock(baseline.deposit);
    const view=cache.apply({map,summary,foodCapacity:totals.foodCap,waterCapacity:totals.waterCap});
    assert.equal(before+view.depositChanges.reduce((sum,[,delta])=>sum+delta,0),totalStock(baseline.deposit));
    const full=sim.snapshot();
    assert.deepEqual(summary,summarize(full));
    assert.equal(view.food.totalCapacity,totalStock(full.grid.foodCap));
    assert.equal(view.water.totalCapacity,totalStock(full.grid.waterCap));
    for (const [key,layer] of Object.entries(full.grid)) {
      assert.ok(Buffer.from(layer.buffer).equals(Buffer.from(baseline[key].buffer)),key);
    }
    assert.deepEqual(state.agents,full.agents);
    assert.equal(view.food.stock,baseline.food);
    return {map,view};
  }
  check();
  assert.deepEqual(check().map.patch,{});
  const tile=sim.inspect(1).tile;
  const initial=await stateDigest(sim.snapshot());
  for(const power of ['blight','rain','bounty']) {
    sim.intervene({type:'sign',power,tile},true);
    assert.equal(check().view.terrain,undefined);
  }
  for(let i=0;i<3;i++) {sim.undo();check();}
  assert.equal(await stateDigest(sim.snapshot()),initial);
  const t=100*MASSIVE+1000;
  sim.intervene({type:'paint',brush:'forest',radius:1,tiles:[t]},true);
  assert.equal(check().view.terrain,baseline.terrain);
  sim.intervene({type:'paint',brush:'herd',radius:1,tiles:[t]},true);
  check();
  sim.undo();sim.undo();
  check();
  for(let i=1;i<=240;i++) {
    sim.step();
    if ([1,7,60,240].includes(i)) check();
  }
  const full=sim.snapshot();
  assert.equal(await stateDigest(Simulation.replay(full).snapshot()),await stateDigest(full));
  sim.rewindTo(200);
  check(true);
  sim.step();
  check();
});

test('a batch with no net changes sends nothing and classic sparse indexes remove cleared tiles',()=>{
  const sim=Simulation.create();
  const cache=new MapCache();
  const update=()=>{const {map}=sim.frame();return {map,view:cache.apply({map})};};
  const {grid}=update().map;
  const tile=sim.inspect(1).tile;
  sim.intervene({type:'sign',power:'blight',tile},true);
  sim.undo();
  assert.deepEqual(update().map.patch,{});
  for(let i=0;i<48;i++) sim.step();
  const {view}=update();
  for (const [key,min] of [['paths',1],['soil',2],['game',3]]) {
    const expected=new Map();
    grid[key].forEach((v,t)=>{if(v>=min) expected.set(t,v);});
    assert.deepEqual(new Map(view[key]),expected);
  }
});
