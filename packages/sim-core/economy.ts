import { ADULT_AGE, BUSINESS_LIMIT, HOURS_PER_DAY, LOAD_LIMIT, STALL_LIMIT, ageAt, otherResource } from './model.ts';
import type { Agent, Business, EventFact, Intent, Resource, Shelter, State } from './model.ts';
import { bucket, needFor } from './community.ts';
import { neighbors, tileDistance } from './spatial.ts';

export type Market = Map<number, Business[]>;
const held = (shop: Business) => shop.stock.food + shop.stock.water;

export function marketIndex(businesses: Business[]): Market {
  const market: Market = new Map();
  for (const shop of businesses) {
    if (shop.closed !== null) continue;
    const here = market.get(shop.tile);
    if (here) here.push(shop);
    else market.set(shop.tile, [shop]);
  }
  return market;
}

export function ownerIndex(businesses: Business[]): Map<number, Business> {
  return new Map(businesses.filter(shop => shop.closed === null).map(shop => [shop.owner, shop]));
}

export function businessOptions(state: State, agent: Agent, market: Market, owners: Map<number, Business>, tick: number): Intent[] {
  const options: Intent[] = [];
  const plan = agent.plan !== null && agent.plan.until > tick ? agent.plan.kind : null;
  const eager = plan === 'trade' ? 6 : 0;
  const own = owners.get(agent.id);
  if (own) {
    const good = own.good, pay = otherResource(good);
    if (agent.tile === own.tile) {
      if (agent[good] >= 2 && held(own) < STALL_LIMIT) options.push({ kind: 'stock', reason: 'business', score: 75 + eager, tile: own.tile, resource: good, target: own.id });
      if (own.stock[pay] > 0 && agent[pay] < LOAD_LIMIT && (agent[pay] === 0 || needFor(agent, pay) >= 300)) {
        options.push({ kind: 'withdraw', reason: 'business', score: 95 + eager, tile: own.tile, resource: pay, target: own.id });
      }
    } else if (agent[good] >= 3 && Math.max(agent.hunger, agent.thirst) < 400 && agent.memory.some(record => record.tile === own.tile)) {
      options.push({ kind: 'move', reason: 'business', score: 60, tile: own.tile, resource: null });
    }
  }
  const adult = ageAt(agent, tick) >= ADULT_AGE;
  for (const cell of [agent.tile, ...neighbors(agent.tile, state.config.size)]) {
    for (const shop of market.get(cell) ?? []) {
      const good = shop.good, pay = otherResource(good), need = needFor(agent, good);
      if (shop.owner === agent.id || !shop.stock[good] || agent[good] >= LOAD_LIMIT) continue;
      if (!(agent[good] === 0 || (need >= 300 && agent[good] < 2))) continue;
      const canPay = agent[pay] >= 2 || (agent[pay] === 1 && needFor(agent, pay) < 300);
      if (canPay) {
        options.push({ kind: 'trade', reason: 'business', score: 85 + Math.floor(need / 4) + eager, tile: cell, resource: good, target: shop.id });
        continue;
      }
      const owner = state.agents[shop.owner - 1];
      const guarded = tileDistance(owner.tile, shop.tile, state.config.size) <= 1;
      if (adult && !guarded && agent.temper >= 45 && agent[good] === 0 && need >= 480) {
        options.push({ kind: 'steal', reason: 'desperation', score: 150 + agent.temper + Math.floor((need - 480) / 2), tile: cell, resource: good, target: shop.id });
      }
    }
  }
  return options;
}

export function marketAction(state: State, agent: Agent, choice: Intent, tick: number, emit: (fact: EventFact) => void): boolean {
  const shop = state.businesses[(choice.target ?? 0) - 1];
  if (!shop || shop.closed !== null || tileDistance(agent.tile, shop.tile, state.config.size) > 1) return false;
  const good = shop.good, pay = otherResource(good), owner = state.agents[shop.owner - 1];
  switch (choice.kind) {
    case 'stock':
      if (shop.owner !== agent.id || agent.tile !== shop.tile || agent[good] < 1 || held(shop) >= STALL_LIMIT) return false;
      agent[good]--;
      shop.stock[good]++;
      return true;
    case 'withdraw':
      if (shop.owner !== agent.id || agent.tile !== shop.tile || !shop.stock[pay] || agent[pay] >= LOAD_LIMIT) return false;
      shop.stock[pay]--;
      agent[pay]++;
      return true;
    case 'trade':
      if (shop.owner === agent.id || !shop.stock[good] || agent[pay] < 1 || agent[good] >= LOAD_LIMIT) return false;
      shop.stock[good]--;
      shop.stock[pay]++;
      agent[good]++;
      agent[pay]--;
      shop.trades++;
      shop.lastTrade = tick;
      state.tallies.trades++;
      emit({ kind: 'trade', agent: agent.id, tile: shop.tile, business: shop.id, owner: shop.owner, resource: good });
      return true;
    case 'steal':
      if (shop.owner === agent.id || !shop.stock[good] || agent[good] >= LOAD_LIMIT ||
        (!owner.death && tileDistance(owner.tile, shop.tile, state.config.size) <= 1)) return false;
      shop.stock[good]--;
      agent[good]++;
      state.tallies.thefts++;
      if (!owner.death) owner.grudge = agent.id;
      emit({ kind: 'theft', agent: agent.id, tile: shop.tile, business: shop.id, owner: shop.owner, resource: good });
      return true;
    default:
      return false;
  }
}

