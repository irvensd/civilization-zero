import test from 'node:test';
import assert from 'node:assert/strict';
import { Simulation } from '../packages/sim-core/simulation.ts';
import { decodeSave, encodeSave, stateDigest } from '../packages/sim-format/checkpoint.ts';
import { handOver, marketIndex, marketAction, tidyBusinesses } from '../packages/sim-core/economy.ts';
import { ageAt, ADULT_AGE, HOURS_PER_DAY } from '../packages/sim-core/model.ts';
import { neighbors, tileDistance } from '../packages/sim-core/spatial.ts';

/** A quiet world: everyone dead except the people requested. Ground stock is left intact. */
function bare(tick = 101) {
  const state = Simulation.create({ seed: 42, replenishment: 0 }).snapshot();
  state.tick = tick;
  const tile = state.grid.terrain.findIndex((land, cell) =>
    land && neighbors(cell, state.config.size).filter(next => state.grid.terrain[next]).length >= 3);
  for (const agent of state.agents) Object.assign(agent, { tile, hunger: 0, thirst: 0, fatigue: 0, food: 0, water: 0, wood: 0,
    sick: 0, severity: 0, lastFight: null, grudge: null, decision: null, memory: [], health: 0, death: { tick: 1, cause: 'thirst' } });
  return { state, tile };
}
/** The same, with no ground stock at all: decisions are about people, illness, stalls and households. */
function quiet(tick = 101) {
  const result = bare(tick);
  result.state.grid.food.fill(0);
  result.state.grid.water.fill(0);
  return result;
}
/** Keep exactly `count` adults alive, all on the given tile. */
function alive(state, tile, count) {
  for (let i = 0; i < count; i++) Object.assign(state.agents[i], { tile, death: null, health: 1000 });
}
/** A land tile at least four steps from the given tile. */
function farTile(state, tile) {
  return state.grid.terrain.findIndex((land, cell) => land && tileDistance(cell, tile, state.config.size) > 3);
}

test('shares real inventory with a nearby person and creates nothing', () => {
  const { state, tile } = quiet();
  alive(state, tile, 2);
  const [a, b] = state.agents;
  Object.assign(a, { water: 3, thirst: 0 });
  Object.assign(b, { water: 0, thirst: 850 });
  const before = a.water + b.water;
  const sim = Simulation.restore(state);
  const share = sim.step().find(event => event.kind === 'shared');
  assert.equal(share?.recipient, 2, 'shared with the thirsty neighbor');
  assert.equal(share?.resource, 'water', 'shared water');
  assert.equal(sim.inspect(1).water + sim.inspect(2).water, before, 'sharing creates nothing');
});

test('a desperate adult may fight, both sides are hurt and supplies are conserved', () => {
  const { state, tile } = quiet();
  alive(state, tile, 2);
  const [a, b] = state.agents;
  Object.assign(a, { temper: 100, thirst: 700, water: 0, health: 1000 });
  Object.assign(b, { temper: 0, thirst: 0, water: 3, health: 1000 });
  const before = a.water + b.water;
  const sim = Simulation.restore(state);
  const fight = sim.step().find(event => event.kind === 'fight');
  assert(fight, 'a desperate adult attacked');
  assert.equal(fight.target, 2, 'attacked the neighbor with water');
  assert([1, 2].includes(fight.winner), 'a participant won');
  assert.equal(sim.inspect(1).water + sim.inspect(2).water, before, 'fighting creates nothing');
  assert(sim.inspect(fight.winner).health < 1000, 'the winner is hurt too');
  assert.equal(sim.inspect(2).grudge, 1, 'the robbed person remembers the attacker');
});

test('a quick-tempered adult with plenty does not start a fight', () => {
  const { state, tile } = quiet();
  alive(state, tile, 2);
  Object.assign(state.agents[0], { temper: 100, thirst: 0, water: 3, health: 1000 });
  Object.assign(state.agents[1], { water: 3, thirst: 0 });
  const events = Simulation.restore(state).step();
  assert.equal(events.filter(event => event.kind === 'fight').length, 0, 'no fight without a reason');
});

