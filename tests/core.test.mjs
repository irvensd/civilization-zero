import test from 'node:test';
import assert from 'node:assert/strict';
import { Simulation } from '../packages/sim-core/simulation.ts';
import { nextRandom } from '../packages/sim-core/random.ts';
import { neighbors, tileDistance } from '../packages/sim-core/spatial.ts';
import { firstStep } from '../packages/sim-core/policy.ts';
import { decodeSave, encodeSave, stateDigest } from '../packages/sim-format/checkpoint.ts';
import { CAUSES, FOUNDERS, seasonAt, woodCapacity, gameCapacity } from '../packages/sim-core/model.ts';

const run = (sim, ticks) => {
  const events = [];
  for (let i = 0; i < ticks; i++) events.push(...sim.step());
  return events;
};

function assertBalanced(sim, label = '') {
  const { ledger } = sim.snapshot(), { onLand, carried, stored } = sim.summary();
  for (const kind of ['food', 'water']) {
    assert.equal(onLand[kind] + carried[kind] + stored[kind], ledger.initial[kind] + ledger.regrown[kind] + ledger.granted[kind] + ledger.hunted[kind] - ledger.consumed[kind] - ledger.lost[kind], `imbalanced ${kind} ${label}`);
  }
}

test('PRNG algorithm and cardinal neighbor order are stable', () => {
  let state = 1;
  for (const expected of [270369, 67634689, 2647435461]) {
    state = nextRandom(state);
    assert.equal(state, expected);
  }
  assert.deepEqual(neighbors(0, 128), [1, 128]);
  assert.deepEqual(neighbors(128, 128), [0, 129, 256]);
});

test('default and edge seeds produce one connected continent with 100 eligible founders', () => {
  for (const config of [{ seed: 0 }, { seed: 42 }, { seed: 0xffffffff, size: 256 }]) {
    const { agents, grid, config: { size } } = Simulation.create(config).snapshot();
    assert.equal(agents.length, FOUNDERS, 'founder count');
    assert.equal(agents.filter(agent => agent.sex === 'female').length, 50, 'women among founders');
    assert.equal(agents.filter(agent => agent.sex === 'male').length, 50, 'men among founders');
    assert.equal(new Set(agents.map(a => a.tile)).size, FOUNDERS, 'distinct spawn tiles');
    const reached = new Set([agents[0].tile]), queue = [...reached];
    for (let i = 0; i < queue.length; i++) for (const next of neighbors(queue[i], size)) {
      if (grid.terrain[next] && !reached.has(next)) { reached.add(next); queue.push(next); }
    }
    assert.equal(reached.size, grid.terrain.reduce((n, v) => n + Number(v !== 0), 0), 'mainland connectivity');
    for (const agent of agents) {
      assert(reached.has(agent.tile), 'founder on mainland');
      const nearby = new Set([agent.tile]);
      for (let d = 0; d < 3; d++) for (const tile of [...nearby]) {
        for (const next of neighbors(tile, size)) if (grid.terrain[next]) nearby.add(next);
      }
      assert([...nearby].some(tile => grid.food[tile]), 'food near founder');
      assert([...nearby].some(tile => grid.water[tile]), 'water near founder');
    }
  }
  for (const config of [{ seed: -1 }, { seed: NaN }, { size: 129 }, { size: 1024 }, { foodAbundance: 101 }, { other: 1 }]) {
    assert.throws(() => Simulation.create(config), undefined, 'rejects invalid config');
  }
  const big = Simulation.create({ seed: 7, size: 512 });
  assert.equal(big.snapshot().grid.terrain.length, 512 * 512, 'a huge island is 512 squares wide');
  assert.equal(big.summary().living, FOUNDERS, 'the huge island still starts with one hundred people');
});