/** Remaining stock goes back to a living owner's pack; whatever cannot be carried spoils. */
function closeBusiness(state: State, shop: Business, tick: number, why: 'no-customers' | 'owner-died', emit: (fact: EventFact) => void): void {
  const owner = state.agents[shop.owner - 1];
  for (const resource of ['food', 'water'] as const) {
    let units = shop.stock[resource];
    if (!owner.death) {
      const back = Math.min(units, LOAD_LIMIT - owner[resource]);
      owner[resource] += back;
      units -= back;
    }
    state.ledger.lost[resource] += units;
    shop.stock[resource] = 0;
  }
  shop.closed = tick;
  emit({ kind: 'business-closed', agent: owner.id, tile: shop.tile, business: shop.id, good: shop.good, why });
}

/** A partner, then the eldest adult child, takes over; otherwise the stall closes. */
export function handOver(state: State, dead: Agent, partnerId: number | null, tick: number, emit: (fact: EventFact) => void): void {
  for (const shop of state.businesses) {
    if (shop.closed !== null || shop.owner !== dead.id) continue;
    const owns = (id: number) => state.businesses.some(other => other.closed === null && other.owner === id);
    const candidates = [partnerId === null ? undefined : state.agents[partnerId - 1], ...state.agents.filter(person => person.parents?.includes(dead.id))];
    const heir = candidates.find(person => person && !person.death && ageAt(person, tick) >= ADULT_AGE && !owns(person.id));
    if (!heir) { closeBusiness(state, shop, tick, 'owner-died', emit); continue; }
    shop.owner = heir.id;
    emit({ kind: 'business-inherited', agent: heir.id, tile: shop.tile, business: shop.id, good: shop.good, from: dead.id });
  }
}

export function tidyBusinesses(state: State, tick: number, emit: (fact: EventFact) => void): void {
  if (tick % HOURS_PER_DAY !== 18) return;
  for (const shop of state.businesses) {
    if (shop.closed === null && tick - shop.lastTrade >= 30 * HOURS_PER_DAY) closeBusiness(state, shop, tick, 'no-customers', emit);
  }
}

/** Each evening, a healthy, enterprising adult at a shelter with surplus and nearby customers may open a stall. */
export function foundBusinesses(state: State, live: Agent[], sites: ReadonlyMap<number, Shelter>, tick: number, emit: (fact: EventFact) => void): void {
  if (tick % HOURS_PER_DAY !== 18 || state.businesses.length >= BUSINESS_LIMIT) return;
  const owners = ownerIndex(state.businesses);
  const people = bucket(live);
  const opened = new Set<number>();
  for (const agent of live) {
    if (agent.death || agent.sick || owners.has(agent.id) || ageAt(agent, tick) < ADULT_AGE) continue;
    const site = sites.get(agent.tile);
    if (!site || site.completed === null || opened.has(site.tile)) continue;
    if (agent.health < 700 || Math.max(agent.hunger, agent.thirst) >= 300 || (agent.thrift < 45 && agent.curiosity < 60 &&
      (tick <= state.config.socialAfter || agent.social.ambition < 80))) continue;
    const taken = (resource: Resource) => state.businesses.some(shop => shop.closed === null && shop.tile === site.tile && shop.good === resource);
    const good = (['food', 'water'] as const).filter(resource => agent[resource] >= 2 && !taken(resource))
      .sort((a, b) => agent[b] - agent[a] || (a < b ? -1 : 1))[0];
    if (!good) continue;
    const area = new Set([site.tile]);
    for (let depth = 0; depth < 2; depth++) for (const tile of [...area]) {
      for (const next of neighbors(tile, state.config.size)) if (state.grid.terrain[next]) area.add(next);
    }
    const customers = [...area].reduce((count, tile) => count + (people.get(tile) ?? []).filter(other => other.id !== agent.id && !other.death).length, 0);
    if (customers < 3) continue;
    const shop: Business = { id: state.businesses.length + 1, owner: agent.id, tile: site.tile, good, stock: { food: 0, water: 0 },
      founded: tick, closed: null, trades: 0, lastTrade: tick };
    shop.stock[good] = agent[good] - 1;
    agent[good] = 1;
    state.businesses.push(shop);
    owners.set(agent.id, shop);
    opened.add(site.tile);
    emit({ kind: 'business-opened', agent: agent.id, tile: site.tile, business: shop.id, good });
    if (state.businesses.length >= BUSINESS_LIMIT) break;
  }
}