test('illness is a recorded cause of death and ends with it', () => {
  const { state, tile } = quiet();
  alive(state, tile, 1);
  Object.assign(state.agents[0], { sick: 60, severity: 8, health: 20 });
  const sim = Simulation.restore(state);
  const events = [];
  for (let i = 0; i < 12; i++) events.push(...sim.step());
  const death = events.find(event => event.kind === 'death');
  assert.equal(death?.cause, 'illness', 'illness is a recorded cause of death');
  assert.equal(sim.inspect(1).sick, 0, 'the illness ended with death');
});

test('recovering from illness restores health over time', () => {
  const { state, tile } = quiet();
  alive(state, tile, 1);
  Object.assign(state.agents[0], { sick: 1, severity: 1, health: 700 });
  const sim = Simulation.restore(state);
  for (let i = 0; i < 20; i++) sim.step();
  assert.equal(sim.inspect(1).sick, 0, 'the illness passes');
  assert(sim.inspect(1).health > 700, 'rest and time restore health');
});

test('people do fall ill on the default island', () => {
  const sim = Simulation.create({ seed: 42 });
  let ill = 0;
  for (let i = 0; i < 2 * 365 * HOURS_PER_DAY; i++) ill += sim.step().filter(event => event.kind === 'fell-ill').length;
  assert(ill > 0, 'nobody fell ill in two years');
});

/** A completed shelter with one enterprising resident and three neighbors. */
function market(tick = 17 * HOURS_PER_DAY + 17) {
  const { state, tile } = quiet(tick);
  alive(state, tile, 4);
  state.shelters.push({ tile, wood: 4, builders: [1, 2], completed: 1 });
  const [a, b] = state.agents;
  Object.assign(a, { home: tile, food: 4, water: 4, thrift: 100, curiosity: 100, fatigue: 900 });
  for (const person of state.agents.slice(1, 4)) Object.assign(person, { food: 1, water: 2, home: null, fatigue: 900 });
  return { state, tile, a, b };
}

test('a healthy adult opens a stall with real stock and customers can buy', () => {
  const { state } = market();
  const sim = Simulation.restore(state);
  const opened = sim.step().find(event => event.kind === 'business-opened');
  assert(opened, 'no stall opened despite a shelter, an adult and customers');
  const good = opened.good, pay = good === 'food' ? 'water' : 'food';
  const stock = sim.snapshot().businesses[0].stock;
  assert.deepEqual(stock, { [good]: 3, [pay]: 0 }, `stock left the owner pack; saw ${JSON.stringify(stock)} for ${good}`);
  assert.equal(sim.summary().businesses, 1, 'one stall open');
  const trading = sim.snapshot();
  Object.assign(trading.agents[1], { food: 0, water: 2, hunger: 700, thirst: 0, fatigue: 0 });
  const buyer = Simulation.restore(trading);
  const trade = buyer.step().find(event => event.kind === 'trade');
  assert.equal(trade?.resource, good, 'bought the stall good');
  const after = buyer.snapshot().businesses[0];
  assert.equal(after.stock[good], 2, 'stall stock falls by the goods sold');
  assert.equal(after.stock[pay], 1, 'the payment reaches the stall as stock');
  assert.equal(buyer.inspect(2)[good], 1, 'the buyer gained one unit');
  assert.equal(buyer.inspect(2)[pay], 1, 'the buyer paid one unit');
});

