import test from 'node:test';
import assert from 'node:assert/strict';
import { Simulation } from '../packages/sim-core/simulation.ts';
import { TRAITS } from '../packages/sim-core/authority.ts';
import { decodeSave, encodeSave, stateDigest } from '../packages/sim-format/checkpoint.ts';

const patch = (brush, tile, radius = 0) => ({ type:'paint', brush, tiles:[tile], radius });
const person = (action, id = 1) => ({ type:'person', action, id });
const issue = (action, id = 1) => ({ type:'order', action, id });
const advance = (sim, n) => { for (let i = 0; i < n; i++) sim.step(); };
async function check(sim) {
  const state = sim.snapshot(), expected = await stateDigest(state);
  const decoded = await decodeSave(await encodeSave(state));
  assert.equal(await stateDigest(decoded), expected, 'save round-trip');
  assert.equal(await stateDigest(Simulation.replay(decoded).snapshot()), expected, 'replay from seed');
  return Simulation.restore(decoded);
}

test('God mode repeats signs at hour zero while classic signs still have cooldowns', async () => {
  const sim = Simulation.create(), tile = sim.inspect(1).tile;
  assert.equal(sim.act('rain', tile).length, 1);
  assert.equal(sim.act('bounty', tile).length, 0);
  for (const power of ['bounty','blight','rain','bounty','omen','omen']) sim.intervene({ type:'sign', tile, power });
  assert.equal(sim.snapshot().grid.food[tile],14);
  assert.equal(sim.snapshot().grid.water[tile],19);
  assert.equal(sim.snapshot().signs.length,2);
  assert.equal(sim.tick,0);
  await check(sim);
});

test('detached islands, changed resources, submerged past signs and protected land survive save and undo', async () => {
  const sim = Simulation.create(), a = sim.inspect(1), tile = 8 * 128 + 8;
  assert.equal(sim.snapshot().grid.terrain[tile],0);
  assert.throws(() => sim.intervene(patch('ocean',a.tile)), /dry land/);
  assert.throws(() => sim.intervene(patch('plains',0)), /interior/);
  const before = await stateDigest(sim.snapshot());
  sim.intervene(patch('forest',tile,3),true);
  assert.equal(sim.snapshot().grid.wood[tile],6);
  sim.undo();
  assert.equal(await stateDigest(sim.snapshot()),before);
  sim.intervene({type:'paint',brush:'coast',tiles:[tile,tile+1],radius:4});
  for (const key of ['forest','orchard','spring','herd']) sim.intervene(patch(key,tile,3));
  assert.equal(sim.snapshot().grid.game[tile],4);
  sim.intervene({type:'sign',power:'rain',tile});
  sim.intervene(patch('ocean',tile,1),true);
  assert.equal(sim.snapshot().grid.terrain[tile],0);
  sim.step();
  assert.equal(sim.canUndo,false);
  await check(sim);
});

test('possess, walk, eat, gather, build and release use real turns and inventory', async () => {
  const sim = Simulation.create(), tile = 8 * 128 + 8;
  sim.intervene(patch('forest',tile,2));
  sim.intervene({type:'teleport',id:1,tile});
  assert.throws(() => sim.intervene(issue('north')), /Possess/);
  sim.intervene(person('possess'));
  sim.step();
  assert.equal(sim.inspect(1).decision.kind,'wait');
  sim.intervene(issue('east'));
  assert.equal(sim.inspect(1).tile,tile+1);
  sim.intervene(issue('eat'));
  assert.equal(sim.inspect(1).food,1);
  sim.intervene(issue('forage'));
  assert.equal(sim.inspect(1).food,2);
  sim.intervene(issue('chop'));
  sim.intervene(issue('build'));
  assert.equal(sim.snapshot().shelters[0].wood,1);
  sim.intervene(issue('east'));
  assert.throws(() => sim.intervene(issue('east')), /Open water/);
  assert.equal(sim.tick,7);
  const loaded = await check(sim);
  loaded.intervene(person('release'));
  loaded.step();
  assert.equal(loaded.snapshot().god.controlled,null);
  await check(loaded);
});

test('new lives, personality, faith, gifts and world rules preserve ancestry and stock', async () => {
  const sim = Simulation.create(), tile = sim.inspect(1).tile, id = 101;
  sim.intervene({type:'create',tile,sex:'female',id});
  assert.equal(sim.summary().births,0);
  assert.equal(sim.summary().living,101);
  const traits = Object.fromEntries(TRAITS.map(key=>[key,96]));
  sim.intervene({type:'edit',id,name:'Anara',religion:2,traits});
  sim.intervene(person('immortal',id));
  for (const action of ['supply','heal','protection','knowledge','needs']) sim.intervene({type:'world',action});
  advance(sim,24);
  const a = sim.inspect(id);
  assert.equal(a.name,'Anara');
  assert.equal(a.genius,96);
  assert.equal(a.social.loyalty,96);
  assert.equal(a.religion,2);
  assert.equal(a.thirst+a.fatigue+a.hunger,0);
  assert.equal(sim.summary().technologies,3);
  await check(sim);
});

