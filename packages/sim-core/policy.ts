import { LAND, LOAD_LIMIT, MEMORY_LIMIT, ROUTE_LIMIT, SIGN_MEMORY } from './model.ts';
import type { Action, Agent, EventFact, Intent, Resource, Sign, State, Tenet } from './model.ts';
import { neighbors, tileDistance } from './spatial.ts';

const rank: Record<Action, number> = {
  consume: 0, withdraw: 1, trade: 2, share: 3, gather: 4, rest: 5, stock: 6, build: 7, 'collect-wood': 8,
  attack: 9, steal: 10, extract: 11, move: 12, wait: 13,
};
export const RESOURCES = ['food', 'water'] as const;
export const RELIEF = Object.freeze({ food: 300, water: 320 });
const debt = (agent: Agent, resource: Resource) => resource === 'food' ? agent.hunger : agent.thirst;

export function observe(state: State, agent: Agent, tick: number, emit: (event: EventFact) => void): void {
  const { grid } = state;
  const cells = [agent.tile, ...neighbors(agent.tile, state.config.size)];
  for (const tile of cells) {
    if (grid.terrain[tile] === LAND.ocean) continue;
    const before = agent.memory.findIndex(record => record.tile === tile);
    const old = before < 0 ? undefined : agent.memory[before];
    if (!old) {
      const firstForAgent = agent.discoveries < MEMORY_LIMIT;
      agent.discoveries++;
      if (firstForAgent) for (const resource of RESOURCES) {
        if (grid[resource][tile] > 0) emit({ kind: 'resource-discovered', agent: agent.id, tile, resource });
      }
    }
    const next = { tile, seen: tick, visits: (old?.visits ?? 0) + Number(agent.tile === tile),
      food: grid.food[tile], water: grid.water[tile], game: grid.game[tile], waterSource: grid.waterCap[tile] > 0 };
    if (before >= 0) agent.memory[before] = next;
    else agent.memory.push(next);
  }
  if (agent.memory.length > MEMORY_LIMIT) {
    agent.memory.sort((a, b) => b.seen - a.seen || b.visits - a.visits || a.tile - b.tile);
    agent.memory.length = MEMORY_LIMIT;
  }
}

