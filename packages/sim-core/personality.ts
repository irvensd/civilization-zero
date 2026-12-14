import { ADULT_AGE, HOURS_PER_DAY, ageAt } from './model.ts';
import type { Agent, EventFact, State } from './model.ts';
import { mix32 } from './random.ts';

export const BOND_LIMIT = 10, MEMORY_SLOTS = 8;
export const MOMENTS = ['gave', 'received', 'built', 'partner', 'child', 'attacked', 'hurt', 'stole', 'robbed',
  'traded', 'forgave', 'met', 'loss'] as const;
export type Moment = typeof MOMENTS[number];
export interface Bond { id: number; trust: number; tick: number }
export interface Social {
  ambition: number; loyalty: number; generosity: number; forgiveness: number;
  legacy: number; reputation: number;
  bonds: Bond[];
  moments: { kind: Moment; id: number; tick: number }[];
}
const clamp = (n: number, low = -100, high = 100) => Math.max(low, Math.min(high, n));
export function personality(seed: number, id: number): Social {
  const trait = (salt: number) => mix32(seed ^ Math.imul(id, 0x9e3779b1) ^ salt) % 101;
  return { ambition: trait(1), loyalty: trait(2), generosity: trait(3), forgiveness: trait(4),
    legacy: 0, reputation: 0, bonds: [], moments: [] };
}

export function trust(a: Pick<Agent, 'social'>, id: number) {
  return a.social.bonds.find(b => b.id === id)?.trust ?? 0;
}

export function sharingBonus(donor: Agent, recipient: Agent) {
  const { generosity, loyalty } = donor.social;
  const affinity = trust(donor, recipient.id);
  return Math.floor((generosity - 50) / 5) + Math.trunc(affinity * (100 + loyalty) / 400)
    + Math.trunc(recipient.social.reputation / 10);
}

function remember(a: Agent, other: Agent, kind: Moment, change: number, tick: number) {
  if (a.death || a.id === other.id) return;
  const { bonds, moments } = a.social;
  const index = bonds.findIndex(b => b.id === other.id);
  const bond = index < 0 ? { id: other.id, tick, trust: 0 } : bonds.splice(index, 1)[0];
  bond.trust = clamp(bond.trust + change);
  bond.tick = tick;
  bonds.unshift(bond);
  if (bonds.length > BOND_LIMIT) bonds.pop();
  // Casual meetings are visible on first acquaintance and on reaching friendship.
  if (kind === 'met' && index >= 0 && !(bond.trust >= 25 && bond.trust - change < 25)) return;
  if (moments[0]?.kind === kind && moments[0].id === other.id && tick - moments[0].tick < HOURS_PER_DAY) return;
  moments.unshift({ kind, id: other.id, tick });
  if (moments.length > MEMORY_SLOTS) moments.pop();
}

// Only completed events affect the two people's memories. There is no extra random stream.
export function experience(state: State, fact: EventFact, tick: number) {
  if (tick <= state.config.socialAfter || !('agent' in fact) || fact.agent === undefined) return;
  const person = (id: number) => state.agents[id - 1];
  const a = person(fact.agent);
  const credit = (amount: number) => { a.social.reputation = clamp(a.social.reputation + amount); };
  switch (fact.kind) {
    case 'shared': {
      const b = person(fact.recipient);
      remember(a, b, 'gave', 12, tick);
      remember(b, a, 'received', 36, tick);
      credit(6);
      if (ageAt(b, tick) < ADULT_AGE) b.social.generosity = clamp(b.social.generosity + 2, 0);
      if (b.grudge === a.id) {
        b.grudge = null;
        remember(b, a, 'forgave', 15, tick);
      }
      break;
    }
    case 'fight':
    case 'theft': {
      const fight = fact.kind === 'fight';
      const b = person(fight ? fact.target : fact.owner);
      remember(a, b, fight ? 'attacked' : 'stole', -28, tick);
      remember(b, a, fight ? 'hurt' : 'robbed', -50, tick);
      credit(fight && fact.motive === 'revenge' ? -3 : -12);
      if (ageAt(b, tick) < ADULT_AGE) b.social.forgiveness = clamp(b.social.forgiveness - 3, 0);
      break;
    }
    case 'trade': {
      const b = person(fact.owner);
      remember(a, b, 'traded', 5, tick);
      remember(b, a, 'traded', 5, tick);
      break;
    }
    case 'shelter-built':
      for (const id of fact.builders) {
        const builder = person(id);
        if (builder.death) continue;
        builder.social.reputation = clamp(builder.social.reputation + 4);
        for (const other of fact.builders) if (id !== other) remember(builder, person(other), 'built', 20, tick);
      }
      break;
    case 'family-formed':
      remember(a, person(fact.partner), 'partner', 40, tick);
      remember(person(fact.partner), a, 'partner', 40, tick);
      break;
    case 'birth': {
      const parents = fact.parents.map(person);
      // A quarter of the parents' average standing leaves room for personal choices.
      a.social.legacy = a.social.reputation = Math.trunc((parents[0].social.reputation + parents[1].social.reputation) / 8);
      for (const parent of parents) remember(parent, a, 'child', 55, tick);
      break;
    }
    case 'death':
      for (const bond of a.social.bonds) {
        const survivor = person(bond.id);
        if (trust(survivor, a.id) >= 25) remember(survivor, a, 'loss', 0, tick);
      }
      break;
  }
}

export function socialDay(state: State, live: Agent[], tick: number) {
  if (tick <= state.config.socialAfter || tick % HOURS_PER_DAY !== 18) return;
  const waiting = new Map<number, Agent>();
  for (const a of live) {
    if (a.death) continue;
    for (const bond of a.social.bonds) {
      const days = (tick - bond.tick) / HOURS_PER_DAY;
      if (bond.trust >= 0 || days < 1) continue;
      bond.trust = Math.min(0, bond.trust + 1 + Math.floor(a.social.forgiveness / 25));
    }
    if (a.grudge !== null && trust(a, a.grudge) >= 0) {
      remember(a, state.agents[a.grudge - 1], 'forgave', 0, tick);
      a.grudge = null;
    }
    // One conversation each evening, paired in stable ID order on the same tile.
    const b = waiting.get(a.tile);
    if (!b) { waiting.set(a.tile, a); continue; }
    waiting.delete(a.tile);
    if (trust(a, b.id) <= -25 || trust(b, a.id) <= -25) continue;
    remember(a, b, 'met', 9, tick);
    remember(b, a, 'met', 9, tick);
  }
}