test('agents use local information, move, gather, consume, rest and conserve stock', () => {
  const sim = Simulation.create({ seed: 42 });
  const actionKinds = new Set();
  let previous = sim.snapshot();
  for (let i = 0; i < 138; i++) {
    sim.step();
    const next = sim.snapshot();
    for (const [j, agent] of next.agents.entries()) {
      assert(agent.memory.length <= 32, 'memory cap');
      if (agent.decision?.tick === next.tick && agent.decision.outcome === 'applied') actionKinds.add(agent.decision.kind);
      const distance = tileDistance(agent.tile, previous.agents[j].tile, next.config.size);
      assert(distance <= 1 && next.grid.terrain[agent.tile], 'one cardinal land step');
      if (distance) assert.equal(agent.decision.kind, 'move', 'moved means a move decision');
    }
    previous = next;
  }
  for (const kind of ['move', 'gather', 'consume', 'rest']) assert(actionKinds.has(kind), `missing ${kind}`);
  assert(previous.ledger.consumed.food && previous.ledger.consumed.water, 'consumed both resources');
  assertBalanced(sim);
});

test('deprivation causes explicit deaths, conserves stock and stays stable after extinction', () => {
  const state = Simulation.create({ replenishment: 0 }).snapshot();
  state.grid.food.fill(0); state.grid.foodCap.fill(0);
  state.grid.water.fill(0); state.grid.waterCap.fill(0);
  state.ledger.initial = { food: 200, water: 200 };
  const sim = Simulation.restore(state);
  const events = run(sim, 400).filter(event => event.kind === 'death');
  assert.equal(events.length, FOUNDERS, 'every founder eventually dies of deprivation');
  assert.equal(new Set(events.map(event => event.agent)).size, FOUNDERS, 'unique deaths');
  assert.equal(sim.summary().living, 0, 'extinction');
  assert(events.every(event => CAUSES.includes(event.cause)), 'known death cause');
  assert(events.every(event => ['hunger', 'thirst', 'multiple'].includes(event.cause)), 'deprivation cause only');
  assertBalanced(sim, 'after extinction');
  assert.deepEqual(run(sim, 10_000), [], 'no events after extinction');
  assert.equal(sim.tick, 10_400, 'tick keeps advancing');
  assertBalanced(sim, 'after long run');
});

test('a single contested stock is not duplicated and priority rotates', () => {
  const seedState = Simulation.create({ seed: 42, replenishment: 0 }).snapshot();
  const sourceTile = seedState.grid.food.findIndex(v => v > 0);
  function contest(tick) {
    const state = structuredClone(seedState);
    state.tick = tick;
    for (const a of state.agents) a.death = { tick: 1, cause: 'thirst' };
    for (const a of state.agents.slice(0, 2)) {
      Object.assign(a, { death: null, tile: sourceTile, food: 0, water: 3, wood: 0, hunger: 500, thirst: 40, fatigue: 0, temper: 0, sick: 0, severity: 0 });
    }
    state.grid.food[sourceTile] = 1;
    state.grid.game[sourceTile] = 0;
    const sim = Simulation.restore(state);
    const events = sim.step();
    assert.equal(events.filter(e => e.kind === 'resource-depleted').length, 1, 'one depletion event');
    assert.equal(sim.inspect(1).food + sim.inspect(2).food, 1, 'one unit gathered in total');
    return sim.inspect(1).food === 1 ? 1 : 2;
  }
  assert.equal(contest(2), 1, 'first rotation winner');
  assert.equal(contest(3), 2, 'second rotation winner');
});

test('repeated worlds and resumed portable checkpoints produce identical state and events', async () => {
  for (const seed of [0, 42, 0xffffffff]) {
    const a = Simulation.create({ seed }), b = Simulation.create({ seed });
    assert.deepEqual(run(a, 67), run(b, 67), `same seed ${seed} replays`);
    const saved = await encodeSave(b.snapshot());
    const decoded = await decodeSave(saved);
    assert.equal(await stateDigest(a.snapshot()), await stateDigest(decoded), `checkpoint matches run ${seed}`);
    const resumed = Simulation.restore(decoded);
    assert.deepEqual(run(a, 83), run(resumed, 83), `resumed run ${seed}`);
    assert.equal(await stateDigest(a.snapshot()), await stateDigest(resumed.snapshot()), `resumed digest ${seed}`);
    assertBalanced(resumed, `seed ${seed}`);
  }
});

