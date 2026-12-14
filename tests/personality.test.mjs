import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Simulation } from '../packages/sim-core/simulation.ts';
import { BOND_LIMIT, MEMORY_SLOTS, experience, sharingBonus, socialDay, trust } from '../packages/sim-core/personality.ts';
import { decodeSave, encodeSave, stateDigest } from '../packages/sim-format/checkpoint.ts';
import { strongest } from '../apps/diagnostics/relationships.ts';
import { bucket } from '../packages/sim-core/community.ts';
import { conflictOptions } from '../packages/sim-core/conflict.ts';

const aid = { kind: 'shared', agent: 1, recipient: 2, resource: 'food', tile: 0 };
const theft = { kind: 'theft', agent: 1, owner: 2, resource: 'water', business: 1, tile: 0 };

test('a child remembers a gift, learns generosity and later favors the donor', () => {
  const state = Simulation.create().snapshot();
  const [a,b] = state.agents;
  b.initialAge = 0;
  b.social.generosity = 40;
  const before = sharingBonus(b, a);
  experience(state, aid, 1);
  assert.equal(b.social.generosity, 42);
  assert.equal(a.social.reputation, 6);
  assert.equal(trust(b, a.id), 36);
  assert.equal(trust(a, b.id), 12);
  assert(sharingBonus(b, a) > before);
  assert.equal(strongest(state.agents, 1), 2);
});

test('loyalty protects a trusted person from a desperate attack', () => {
  const state = Simulation.create().snapshot();
  const [a,b] = state.agents;
  Object.assign(b, { tile: a.tile, temper: 99, thirst: 700, water: 0 });
  b.social.loyalty = 80;
  const options = () => conflictOptions(state, b, bucket([a,b]), 2);
  assert(options().length);
  experience(state, aid, 1);
  assert.equal(options().length, 0);
  b.social.loyalty = 10;
  assert(options().length);
});

test('rivalry fades faster with forgiveness, and aid can resolve a grudge', () => {
  const state = Simulation.create().snapshot();
  const [,b,c] = state.agents;
  b.social.forgiveness = 100;
  c.social.forgiveness = 0;
  b.grudge = c.grudge = 1;
  experience(state, theft, 1);
  experience(state, { ...theft, owner: 3 }, 1);
  assert.equal(strongest(state.agents, -1), 2);
  for (let i = 1; i <= 10; i++) socialDay(state, [b,c], i * 24 + 18);
  assert.equal(b.grudge, null);
  assert.equal(c.grudge, 1);
  experience(state, { ...aid, recipient: 3 }, 260);
  assert.equal(c.grudge, null);
  assert.equal(c.social.moments[0].kind, 'forgave');
});

test('parental standing is diluted at birth and personal histories stay bounded', () => {
  const state = Simulation.create().snapshot();
  const [a,b,c] = state.agents;
  a.social.reputation = 80;
  b.social.reputation = -40;
  experience(state, { kind: 'birth', agent: 3, parents: [1,2], tile: 0, generation: 2 }, 1);
  assert.equal(c.social.legacy, 5);
  assert.equal(c.social.reputation, 5);
  for (let i = 4; i <= 100; i++) experience(state, { ...aid, recipient: i }, i);
  assert.equal(a.social.reputation, 100);
  assert.equal(a.social.bonds.length, BOND_LIMIT);
  assert.equal(a.social.moments.length, MEMORY_SLOTS);
  assert.equal(a.social.moments[0].id, 100);
});

test('social state survives save, replay, and rewind and rejects impossible trust', async () => {
  const sim = Simulation.create();
  for (let i = 0; i < 60; i++) sim.step();
  const state = sim.snapshot();
  const digest = await stateDigest(state);
  const text = await encodeSave(state);
  assert.equal(await stateDigest(await decodeSave(text)), digest);
  assert.equal(await stateDigest(Simulation.replay(state).snapshot()), digest);
  sim.rewindTo(50);
  for (let i = 50; i < 60; i++) sim.step();
  assert.equal(await stateDigest(sim.snapshot()), digest);
  const parsed = JSON.parse(text);
  parsed.payload.agents.find(a => a.social.bonds.length).social.bonds[0].trust = 101;
  await assert.rejects(decodeSave(JSON.stringify(parsed)), /trust/);
});

test('a checksummed version 10 import enables social rules only after its saved hour', async () => {
  const sim = Simulation.create({ socialAfter: 24 });
  for (let i = 0; i < 24; i++) sim.step();
  const legacy = JSON.parse(await encodeSave(sim.snapshot()));
  delete legacy.payload.config.socialAfter;
  for (const a of legacy.payload.agents) delete a.social;
  legacy.versions.rules = legacy.versions.schema = 10;
  const canonical = JSON.stringify([legacy.versions, legacy.payload], (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
  legacy.digest = createHash('sha256').update(canonical).digest('hex');
  const migrated = Simulation.restore(await decodeSave(JSON.stringify(legacy)));
  assert.equal(migrated.snapshot().config.socialAfter, 24);
  assert(migrated.snapshot().agents.every(a => a.social.moments.length === 0));
  for (let i = 0; i < 24; i++) migrated.step();
  const after = migrated.snapshot();
  assert(after.agents.some(a => a.social.moments.length));
  assert.equal(await stateDigest(after), await stateDigest(Simulation.replay(after).snapshot()));
  legacy.payload.agents[0].name = 'Changed';
  await assert.rejects(decodeSave(JSON.stringify(legacy)), /digest mismatch/);
});
