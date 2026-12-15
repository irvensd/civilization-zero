import { LAND, LOAD_LIMIT, MEMORY_LIMIT, ROUTE_LIMIT, SIGN_MEMORY } from './model.ts';
import type { Action, Agent, EventFact, Intent, Observation, Resource, Sign, State, Tenet } from './model.ts';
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

// Reuse a bounded scratch space per simulation. Only indices into the current
// person's memory are stored. Chained buckets handle any coordinate collisions.
export class RouteSearch {
  readonly tiles=new Int32Array(MEMORY_LIMIT+1);
  readonly steps=new Int32Array(MEMORY_LIMIT+1);
  readonly distances=new Uint8Array(MEMORY_LIMIT+1);
  readonly heads=new Int16Array(128);
  readonly links=new Int16Array(MEMORY_LIMIT);
  step?:number;

  reset(memory:Observation[],size:number,start:number) {
    if(memory.length>MEMORY_LIMIT) throw new RangeError('Route exceeds memory limit');
    this.step=undefined;
    this.heads.fill(-1);
    for(let i=memory.length-1;i>=0;i--) {
      const tile=memory[i].tile;
      if(tile===start) continue;
      const bucket=this.bucket(tile,size);
      this.links[i]=this.heads[bucket];
      this.heads[bucket]=i;
    }
    this.tiles[0]=start;
  }

  private bucket(tile:number,size:number) {
    return (tile + Math.floor(tile/size)*17) & 127;
  }

  // Unlink a cell as it enters the queue, replacing a separate visited set.
  take(memory:Observation[],tile:number,size:number,requiredTick?:number) {
    const bucket=this.bucket(tile,size);
    let previous=-1;
    for(let i=this.heads[bucket];i!==-1;i=this.links[i]) {
      const record=memory[i];
      if(record.tile!==tile) {previous=i;continue;}
      if(requiredTick!==undefined && record.seen!==requiredTick) return;
      if(previous<0) this.heads[bucket]=this.links[i];
      else this.links[previous]=this.links[i];
      return record;
    }
  }
}

export function decide(agent: Agent, size: number, tick: number, occupancy: ReadonlyMap<number, number>, extras: readonly Intent[] = [], tenet: Tenet | null = null, signs: readonly Sign[] = [], bonus = 0, route=new RouteSearch()): Intent {
  route.reset(agent.memory,size,agent.tile);
  let best: Intent = { kind: 'wait', reason: 'idle', tile: agent.tile, score: 0, resource: null };
  function offer(next: Intent, first?:number) {
    if (next.score > best.score || (next.score === best.score && (
      rank[next.kind] < rank[best.kind] || (next.kind === best.kind && next.tile < best.tile)
    ))) {
      best = next;
      route.step=first;
    }
  }
  for (const extra of extras) offer(extra);
  const current = agent.memory.find(record=>record.tile===agent.tile);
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
  let count=1;
  const {tiles,steps,distances}=route;
  const scores={food:supplyScore('food')+(plan==='store-food'?4:0),
    water:supplyScore('water')+(plan==='store-water'?4:0)};
  const explore=24 + Math.floor(agent.curiosity / 5) + Math.floor(scarcity / 2) +
    (plan === 'wander' ? 6 : 0) + (tenet === 'wander' ? 6 : 0);
  for(let i=0;i<count && i<ROUTE_LIMIT;i++) {
    for (const tile of neighbors(tiles[i],size)) {
      const record=route.take(agent.memory,tile,size,i===0?tick:undefined);
      if(!record) continue;
      const distance=distances[i]+1, step=i===0?tile:steps[i];
      tiles[count]=tile;
      steps[count]=step;
      distances[count++]=distance;
      const age=tick-record.seen;
      const crowd=age===0?(occupancy.get(tile)??0):0;
      if (age<=24) for (const resource of RESOURCES) {
        if (record[resource]<=0) continue;
        const score=scores[resource]-distance*11-age+(agent.goal===tile?5:0)
          - Math.min(120,12*crowd+14*Math.max(0,crowd-record[resource]+1));
        if(score>=best.score) offer({kind:'move',reason:'known-resource',tile,resource,score},step);
      }
      // Prefer less visited targets. Nearby new paths beat revisiting worn paths unless a need dominates.
      const score=explore-8*distance-Math.min(32,6*record.visits)-Math.min(25,crowd*5);
      if(score>=best.score) offer({kind:'move',reason:'exploration',tile,resource:null,score},step);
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