test('checkpoint rejects tampering and incompatible rules; keyed field order is irrelevant', async () => {
  const sim = Simulation.create();
  const decoded = JSON.parse(await encodeSave(sim.snapshot()));
  const keys = Object.keys(decoded.payload.config).reverse();
  decoded.payload.config = Object.fromEntries(keys.map(key => [key, decoded.payload.config[key]]));
  assert.equal(await stateDigest(await decodeSave(JSON.stringify(decoded))), decoded.digest, 'field order does not matter');
  const altered = structuredClone(decoded);
  altered.payload.agents[0].name = 'tampered';
  await assert.rejects(decodeSave(JSON.stringify(altered)), /digest mismatch/, 'rejects tampered name');
  const imbalance = structuredClone(decoded);
  imbalance.payload.ledger.consumed.food++;
  await assert.rejects(decodeSave(JSON.stringify(imbalance)), /Imbalanced food/, 'rejects ledger imbalance');
  const stall = structuredClone(decoded);
  stall.payload.businesses.push({ id: 1, owner: 1, tile: stall.payload.agents[0].tile, good: 'food', stock: { food: 0, water: 0 }, founded: 1, closed: null, trades: 0, lastTrade: 1 });
  await assert.rejects(decodeSave(JSON.stringify(stall)), /founded tick|Invalid business|digest mismatch/, 'rejects a stall outside a shelter');
  decoded.versions.rules++;
  await assert.rejects(decodeSave(JSON.stringify(decoded)), /rules version/, 'rejects incompatible rules');
});


test('a god changes the land and leaves signs without changing any mind', () => {
  const sim = Simulation.create({ seed: 42, replenishment: 0 });
  run(sim, 300);
  const state = sim.snapshot();
  const tile = state.grid.terrain.findIndex((land, cell) => land && state.grid.waterCap[cell] > 0 && state.grid.water[cell] < state.grid.waterCap[cell]);
  assert(tile >= 0, 'the fixture needs dry land');
  const water = sim.summary().onLand.water;
  const people = state.agents.map(agent => [agent.id, agent.religion, agent.partners.slice(), agent.decision]);
  const events = sim.act('rain', tile);
  assert.equal(events.length, 1, 'one sign is recorded');
  assert.equal(events[0].kind, 'sign', 'the act is a sign');
  assert.equal(events[0].power, 'rain', 'the sign is rain');
  const after = sim.snapshot();
  assert(after.ledger.granted.water > 0, 'rain is an explicit gift, not hidden stock');
  assert(sim.summary().onLand.water > water, 'the land holds more water');
  assert.equal(sim.summary().nextSign, sim.tick + 7 * 24, 'another sign waits a week');
  assert.deepEqual(sim.act('bounty', tile), [], 'the island is quiet during the cooldown');
  assert.deepEqual(after.agents.map(agent => [agent.id, agent.religion, agent.partners, agent.decision]), people, 'nobody is made to believe or choose anything');
  assertBalanced(sim, 'after rain');
});

test('a blight is a recorded loss and an omen changes no stock', () => {
  const sim = Simulation.create({ seed: 42, replenishment: 0 });
  const state = sim.snapshot();
  const tile = state.grid.terrain.findIndex((land, cell) => land && state.grid.food[cell] > 0);
  const food = sim.summary().onLand.food;
  sim.act('blight', tile);
  assert(sim.snapshot().ledger.lost.food > 0, 'the blight is recorded as a loss');
  assert(sim.summary().onLand.food < food, 'food is really gone');
  assertBalanced(sim, 'after blight');
  const fresh = Simulation.create({ seed: 42, replenishment: 0 });
  const land = fresh.snapshot().grid.terrain.findIndex(Boolean);
  fresh.act('omen', land);
  const omen = fresh.snapshot();
  assert.equal(omen.signs.length, 1, 'the sign is remembered');
  assert.equal(omen.signs[0].tile, land, 'the sign is where it was placed');
  assert.equal(omen.ledger.granted.food + omen.ledger.granted.water, 0, 'an omen moves no stock');
  assertBalanced(fresh, 'after omen');
});

