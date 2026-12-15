import test from 'node:test';
import assert from 'node:assert/strict';
import { Simulation } from '../packages/sim-core/simulation.ts';
import { MASSIVE, PLANET_VERSIONS } from '../packages/sim-core/model.ts';
import { anchor, continents, geography, islands, landIndex, oceans } from '../packages/sim-core/geography.ts';
import { decodeSave, encodeSave, stateDigest } from '../packages/sim-format/checkpoint.ts';
import { walkingRoute } from '../apps/diagnostics/atlas.ts';

const start = Simulation.create({ size: MASSIVE, seed: 42, populationLimit: 512 }).snapshot();
const { ids, byId } = geography(start.grid.terrain);
const teleport = (id, tile) => ({ type: 'teleport', id, tile });

test('Massive has five separate continents, twelve islands and four mixed founding groups', () => {
  assert.equal(start.grid.terrain.length, 2048 * 2048);
  assert.equal(byId.size, 17);
  assert.equal(start.agents.length, 100);
  assert.equal(oceans.length, 4);
  for (const { x, y } of oceans) assert.equal(ids[y * MASSIVE + x], 0);
  for (const [i, region] of [...continents, ...islands].entries()) {
    const id = ids[anchor(region)];
    assert.equal(byId.get(id)?.name, region.name);
    assert.equal(byId.get(id).continent, i < 5);
    const people = start.agents.filter(a => ids[a.tile] === id);
    assert.equal(people.length, i < 4 ? 25 : 0, region.name);
    if (people.length) assert.equal(new Set(people.map(a => a.sex)).size, 2);
  }
});

test('land routes cannot wrap at map edges or cross diagonal corners', () => {
  const land = new Uint8Array(49);
  for (const tile of [8, 16, 13, 14]) land[tile] = 2;
  const { ids } = landIndex(land, 7);
  assert.notEqual(ids[8], ids[16]);
  assert.notEqual(ids[13], ids[14]);
  assert.equal(walkingRoute(land, 7, 8, 16), null);
  land[9] = 2;
  assert.deepEqual(walkingRoute(land, 7, 8, 16), [9, 16]);
});

test('direct orders, teleport, free will and saved games respect the ocean', async () => {
  const game = Simulation.restore(start);
  const first = start.agents[0].tile;
  const coast = ids.findIndex((id, t) => id === ids[first] && ids[t - MASSIVE] === 0);
  const island = anchor(islands[0]);
  game.intervene({ type: 'world', action: 'knowledge' });
  for (const tile of [island, anchor(continents[1])]) {
    assert.throws(() => game.intervene(teleport(1, tile)), /boat/i);
    assert.equal(game.inspect(1).tile, first);
  }
  game.intervene(teleport(1, coast));
  game.intervene({ type: 'person', id: 1, action: 'possess' });
  assert.throws(() => game.intervene({ type: 'order', id: 1, action: 'north' }), /water/i);
  assert.equal(game.tick, 0);
  assert.equal(game.inspect(1).tile, coast);
  game.intervene({ type: 'person', id: 1, action: 'release' });
  game.intervene({ type: 'create', id: 101, sex: 'female', tile: island });
  assert.throws(() => game.intervene(teleport(101, anchor(islands[1]))), /boat/i);
  const origins = [...start.agents.map(a => ids[a.tile]), ids[island]];
  for (let hour = 1; hour <= 120; hour++) {
    game.step();
    if (hour % 12 === 0) origins.forEach((origin, i) => assert.equal(ids[game.inspect(i+1).tile], origin));
  }
  const state = game.snapshot();
  const text = await encodeSave(state);
  assert.ok(Buffer.byteLength(text) < 16 * 1024 * 1024);
  const save = JSON.parse(text);
  assert.deepEqual(save.versions, PLANET_VERSIONS);
  const loaded = await decodeSave(text);
  assert.equal(await stateDigest(loaded), save.digest);
  assert.equal(await stateDigest(Simulation.replay(loaded).snapshot()), save.digest);
  assert.throws(() => Simulation.restore(loaded).intervene(teleport(1, island)), /boat/i);
  save.payload.agents[0].name = 'Altered';
  await assert.rejects(decodeSave(JSON.stringify(save)), /digest/i);
});

test('cutting and restoring a land bridge updates access immediately', () => {
  const game = Simulation.restore(start);
  const t = 100 * MASSIVE + 1000;
  game.intervene({ type: 'paint', brush: 'plains', radius: 0, tiles: [t, t+1, t+2] });
  game.intervene({ type: 'create', id: 101, sex: 'male', tile: t });
  game.intervene({ type: 'paint', brush: 'ocean', radius: 0, tiles: [t+1] }, true);
  assert.throws(() => game.intervene(teleport(101, t+2)), /boat/i);
  game.undo();
  game.intervene(teleport(101, t+2));
  assert.equal(game.inspect(101).tile, t+2);
});