export function decide(agent: Agent, size: number, tick: number, occupancy: ReadonlyMap<number, number>, extras: readonly Intent[] = [], tenet: Tenet | null = null, signs: readonly Sign[] = [], bonus = 0): Intent {
  let best: Intent = { kind: 'wait', reason: 'idle', tile: agent.tile, score: 0, resource: null };
  function offer(next: Intent) {
    if (next.score > best.score || (next.score === best.score && (
      rank[next.kind] < rank[best.kind] || (next.kind === best.kind && next.tile < best.tile)
    ))) best = next;
  }
  for (const extra of extras) offer(extra);
  const known = new Map(agent.memory.map(item => [item.tile, item]));
  const current = known.get(agent.tile);
  const plan = agent.plan !== null && agent.plan.until > tick ? agent.plan.kind : null;
  const scarcity = Math.floor(Math.max(agent.hunger, agent.thirst) / 14);
  offer({ kind: 'rest', reason: 'fatigue', tile: agent.tile, resource: null,
    score: Math.floor(agent.fatigue / 2) - 16 - scarcity });

  function supplyScore(resource: Resource): number {
    const carried = agent[resource], need = debt(agent, resource);
    if (carried >= LOAD_LIMIT) return -1000;
    const emptyBonus = carried === 0 ? 50 : 0;
    return 24 + Math.floor(need / 3) + emptyBonus + Math.floor(agent.thrift / 6) - 36 * carried;
  }
  for (const resource of RESOURCES) {
    const need = debt(agent, resource);
    if (agent[resource] && need >= RELIEF[resource]) {
      offer({ kind: 'consume', reason: 'need', tile: agent.tile, resource, score: 90 + Math.floor(need * 2 / 3) });
    }
    if (current && (current[resource] > 0 || (resource === 'food' && current.game > 0))) {
      const crowd = Math.max(0, (occupancy.get(agent.tile) ?? 1) - 1);
      const own = (plan === 'store-food' && resource === 'food') || (plan === 'store-water' && resource === 'water');
      offer({ kind: 'gather', reason: 'reserves', tile: agent.tile, resource,
        score: supplyScore(resource) + 10 + (own ? 8 : 0) + bonus + (tenet === 'thrift' ? 6 : 0) - Math.min(95, 25 * Math.max(0, crowd - current[resource] + 1)) });
    }
  }
  // The route graph is only what the agent remembers. The first step must be visible this tick.
  const queue = [{ tile: agent.tile, step: agent.tile, distance: 0 }];
  const visited = new Set([agent.tile]);
  for (let i = 0; i < queue.length && i < ROUTE_LIMIT; i++) {
    const node = queue[i];
    for (const tile of neighbors(node.tile, size)) {
      const record = known.get(tile);
      if (!record || visited.has(tile) || (node.distance === 0 && record.seen !== tick)) continue;
      visited.add(tile);
      const distance = node.distance + 1, step = node.distance === 0 ? tile : node.step;
      queue.push({ tile, step, distance });
      for (const resource of RESOURCES) {
        const age = tick - record.seen;
        if (record[resource] <= 0 || age > 24) continue;
        const crowd = age === 0 ? (occupancy.get(tile) ?? 0) : 0;
        const own = (plan === 'store-food' && resource === 'food') || (plan === 'store-water' && resource === 'water');
        offer({ kind: 'move', reason: 'known-resource', tile,
          resource, score: supplyScore(resource) + (own ? 4 : 0) - distance * 11 - age + (agent.goal === tile ? 5 : 0)
            - Math.min(120, 12 * crowd + 14 * Math.max(0, crowd - record[resource] + 1)) });
      }
      // Prefer less visited targets. Nearby new paths beat revisiting worn paths unless a need dominates.
      offer({ kind: 'move', reason: 'exploration', tile, resource: null,
        score: 24 + Math.floor(agent.curiosity / 5) + Math.floor(scarcity / 2) + (plan === 'wander' ? 6 : 0) + (tenet === 'wander' ? 6 : 0) - 8 * distance - Math.min(32, 6 * record.visits)
          - (record.seen === tick ? Math.min(25, (occupancy.get(tile) ?? 0) * 5) : 0) });
    }
  }
  // A recent sign is visible from afar, so a curious adult may walk toward it and decide for themselves what it means.
  for (const mark of signs) {
    const distance = tileDistance(mark.tile, agent.tile, size);
    if (mark.tile === agent.tile || tick - mark.tick > SIGN_MEMORY || distance > 18) continue;
    if (agent.curiosity < 45 || agent.sick || Math.max(agent.hunger, agent.thirst) >= 420) continue;
    offer({ kind: 'move', reason: 'sign', tile: mark.tile, resource: null,
      score: 52 + Math.floor(agent.curiosity / 4) - 2 * distance });
  }
  return best;
}

export function firstStep(agent: Agent, target: number, size: number, tick: number, sighted?: (tile: number) => boolean): number | null {
  if (target === agent.tile) return null;
  const known = new Map(agent.memory.map(item => [item.tile, item]));
  const queue = [{ tile: agent.tile, first: agent.tile }];
  const seen = new Set([agent.tile]);
  for (let i = 0; i < queue.length && i < ROUTE_LIMIT; i++) {
    const { tile, first } = queue[i];
    for (const next of neighbors(tile, size)) {
      const record = known.get(next);
      const open = record ? (i === 0 ? record.seen === tick : true) : sighted?.(next) === true;
      if (!open || seen.has(next)) continue;
      const step = i === 0 ? next : first;
      if (next === target) return step;
      seen.add(next);
      queue.push({ tile: next, first: step });
    }
  }
  return null;
}