test('a sign in the sky helps a quiet mind make up a faith', () => {
  function fixture(signed) {
    const state = Simulation.create({ seed: 42, replenishment: 0 }).snapshot();
    state.tick = 14;
    const tile = state.grid.terrain.findIndex((land, cell) => land && neighbors(cell, state.config.size).filter(next => state.grid.terrain[next]).length >= 3);
    for (const agent of state.agents) Object.assign(agent, { death: null, health: 1000, hunger: 0, thirst: 0, fatigue: 900,
      tile, home: tile, religion: null, curiosity: 0, genius: 0, food: 2, water: 2, memory: [], decision: null });
    state.agents.length = 4;
    state.shelters.push({ tile, wood: 4, builders: [1, 2], completed: 1 });
    state.religions = [];
    Object.assign(state.agents[0], { curiosity: 50, genius: 80 });
    state.signs = signed ? [{ tile, tick: 13 }] : [];
    return state;
  }
  const quiet = Simulation.restore(fixture(false));
  assert.equal(quiet.step().filter(event => event.kind === 'religion-founded').length, 0, 'without a sign nobody wonders');
  const wondered = Simulation.restore(fixture(true));
  const founded = wondered.step().find(event => event.kind === 'religion-founded');
  assert(founded, 'a sign nearby moved a quiet mind');
  assert.equal(founded.agent, 1, 'the person who wondered made it up');
});

test('a run with signs replays exactly and survives a checkpoint', async () => {
  const sim = Simulation.create({ seed: 42 });
  run(sim, 300);
  const wet = sim.snapshot();
  const dry = wet.grid.terrain.findIndex((land, cell) => land && wet.grid.waterCap[cell] > 0 && wet.grid.water[cell] < wet.grid.waterCap[cell]);
  assert(dry >= 0, 'the fixture needs dry land');
  assert.equal(sim.act('rain', dry).length, 1, 'rain fell');
  run(sim, 200);
  const high = sim.snapshot().grid.terrain.findIndex(Boolean);
  assert.equal(sim.act('omen', high).length, 1, 'a sign appeared');
  run(sim, 60);
  const saved = sim.snapshot();
  const replayed = Simulation.replay(saved);
  assert.equal(await stateDigest(replayed.snapshot()), await stateDigest(saved), 'replay without the signs diverged');
  const restored = Simulation.restore(await decodeSave(await encodeSave(saved)));
  assert.equal(await stateDigest(restored.snapshot()), await stateDigest(saved), 'the checkpoint lost the signs');
  assert.deepEqual(run(restored, 50), run(replayed, 50), 'continuing after a sign diverged');
});

test('a checkpoint refuses a sign on water or out of order', async () => {
  const sim = Simulation.create({ seed: 42 });
  run(sim, 300);
  const state = sim.snapshot();
  const wet = state.grid.terrain.findIndex((land, cell) => land && state.grid.waterCap[cell] > 0 && state.grid.water[cell] < state.grid.waterCap[cell]);
  assert(wet >= 0, 'the fixture needs dry land');
  sim.act('rain', wet);
  const decoded = JSON.parse(await encodeSave(sim.snapshot()));
  const ocean = state.grid.terrain.findIndex(land => !land);
  const wetted = structuredClone(decoded);
  wetted.payload.divine[0].tile = ocean;
  await assert.rejects(decodeSave(JSON.stringify(wetted)), /(Invalid divine act|digest mismatch)/, 'rejects a sign on water');
  const backwards = JSON.parse(await encodeSave(sim.snapshot()));
  backwards.payload.divine.push({ tick: 1, power: 'omen', tile: 0 });
  await assert.rejects(decodeSave(JSON.stringify(backwards)), /(Invalid divine act|digest mismatch)/, 'rejects a sign out of order');
});


