import test from 'node:test';
import assert from 'node:assert/strict';
import { Simulation } from '../packages/sim-core/simulation.ts';
import { HOURS_PER_YEAR } from '../packages/sim-core/model.ts';
import { visitFamilies } from '../packages/sim-core/community.ts';
import { decodeSave, encodeSave, stateDigest } from '../packages/sim-format/checkpoint.ts';
import { sky } from '../apps/diagnostics/landscape.ts';

// Construct a valid late checkpoint without simulating eighteen years in CI.
function household() {
  const state = Simulation.create({ populationLimit: 100 }).snapshot();
  state.tick = 18 * HOURS_PER_YEAR - 1;
  const tile = state.grid.wood.findIndex((wood, t) => wood >= 4 && state.grid.food[t]);
  state.grid.wood[tile] -= 4;
  state.shelters.push({ tile, wood: 4, builders: [1, 2], completed: 1 });
  const decision = { kind: 'rest', reason: 'fatigue', score: 20, tile, resource: null, outcome: 'applied' };
  const death = { tick: 8000, cause: 'illness' };
  for (const a of state.agents) Object.assign(a, { death, tile, health: 0, food: 0, water: 0,
    decision: { ...decision, tick: death.tick } });
  state.ledger.lost.food = state.ledger.lost.water = 196;
  for (let id = 101; id <= 512; id++) {
    state.agents.push({ ...state.agents[0], id, name: 'Person ' + id, born: 744, initialAge: 0,
      parents: id === 512 ? [2, 52] : [1, 51], generation: 2 });
  }
  for (const a of state.agents.slice(-2)) Object.assign(a, {
    sex: a.id === 511 ? 'female' : 'male', death: null, health: 1000, fatigue: 0, hunger: 0, thirst: 0,
    food: 2, water: 2, partners: [1023 - a.id], home: tile, pairedAt: state.tick - 800,
    decision: { ...decision, tick: state.tick },
  });
  return state;
}

test('a third-generation birth past 512 retains archived ancestors, resource knowledge and replay order', async () => {
  const state = household();
  const sim = Simulation.restore(await decodeSave(await encodeSave(state)));
  const birth = sim.step().find(e => e.kind === 'birth');
  assert.equal(birth.agent, 513);
  assert.deepEqual(birth.parents, [511, 512]);
  const child = sim.inspect(513);
  assert.equal(child.generation, 3);
  assert.match(child.name, /^[A-Z][a-z]+ [A-Z][a-z]+$/);
  assert(child.memory.length && child.memory.length <= 4);
  assert(child.memory.every(record => record.visits === 0));
  assert.equal(sim.summary().living, 3);
  assert.equal(sim.summary().atCapacity, false);
  const save = await encodeSave(sim.snapshot());
  const { payload } = JSON.parse(save);
  assert.equal(payload.archive.length, 510);
  assert.equal(payload.agents.length, 3);
  const resumed = Simulation.restore(await decodeSave(save));
  assert.equal(resumed.inspect(1).death.tick, 8000);
  assert.deepEqual(resumed.inspect(512).parents, [2, 52]);
  for (let i = 0; i < 26; i++) assert.deepEqual(sim.step(), resumed.step());
  assert.equal(resumed.inspect(513).decision.tick, resumed.tick);
  assert.equal(await stateDigest(resumed.snapshot()), await stateDigest(sim.snapshot()));
  const bad = JSON.parse(save);
  bad.payload.agents.push(bad.payload.archive.pop());
  await assert.rejects(decodeSave(JSON.stringify(bad)), /archive membership/);
});

test('a full island pauses births until a living slot opens', () => {
  assert.throws(() => Simulation.create({ populationLimit: 99 }), /populationLimit/);
  assert.throws(() => Simulation.create({ populationLimit: 1025 }), /populationLimit/);
  const state = household();
  for (const a of state.agents.slice(0, 98)) Object.assign(a, { death: null, health: 1000, tile: 0 });
  const live = state.agents.filter(a => !a.death);
  const events = [];
  visitFamilies(state, live, state.tick + 1, e => events.push(e));
  assert.equal(state.agents.length, 512);
  live[0].death = { tick: state.tick + 1, cause: 'illness' };
  visitFamilies(state, live, state.tick + 25, e => events.push(e));
  assert.equal(state.agents.length, 513);
  assert.equal(events.filter(e => e.kind === 'birth').length, 1);
});

test('fire permits winter recharge only with replenishment and records every unit', () => {
  const state = Simulation.create().snapshot();
  state.tick = 274 * 24;
  state.tech = ['toolmaking', 'medicine', 'fire'];
  for (const a of state.agents) a.death = { tick: 1, cause: 'illness' };
  const tile = state.grid.water.findIndex(v => v > 0);
  state.grid.water[tile]--;
  for (const replenishment of [0, 100]) {
    state.config.replenishment = replenishment;
    const sim = Simulation.restore(state);
    for (let i = 0; i < 24; i++) sim.step();
    const after = sim.snapshot();
    assert.equal(after.ledger.regrown.water, Number(replenishment > 0));
    assert.equal(after.grid.water[tile], state.grid.water[tile] + after.ledger.regrown.water);
  }
});

test('weather is stable within each half-day and substitutes snow in winter', () => {
  const at = (tick, season) => sky(42, { tick, season });
  for (let tick = 0; tick < 480; tick += 12) {
    const spring = at(tick, 'spring');
    assert.equal(at(tick + 11, 'spring'), spring);
    assert.equal(at(tick, 'winter'), spring === 'Rain' ? 'Snow' : spring);
  }
});
