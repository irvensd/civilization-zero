import test from 'node:test';
import assert from 'node:assert/strict';
import { Simulation } from '../packages/sim-core/simulation.ts';
import { fieldOptions, growVillages, plantField, stage } from '../packages/sim-core/villages.ts';
import { decodeSave, encodeSave, stateDigest } from '../packages/sim-format/checkpoint.ts';
import { tileDistance } from '../packages/sim-core/spatial.ts';

const run = (sim,hours) => { for(let i=0;i<hours;i++) sim.step(); };
const sim=Simulation.create({size:256,seed:42});
run(sim,96);
const original=sim.snapshot();
const richest=original.villages.find(v=>v.harvested && v.houses.length>=5);

test('villages grow from real finished houses and connect them with passable roads',()=>{
  assert.ok(richest);
  assert.deepEqual([1,2,5,10].map(stage),['Homestead','Hamlet','Village','Town']);
  const sites=new Set(original.shelters.filter(s=>s.completed!==null).map(s=>s.tile));
  for (const v of original.villages) {
    for(const h of v.houses) assert(sites.delete(h));
    const connected = new Set([v.center]);
    for(const [a,b] of v.roads) {
      assert(connected.has(a)); connected.add(b);
      assert.equal(tileDistance(a,b,256),1);
      assert.equal(original.grid.paths[b],3);
      assert(original.grid.terrain[b]);
    }
    assert(v.houses.every(t=>connected.has(t)));
    assert(v.farms.every(f=>connected.has(f.tile)));
  }
  assert.equal(sites.size,0);
});

test('crops feed residents and account for every unit, with no production in winter',()=>{
  const s=structuredClone(original), farm=s.villages.find(v=>v.center===richest.center).farms[0];
  const worker=s.agents[0];
  Object.assign(worker,{tile:farm.tile,food:0,sick:0});
  s.grid.food[farm.tile]=0;
  s.grid.water[farm.tile]=2;
  farm.growth=3;
  const before=s.ledger.regrown.food;
  growVillages(s,[worker],24*300,()=>{},new Set());
  assert.equal(s.ledger.regrown.food,before);
  growVillages(s,[worker],102,()=>{},new Set());
  assert.equal(s.ledger.regrown.food-before,6);
  assert.equal(worker.food,4);
  assert.equal(s.grid.food[farm.tile],2);
  assert.equal(farm.growth,0);
});

test('villages and farms survive saves, continuation, history and replay',async()=>{
  const state=await decodeSave(await encodeSave(original));
  const resumed=Simulation.restore(state);
  const rebuilt=Simulation.replay(state);
  assert.equal(await stateDigest(rebuilt.snapshot()),await stateDigest(original));
  run(resumed,12);run(rebuilt,12);
  assert.equal(await stateDigest(rebuilt.snapshot()),await stateDigest(resumed.snapshot()));
  assert.equal(await stateDigest(rebuilt.viewAt(101)),await stateDigest(Simulation.replayFor(state,101).snapshot()));
});

test('God mode fields, shoreline edits and undo keep plots and roads consistent',async()=>{
  const game=Simulation.restore(original), tile=richest.farms[0].tile;
  assert.throws(()=>game.intervene({type:'farm',tile}),/unused/);
  game.intervene({type:'paint',tiles:[tile],radius:0,brush:'forest'},true);
  assert(!game.snapshot().villages.some(v=>v.farms.some(f=>f.tile===tile)));
  game.undo();
  assert.equal(await stateDigest(game.snapshot()),await stateDigest(original));
  game.intervene({type:'paint',tiles:[tile],radius:0,brush:'forest'});
  game.intervene({type:'paint',tiles:[tile],radius:0,brush:'plains'});
  game.intervene({type:'farm',tile});
  const saved=await decodeSave(await encodeSave(game.snapshot()));
  assert.equal(await stateDigest(Simulation.replay(saved).snapshot()),await stateDigest(saved));
  saved.villages[0].roads[0][1]=0;
  await assert.rejects(decodeSave(await encodeSave(saved)),/water|road/);
});

test('every highlighted plot can actually be planted and disappears from the overlay',()=>{
  const state=structuredClone(original);
  const options=()=>fieldOptions(state.grid.terrain,state.config.size,state.villages,state.shelters);
  const available=options();
  assert(available.size>0);
  for (const t of available) plantField(state,t);
  assert.equal(options().size,0);
});