test('the chronicle keeps a readable, ordered history', () => {
  const sim = Simulation.create({ seed: 42 });
  run(sim, 3000);
  const { chronicle } = sim.snapshot();
  assert(chronicle.length > 200, 'the chronicle recorded events');
  assert(chronicle.length <= 1200, 'the chronicle is bounded');
  assert(chronicle.every((event, i) => i === 0 || chronicle[i - 1].seq < event.seq), 'events are in order');
  assert(chronicle.every(event => event.tick <= sim.tick), 'no future events');
  assert(chronicle.some(event => event.kind === 'birth'), 'the first birth is kept');
  assert(chronicle.some(event => event.kind === 'resource-discovered'), 'the first discovery is kept');
  assert(chronicle[chronicle.length - 1].tick >= 2990, 'the newest events are kept');
});

test('each adult writes a plan for the day and it lapses', () => {
  const sim = Simulation.create({ seed: 42 });
  run(sim, 6);
  const first = sim.inspect(1);
  assert(first.plan, 'an adult had no plan for the day');
  assert(['store-food', 'store-water', 'build', 'family', 'trade', 'wander'].includes(first.plan.kind), 'the plan is a known kind');
  assert.equal(first.plan.until, 30, 'the plan lasts until the next dawn');
  run(sim, 24);
  assert.equal(sim.inspect(1).plan.until, 54, 'the plan lapsed and a new one was written');
});

test('a sign can be walked toward from afar, but unknown ground cannot', () => {
  const state = Simulation.create({ seed: 42 }).snapshot();
  const agent = structuredClone(state.agents[0]);
  agent.memory = [];
  const size = state.config.size, sighted = (tile) => state.grid.terrain[tile] !== 0;
  const queue = [{ tile: agent.tile, distance: 0 }], seen = new Set([agent.tile]);
  let target = -1;
  for (let i = 0; i < queue.length && target < 0; i++) for (const next of neighbors(queue[i].tile, size)) {
    if (!sighted(next) || seen.has(next)) continue;
    seen.add(next);
    queue.push({ tile: next, distance: queue[i].distance + 1 });
    if (queue[i].distance + 1 === 3) { target = next; break; }
  }
  assert(target >= 0, 'the fixture needs land three steps away');
  assert.equal(firstStep(agent, target, size, state.tick), null, 'an unknown place cannot be walked to');
  const step = firstStep(agent, target, size, state.tick, sighted);
  assert(step !== null, 'a visible sign can be walked toward');
  assert.equal(tileDistance(step, target, size), 2, 'the step moves toward the sign');
  assert(sighted(step), 'the step is on land');
});


function assertGame(sim, label = '') {
  const { grid, ledger } = sim.snapshot();
  assert.equal(grid.game.reduce((sum, units) => sum + units, 0),
    ledger.game.initial + ledger.game.regrown - ledger.gameHunted - ledger.game.lost, `imbalanced game ${label}`);
}

test('the seasons follow the year', () => {
  assert.equal(seasonAt(0), 'spring');
  assert.equal(seasonAt(90 * 24), 'spring');
  assert.equal(seasonAt(91 * 24), 'summer');
  assert.equal(seasonAt(182 * 24), 'autumn');
  assert.equal(seasonAt(273 * 24), 'winter');
  assert.equal(seasonAt(364 * 24), 'winter');
  assert.equal(seasonAt(365 * 24), 'spring');
});