test('timeline keeps same-hour edits, excludes future orders and discards a rewound branch', async () => {
  const sim = Simulation.create(), tile = 8 * 128 + 8;
  advance(sim,50);
  sim.intervene(patch('highland',tile,2));
  sim.intervene({type:'teleport',id:1,tile});
  sim.intervene(person('possess'));
  const before = await stateDigest(sim.snapshot());
  sim.intervene(issue('west'));
  sim.intervene(person('supply'));
  const after = await stateDigest(sim.snapshot());
  advance(sim,3);
  assert.equal(await stateDigest(sim.viewAt(50)),before);
  assert.equal(await stateDigest(sim.viewAt(51)),after);
  sim.rewindTo(50);
  assert.equal(await stateDigest(sim.snapshot()),before);
  sim.intervene(issue('south'));
  await check(sim);
});

test('resurrection returns a person to the active roster with the same ID', async () => {
  const sim = Simulation.create();
  sim.intervene(person('possess'));
  advance(sim,100);
  assert.ok(sim.inspect(1).death);
  const alive = sim.summary().living;
  sim.intervene(person('revive'));
  assert.equal(sim.summary().living,alive+1);
  sim.intervene(person('immortal'));
  sim.intervene(person('possess'));
  advance(sim,95);
  assert.equal(sim.inspect(1).death,null);
  assert.equal(sim.inspect(1).decision.tick,sim.tick);
  await check(sim);
});

test('invalid tools, malformed saves and impossible targets cannot mutate the world', async () => {
  const sim = Simulation.create();
  const before = await stateDigest(sim.snapshot());
  for (const cmd of [patch('forest',-1),patch('forest',4,200),patch('bog',128),person('possess',101),person('revive'),
    {type:'teleport',id:1,tile:0},{type:'create',id:50,tile:sim.inspect(1).tile,sex:'male'}]) {
    assert.throws(()=>sim.intervene(cmd));
  }
  assert.equal(await stateDigest(sim.snapshot()),before);
  sim.intervene(person('possess'));
  const save = JSON.parse(await encodeSave(sim.snapshot()));
  save.payload.god.controlled = 99999;
  await assert.rejects(decodeSave(JSON.stringify(save)),/living person/);
});

test('judgment, undo, death and revival work even in the first hour of a life', async () => {
  const sim = Simulation.create();
  const first = await stateDigest(sim.snapshot());
  sim.intervene({type:'smite',id:1},true);
  assert.equal(sim.summary().deathsBy.judgment,1);
  await check(sim);
  sim.undo();
  assert.equal(await stateDigest(sim.snapshot()),first);
  advance(sim,3);
  sim.intervene({type:'create',id:101,tile:sim.inspect(1).tile,sex:'male'});
  sim.intervene({type:'smite',id:101});
  await check(sim);
  sim.intervene(person('revive',101));
  sim.intervene(person('immortal',101));
  assert.throws(()=>sim.intervene({type:'smite',id:101}),/immortality/);
  await check(sim);
  sim.step();
  assert.equal(sim.inspect(101).decision.tick,4);
});

test('God mode supports repeated same-hour casts beyond the classic limit', async () => {
  const sim = Simulation.create(), tile = sim.inspect(1).tile;
  for (let i = 0; i < 4100; i++) sim.intervene({type:'sign',power:'omen',tile});
  assert.equal(sim.snapshot().divine.length,4100);
  assert.equal(sim.snapshot().chronicle.length,1200);
  await check(sim);
});

test('version 11 saves upgrade after checksum verification, and new edits replay with that history', async () => {
  const sim = Simulation.create();
  advance(sim,12);
  sim.act('rain',sim.inspect(1).tile);
  const save = JSON.parse(await encodeSave(sim.snapshot()));
  save.versions.schema = save.versions.rules = 11;
  const text = JSON.stringify([save.versions, save.payload], (_,v) => v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(key=>[key,v[key]])) : v);
  save.digest = Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))).toString('hex');
  const upgraded = Simulation.restore(await decodeSave(JSON.stringify(save)));
  upgraded.intervene(person('possess'));
  upgraded.intervene(issue('rest'));
  await check(upgraded);
  save.payload.agents[0].name = 'Changed';
  await assert.rejects(decodeSave(JSON.stringify(save)), /digest mismatch/);
});