test('an unguarded stall can be robbed, but a guarded one cannot', () => {
  const { state, tile } = quiet();
  alive(state, tile, 2);
  const [owner, thief] = state.agents;
  state.shelters.push({ tile, wood: 4, builders: [1, 2], completed: 1 });
  Object.assign(owner, { home: tile, food: 2, water: 2 });
  Object.assign(thief, { temper: 100, food: 0, water: 0, hunger: 700, fatigue: 0 });
  state.businesses.push({ id: 1, owner: 1, tile, good: 'food', stock: { food: 2, water: 0 }, founded: 1, closed: null, trades: 0, lastTrade: 101 });
  const choice = { kind: 'steal', reason: 'desperation', score: 1, tile, resource: 'food', target: 1 };
  const guarded = structuredClone(state);
  Object.assign(guarded.agents[0], { tile: neighbors(tile, state.config.size)[0] });
  assert.equal(marketAction(guarded, guarded.agents[1], choice, 102, () => {}), false, 'a guarded stall cannot be robbed');
  Object.assign(state.agents[0], { tile: farTile(state, tile) });
  const sim = Simulation.restore(state);
  const theft = sim.step().find(event => event.kind === 'theft');
  assert(theft, `no theft; thief decided ${JSON.stringify(sim.inspect(2).decision)} with ${JSON.stringify(sim.snapshot().businesses[0])}`);
  assert.equal(theft.owner, 1, 'robbed the stall of Person 1');
  assert.equal(sim.inspect(2).food, 1, 'the thief gained the stolen unit');
});

test('a stall passes to a partner and closes after a month without trade', () => {
  const { state, tile } = market();
  state.businesses.push({ id: 1, owner: 1, tile, good: 'water', stock: { food: 0, water: 2 }, founded: 1, closed: null, trades: 1, lastTrade: 1 });
  Object.assign(state.agents[0], { partners: [2], pairedAt: 1, home: tile, food: 0, water: 0, wood: 0 });
  Object.assign(state.agents[1], { partners: [1], pairedAt: 1, home: tile, food: 0, water: 2 });
  const events = [];
  handOver(state, state.agents[0], 2, 100, event => events.push(event));
  assert.equal(state.businesses[0].owner, 2, 'the partner took over the stall');
  assert.equal(events[0]?.kind, 'business-inherited', 'inheritance is recorded');
  const closedAt = 18 + 30 * HOURS_PER_DAY;
  const closed = [];
  tidyBusinesses(state, closedAt, event => closed.push(event));
  assert.equal(state.businesses[0].closed, closedAt, 'an idle stall closes');
  assert.equal(closed[0]?.why, 'no-customers', 'closure records the reason');
  assert.equal(state.businesses[0].stock.water, 0, 'stock is returned or lost, not duplicated');
  assert.equal(state.agents[1].water, 4, 'a living owner gets its stock back');
});

test('a stall withdraws only for its owner and only in person', () => {
  const { state, tile } = market();
  Object.assign(state.agents[0], { water: 0, food: 2 });
  state.businesses.push({ id: 1, owner: 1, tile, good: 'food', stock: { food: 2, water: 3 }, founded: 1, closed: null, trades: 1, lastTrade: 1 });
  const index = marketIndex(state.businesses);
  const take = { kind: 'withdraw', reason: 'business', score: 1, tile, resource: 'food', target: 1 };
  const stranger = structuredClone(state.agents[1]);
  Object.assign(stranger, { tile, food: 0, water: 0 });
  assert.equal(marketAction(state, stranger, take, 2, () => {}), false, 'strangers cannot withdraw');
  assert.equal(marketAction(state, state.agents[0], take, 2, () => {}), true, 'the owner can withdraw');
  assert.equal(state.businesses[0].stock.water, 2, 'withdrawal moves stock');
  assert.equal(state.agents[0].water, 1, 'the owner received the withdrawn unit');
  assert.equal(index.get(tile)?.length, 1, 'the market index finds the stall');
});

test('two supplied adults at a shelter form a household', () => {
  const { state, tile } = market(47);
  Object.assign(state.agents[0], { food: 4, water: 4, health: 1000, hunger: 0, thirst: 0, openness: 100, sex: 'female' });
  Object.assign(state.agents[1], { tile, food: 4, water: 4, health: 1000, hunger: 0, thirst: 0, openness: 100, sex: 'male' });
  const sim = Simulation.restore(state);
  const formed = sim.step().find(event => event.kind === 'family-formed');
  assert(formed, 'two supplied adults at a shelter did not form a household');
  assert.deepEqual(sim.inspect(1).partners, [2], 'both partners are recorded');
  assert.equal(sim.summary().births, 0, 'a household does not create a child immediately');
});