test('winter stops fresh water and the wood regrows only in the growing seasons', () => {
  function quietWorld(tick) {
    const state = Simulation.create({ seed: 42 }).snapshot();
    state.tick = tick;
    for (const agent of state.agents) Object.assign(agent, { death: { tick: 1, cause: 'thirst' }, health: 0, hunger: 0, thirst: 0 });
    return state;
  }
  const wet = Simulation.create({ seed: 42 }).snapshot();
  const waterTile = wet.grid.terrain.findIndex((land, cell) => wet.grid.waterCap[cell] > 2 && wet.grid.terrain[cell] !== 1);
  const spring = quietWorld(1);
  spring.grid.water[waterTile] = spring.grid.waterCap[waterTile] - 1;
  const springRun = Simulation.restore(spring);
  run(springRun, 24);
  assert(springRun.snapshot().grid.water[waterTile] > spring.grid.water[waterTile], 'fresh water did not refill in spring');
  const winter = quietWorld(273 * 24);
  winter.grid.water[waterTile] = winter.grid.waterCap[waterTile] - 1;
  const winterRun = Simulation.restore(winter);
  run(winterRun, 24);
  assert.equal(winterRun.snapshot().grid.water[waterTile], winter.grid.water[waterTile], 'fresh water refilled in winter');

  const forest = wet.grid.terrain.findIndex(land => land === 3);
  const wood = quietWorld((240 - ((forest + 1) % 240)) % 240);
  assert.equal(seasonAt(wood.tick + 1), 'spring');
  wood.grid.wood[forest] = woodCapacity(3) - 1;
  const woodRun = Simulation.restore(wood);
  const before = woodRun.snapshot().grid.wood[forest];
  woodRun.step();
  assert.equal(woodRun.snapshot().grid.wood[forest], before + 1, 'forests did not regrow wood');
  assert.equal(woodRun.snapshot().ledger.woodRegrown, 1, 'regrown wood is recorded');
});

test('walking wears paths and people hunt when the ground is bare', () => {
  const world = Simulation.create({ seed: 42, replenishment: 0 });
  run(world, 240);
  const state = world.snapshot();
  assert(state.grid.paths.some(wear => wear > 0), 'nobody wore a path in ten days');
  assert(state.grid.soil.some(level => level > 0), 'hard gathering never tired the soil');
  assertGame(world, 'after ten days');

  function bare(tile) {
    const fixture = Simulation.create({ seed: 42, replenishment: 0 }).snapshot();
    fixture.tick = 101;
    for (const agent of fixture.agents) Object.assign(agent, { death: { tick: 1, cause: 'thirst' }, health: 0, hunger: 0, thirst: 0, food: 0, water: 0 });
    Object.assign(fixture.agents[0], { death: null, health: 1000, tile, hunger: 700, thirst: 0, food: 0, water: 2, fatigue: 0, memory: [] });
    fixture.grid.food[tile] = 0;
    fixture.grid.game[tile] = 2;
    return fixture;
  }
  const herd = state.grid.game.findIndex((units, cell) => units >= 2 && state.grid.terrain[cell] === 3);
  assert(herd >= 0, 'the fixture needs a herd');
  const sim = Simulation.restore(bare(herd));
  const events = sim.step();
  assert.equal(sim.inspect(1).food, 1, 'a hungry adult found nothing on bare ground and did not hunt');
  assert.equal(sim.snapshot().grid.game[herd], 1, 'the herd lost one animal');
  assert.equal(sim.snapshot().ledger.hunted.food, 1, 'hunted food is recorded as a source');
  assert.equal(sim.snapshot().ledger.gameHunted, 1, 'the animal is accounted for');
  assertGame(sim, 'after hunting');
  assert.equal(events.filter(event => event.kind === 'resource-depleted').length, 0, 'bare ground is not an empty stock');
});


test('rain enriches even a full tile and is reported', () => {
  const sim = Simulation.create({ seed: 42 });
  const state = sim.snapshot();
  const full = state.grid.terrain.findIndex((land, cell) => land && state.grid.waterCap[cell] > 1 &&
    state.grid.waterCap[cell] < 18 && state.grid.water[cell] === state.grid.waterCap[cell]);
  assert(full >= 0, 'the fixture needs full fresh water');
  const cap = state.grid.waterCap[full], water = sim.summary().onLand.water;
  const events = sim.act('rain', full);
  assert.equal(events[0].power, 'rain', 'rain is reported');
  assert(events[0].water > 0, 'rain did nothing on a full tile');
  assert(sim.summary().onLand.water > water, 'no water was added');
  assert(sim.snapshot().ledger.granted.water > 0, 'the gift was not recorded');
  assert(sim.snapshot().grid.waterCap[full] > cap, 'the land kept no room for the rain');
  assertBalanced(sim, 'after rain on a full tile');
});