test('a checkpoint with families, stalls and illness round-trips exactly', async () => {
  const { decodeSave, encodeSave, stateDigest } = await import('../packages/sim-format/checkpoint.ts');
  const sim = Simulation.create({ seed: 42 });
  for (let i = 0; i < 2 * 365 * HOURS_PER_DAY; i++) sim.step();
  const saved = await decodeSave(await encodeSave(sim.snapshot()));
  const resumed = Simulation.restore(saved);
  for (let i = 0; i < 120; i++) assert.deepEqual(sim.step(), resumed.step(), 'resumed run diverged');
  assert.equal(await stateDigest(sim.snapshot()), await stateDigest(resumed.snapshot()), 'digests differ');
  assert.equal(ageAt(sim.inspect(1), sim.tick) >= ADULT_AGE, true, 'founders start as adults');
});


test('founders are fifty women and fifty men', () => {
  const sim = Simulation.create({ seed: 42 });
  const { summary } = { summary: sim.summary() };
  const agents = sim.snapshot().agents;
  assert.equal(summary.females, 50, 'women among the founders');
  assert.equal(summary.males, 50, 'men among the founders');
  assert(agents.every(agent => agent.sex === 'female' || agent.sex === 'male'), 'every person has a sex');
});

test('partners are taken by consent and a woman may have more than one', () => {
  const { state, tile } = quiet(23);
  alive(state, tile, 3);
  state.shelters.push({ tile, wood: 4, builders: [1, 2], completed: 1 });
  const [woman, first, second] = state.agents;
  for (const person of [woman, first, second]) Object.assign(person, { home: tile, food: 3, water: 3, health: 1000, hunger: 0, thirst: 0, openness: 100 });
  woman.sex = 'female'; first.sex = 'male'; second.sex = 'male';
  const sim = Simulation.restore(state);
  sim.step();
  assert.deepEqual(sim.inspect(1).partners, [2, 3], 'one woman, two consenting partners');
  sim.step();
  assert.deepEqual(sim.inspect(1).partners, [2, 3], 'partners are not duplicated on later days');
  assert.deepEqual(sim.inspect(2).partners, [1], 'partnerships are mutual');
});

test('someone who keeps to one partner refuses another', () => {
  const { state, tile } = quiet(23);
  alive(state, tile, 3);
  state.shelters.push({ tile, wood: 4, builders: [1, 2], completed: 1 });
  const [woman, first, second] = state.agents;
  for (const person of [woman, first, second]) Object.assign(person, { home: tile, food: 3, water: 3, health: 1000, hunger: 0, thirst: 0 });
  woman.sex = 'female'; first.sex = 'male'; second.sex = 'male';
  for (const person of [first, second]) person.openness = 100;
  woman.openness = 0;
  const sim = Simulation.restore(state);
  sim.step();
  assert.equal(sim.inspect(1).partners.length, 1, 'one partner only');
  assert.deepEqual(sim.inspect(1).partners, [2], 'the first man to ask was accepted');
});

test('a household needs a man and a woman to have a child', () => {
  const { state, tile } = quiet(743);
  alive(state, tile, 2);
  state.shelters.push({ tile, wood: 4, builders: [1, 2], completed: 1 });
  const [a, b] = state.agents;
  Object.assign(a, { home: tile, food: 2, water: 2, hunger: 0, thirst: 0, health: 1000, partners: [2], pairedAt: 1 });
  Object.assign(b, { home: tile, food: 2, water: 2, hunger: 0, thirst: 0, health: 1000, partners: [1], pairedAt: 1 });
  a.sex = 'female'; b.sex = 'female';
  const sim = Simulation.restore(state);
  assert.equal(sim.step().filter(event => event.kind === 'birth').length, 0, 'two women cannot have a child');
  state.agents[1].sex = 'male';
  const other = Simulation.restore(state);
  const birth = other.step().find(event => event.kind === 'birth');
  assert(birth, 'a woman and a man with supplies had no child');
  assert.deepEqual(birth.parents, [1, 2], 'the child records both parents');
  assert(['female', 'male'].includes(other.inspect(birth.agent).sex), 'the child has a sex');
});

test('a sharp mind can discover a technology, and tools gather more', () => {
  const { state, tile } = bare(11);
  alive(state, tile, 1);
  state.shelters.push({ tile, wood: 4, builders: [1], completed: 1 });
  Object.assign(state.agents[0], { home: tile, food: 3, water: 3, hunger: 0, thirst: 0, health: 1000, fatigue: 900, genius: 100 });
  const sim = Simulation.restore(state);
  const discovery = sim.step().find(event => event.kind === 'tech-discovered');
  assert(discovery, 'a genius at a finished shelter discovered nothing at noon');
  assert.equal(discovery.tech, 'toolmaking', 'the first discovery is toolmaking');
  assert.deepEqual(sim.snapshot().tech, ['toolmaking'], 'the discovery is kept');
  assert.equal(sim.summary().technologies, 1, 'the technology is counted');
  const stocked = sim.snapshot();
  const cell = stocked.grid.food.findIndex((food, index) => food >= 2 && stocked.grid.terrain[index]);
  assert(cell >= 0, 'the fixture needs ground food');
  Object.assign(stocked.agents[0], { tile: cell, food: 0, water: 2, hunger: 700, thirst: 0, fatigue: 0, memory: [], decision: null });
  const before = stocked.grid.food[cell];
  const gather = Simulation.restore(stocked);
  gather.step();
  assert.equal(gather.inspect(1).food, 2, 'tools let one gathering trip bring back two units');
  assert.equal(gather.snapshot().grid.food[cell], before - 2, 'the extra unit came from the land, not from nothing');
});

test('a big settlement chooses a leader and a rule', () => {
  const { state, tile } = quiet(5);
  alive(state, tile, 9);
  state.shelters.push({ tile, wood: 4, builders: [1, 2], completed: 1 });
  for (const person of state.agents.slice(0, 9)) Object.assign(person, { home: tile, food: 3, water: 3, health: 1000, hunger: 0, thirst: 0, fatigue: 900 });
  state.agents[0].genius = 100;
  const sim = Simulation.restore(state);
  const formed = sim.step().find(event => event.kind === 'government-formed');
  assert(formed, 'a settlement of nine residents chose no leader');
  assert.equal(formed.agent, 1, 'the sharpest mind became the leader');
  assert(['provision', 'shelter'].includes(formed.law), 'a known rule is adopted');
  assert.equal(sim.summary().governments, 1, 'the settlement is counted');
  assert(sim.snapshot().grid.claims[tile] === 1, 'the settlement claimed its land');
});


test('the founders bring five faiths and leave some people unaffiliated', () => {
  const sim = Simulation.create({ seed: 42 });
  const { summary } = { summary: sim.summary() };
  const { religions, agents } = sim.snapshot();
  assert.deepEqual(religions.map(religion => religion.name), ['Christianity', 'Islam', 'Hinduism', 'Buddhism', 'Judaism'], 'the founders carry five faiths');
  assert.equal(summary.religions, 5, 'five faiths are counted');
  assert.equal(summary.believers, 85, 'eighty-five founders have a faith');
  assert.equal(agents.filter(agent => agent.religion === null).length, 15, 'fifteen founders hold no faith');
  assert(religions.every(religion => typeof religion.tenet === 'string'), 'every faith asks something of its followers');
});

test('someone may make up a new faith', () => {
  const { state, tile } = quiet(14);
  alive(state, tile, 4);
  state.shelters.push({ tile, wood: 4, builders: [1, 2], completed: 1 });
  state.religions = [];
  for (const person of state.agents.slice(0, 4)) Object.assign(person, { home: tile, religion: null, health: 1000, hunger: 0, thirst: 0, fatigue: 900, food: 1, water: 1 });
  Object.assign(state.agents[0], { curiosity: 100, genius: 100 });
  const sim = Simulation.restore(state);
  const founded = sim.step().find(event => event.kind === 'religion-founded');
  assert(founded, 'a curious founder at a shelter made up no faith');
  assert.equal(founded.agent, 1, 'the curious founder made it up');
  assert(['Sun Path', 'River Covenant', 'Stone Circle', 'Wind Song', 'Harvest Way', 'Mountain Oath', 'Star Choir',
    'Deep Water', 'Ash Garden', 'Long Road', 'First Fire', 'Salt Covenant', 'Moon Well', 'Thunder Drum', 'Green Shoot',
    'Quiet Stone', 'Dawn Chant', 'Rain Keeper', 'Iron Oath', 'Hearth Song', 'Wanderers’ Creed', 'Two Hands', 'Open Bowl',
    'Night Watch'].includes(founded.name), 'the faith has a made-up name');
  assert.deepEqual(sim.inspect(1).religion, founded.religion, 'the founder belongs to the new faith');
  assert.equal(sim.summary().religions, 1, 'the new faith is counted');
});

test('a faith spreads where two of its followers already live', () => {
  const { state, tile } = quiet(14);
  alive(state, tile, 3);
  state.shelters.push({ tile, wood: 4, builders: [1, 2], completed: 1 });
  state.religions = [{ id: 1, name: 'Christianity', kind: 'christian', founder: 1, founded: 0, tenet: 'share' }];
  Object.assign(state.agents[0], { home: tile, religion: 1, curiosity: 0, genius: 0, hunger: 0, thirst: 0, fatigue: 900 });
  Object.assign(state.agents[1], { home: tile, religion: 1, curiosity: 0, genius: 0, hunger: 0, thirst: 0, fatigue: 900 });
  Object.assign(state.agents[2], { home: tile, religion: null, curiosity: 0, genius: 0, hunger: 0, thirst: 0, fatigue: 900 });
  const sim = Simulation.restore(state);
  const converted = sim.step().find(event => event.kind === 'converted');
  assert(converted, 'an unaffiliated resident did not join the faith of the household');
  assert.equal(converted.agent, 3, 'the unaffiliated resident joined');
  assert.equal(converted.religion, 1, 'the household faith was adopted');
  assert.equal(sim.inspect(3).religion, 1, 'the new faith is recorded on the person');
  assert.equal(sim.summary().believers, 3, 'three people now hold a faith');
});

test('a huge island has room to settle', () => {
  const sim = Simulation.create({ size: 256, seed: 42 });
  assert.equal(sim.snapshot().grid.terrain.length, 256 * 256, 'the large island is 256 squares wide');
  assert.equal(sim.summary().living, 100, 'one hundred founders on the larger island');
});


test('a sign can split an existing faith', () => {
  const { state, tile } = quiet(14);
  alive(state, tile, 4);
  state.shelters.push({ tile, wood: 4, builders: [1, 2], completed: 1 });
  state.religions = [{ id: 1, name: 'Christianity', kind: 'christian', founder: 1, founded: 0, tenet: 'share' }];
  state.signs = [{ tile, tick: 13 }];
  for (const person of state.agents.slice(0, 4)) Object.assign(person, { home: tile, religion: 1, hunger: 0, thirst: 0, fatigue: 900, food: 1, water: 1 });
  Object.assign(state.agents[0], { curiosity: 10, genius: 20 });
  Object.assign(state.agents[1], { curiosity: 90, genius: 60 });
  Object.assign(state.agents[2], { curiosity: 20, genius: 20 });
  Object.assign(state.agents[3], { religion: null, curiosity: 0, genius: 0 });
  const sim = Simulation.restore(state);
  const founded = sim.step().find(event => event.kind === 'religion-founded');
  assert(founded, 'a sign did not move a follower to make up a faith of their own');
  assert.equal(founded.from, 1, 'the new faith split from the old one');
  assert.equal(founded.agent, 2, 'the most curious follower split');
  assert.equal(sim.inspect(2).religion, founded.religion, 'the prophet follows the new faith');
  assert.equal(sim.summary().religions, 2, 'the split is counted');
});

test('a settlement gets a name when its government forms', () => {
  const { state, tile } = quiet(5);
  alive(state, tile, 9);
  state.shelters.push({ tile, wood: 4, builders: [1, 2], completed: 1 });
  for (const person of state.agents.slice(0, 9)) Object.assign(person, { home: tile, food: 3, water: 3, health: 1000, hunger: 0, thirst: 0, fatigue: 900 });
  state.agents[0].genius = 100;
  const sim = Simulation.restore(state);
  assert(sim.step().find(event => event.kind === 'government-formed'), 'a settlement chose no leader');
  const gov = sim.snapshot().governments.find(entry => entry.tile === tile);
  assert(gov && typeof gov.name === 'string' && gov.name.length > 0, 'the settlement was not named');
});

test('a world round-trips through a save with settlements, stalls and faiths intact', async () => {
  const sim = Simulation.create({ seed: 42 });
  for (let i = 0; i < 120; i++) sim.step();
  const original = sim.snapshot();
  const restored = await decodeSave(await encodeSave(original));
  const again = Simulation.restore(restored);
  assert.equal(await stateDigest(again.snapshot()), await stateDigest(original), 'a restored world digests identically');
  assert.equal(again.snapshot().governments.length, original.governments.length, 'settlements survive a save');
  assert.equal(again.snapshot().businesses.length, original.businesses.length, 'stalls survive a save');
  assert.equal(again.snapshot().religions.length, original.religions.length, 'faiths survive a save');
});

test('a past day can be read without touching the live world', () => {
  const sim = Simulation.create({ seed: 42 });
  for (let i = 0; i < 120; i++) sim.step();
  const past = sim.history()[0];
  assert.ok(past !== undefined, 'the engine kept no snapshot');
  const view = sim.viewAt(past);
  assert.ok(view, 'a past world could not be read');
  assert.equal(view.tick, past, 'the view is at the chosen tick');
  assert.equal(sim.tick, 120, 'looking back did not change the live world');
  assert.equal(sim.snapshot().tick, 120, 'the live snapshot is still today');
});

test('the island reports who is well supplied', () => {
  const sim = Simulation.create({ seed: 42 });
  const snapshot = sim.snapshot();
  const expected = snapshot.agents.filter(agent => !agent.death && agent.food > 0 && agent.water > 0 &&
    agent.hunger < 400 && agent.thirst < 400).length;
  assert.equal(sim.summary().supplied, expected, 'the supplied count matches the people who are fed and watered');
});

test('a dispatch and a life story are written from recorded events only', async () => {
  const { dispatch, lifeStory } = await import('../apps/diagnostics/narrative.ts');
  const people = Simulation.create({ seed: 42 }).snapshot().agents;
  const events = [
    { kind: 'birth', agent: 1, tile: people[0].tile, parents: [2, 3], generation: 2, tick: 30, seq: 1 },
    { kind: 'family-formed', agent: 1, tile: people[0].tile, partner: 4, tick: 60, seq: 2 },
    { kind: 'shelter-built', agent: 1, tile: people[0].tile, builders: [1, 4], tick: 80, seq: 3 },
    { kind: 'fell-ill', agent: 1, tile: people[0].tile, tick: 90, seq: 4 },
    { kind: 'death', agent: 1, tile: people[0].tile, cause: 'illness', tick: 120, seq: 5 },
  ];
  const week = dispatch(5, people, [], events);
  assert(week.some(line => line.includes('A baby was born')), 'the dispatch counted the birth');
  assert(week.some(line => line.includes('One person died of illness')), 'the dispatch recorded the death and its cause');
  const story = lifeStory(people[0], people, [], events);
  assert.equal(story[0], `${people[0].name} arrived on the island on day 1.`, 'founders are recorded as arriving');
  assert(story.some(line => line.includes('fell ill')), 'the story keeps the illness from the log');
  const dead = { ...people[0], death: { tick: 120, cause: 'illness' } };
  const ending = lifeStory(dead, people, [], events);
  assert.equal(ending[ending.length - 1], `${dead.name} died of illness on day 6.`, 'the story ends with the death');
  assert.equal(dispatch(5, people, [], []).length, 1, 'an empty week says so plainly');
});
