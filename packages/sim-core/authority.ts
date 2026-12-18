import { commission, invalidateCharts, sailStep } from './voyages.ts';
import { setTile } from './changes.ts';
import { nearestZone } from './ecosystems.ts';
import { landIndex } from './geography.ts';
import { plantField, repairLand } from './villages.ts';
import { personName } from './names.ts';
import { integer, object } from './config.ts';
import { DIVINE_POWERS, HOURS_PER_YEAR, LAND, LOAD_LIMIT, MASSIVE, MAX_HEALTH, RELIGION_LIMIT, SEXES, TECHS, gameCapacity, woodCapacity } from './model.ts';
import type { Agent, Divine, Intent, Sex, State } from './model.ts';
import { personality } from './personality.ts';
import { mix32 } from './random.ts';

export const BRUSHES = ['plains', 'forest', 'highland', 'coast', 'ocean', 'spring', 'orchard', 'herd'] as const;
export const ORDERS = ['north', 'south', 'east', 'west', 'eat', 'drink', 'forage', 'fetch', 'chop', 'deliver', 'shipyard', 'board', 'extract', 'build', 'rest', 'wait'] as const;
export const TRAITS = ['curiosity', 'genius', 'thrift', 'temper', 'openness', 'ambition', 'loyalty', 'generosity', 'forgiveness'] as const;
const PERSONAL = ['possess', 'release', 'heal', 'supply', 'immortal', 'revive'] as const;
const GLOBAL = ['heal', 'supply', 'knowledge', 'protection', 'needs'] as const;
export type Trait = typeof TRAITS[number];
export type Brush = typeof BRUSHES[number];
export type Order = typeof ORDERS[number];
export type GodCommand =
  | { type:'voyage'; tile:number; destination:number }
  | { type:'farm'; tile:number }
  | { type: 'paint'; brush: Brush; radius: number; tiles: number[] }
  | { type: 'sign'; power: Divine; tile: number }
  | { type: 'create'; id: number; sex: Sex; tile: number }
  | { type: 'teleport'; id: number; tile: number }
  | { type: 'person'; id: number; action: typeof PERSONAL[number] }
  | { type: 'edit'; id: number; name: string; traits: Record<Trait, number>; religion: number | null }
  | { type: 'smite'; id: number }
  | { type: 'order'; id: number; action: Order }
  | { type: 'world'; action: typeof GLOBAL[number] };
export interface GodState { controlled: number | null; immortal: number[]; protection: boolean; needs: boolean }

function enumValue<T extends string>(value: unknown, allowed: readonly T[]): T {
  if (!allowed.includes(value as T)) throw new Error('Unknown God mode option.');
  return value as T;
}

/** Commands cross both the worker boundary and the save-file boundary. Copy only validated fields. */
export function readCommand(raw: unknown, size: number, people: number): GodCommand {
  const c = object(raw, 'intervention'), type = c.type;
  const tile = (t: unknown) => integer(t, 0, size * size - 1, 'map tile');
  if (type==='voyage') return {type,tile:tile(c.tile),destination:tile(c.destination)};
  if (type === 'farm') return {type,tile:tile(c.tile)};
  if (type === 'paint') {
    if (!Array.isArray(c.tiles) || !c.tiles.length || c.tiles.length > size * size) throw new Error('Invalid brush stroke.');
    return { type, brush: enumValue(c.brush, BRUSHES), radius: integer(c.radius, 0, 12, 'radius'), tiles: c.tiles.map(tile) };
  }
  if (type === 'world') return { type, action: enumValue(c.action, GLOBAL) };
  if (type === 'sign') return { type, power: enumValue(c.power, DIVINE_POWERS), tile: tile(c.tile) };
  const id = integer(c.id, 1, people, 'person');
  if (type === 'create') return { type, id, sex: enumValue(c.sex, SEXES), tile: tile(c.tile) };
  if (type === 'teleport') return { type, id, tile: tile(c.tile) };
  if (type === 'person') return { type, id, action: enumValue(c.action, PERSONAL) };
  if (type === 'smite') return {type, id};
  if (type === 'order') return { type, id, action: enumValue(c.action, ORDERS) };
  if (type === 'edit') {
    if (typeof c.name !== 'string' || !c.name.trim() || c.name.length > 40) throw new Error('Enter a name of 1 to 40 characters.');
    const values = object(c.traits, 'traits'), traits = {} as Record<Trait, number>;
    for (const key of TRAITS) traits[key] = integer(values[key], 0, 100, key);
    return { type, id, name: c.name.trim(), traits, religion: c.religion === null ? null : integer(c.religion, 1, RELIGION_LIMIT, 'religion') };
  }
  throw new Error('Unknown intervention.');
}

export function brushArea(tiles: readonly number[], radius: number, size: number) {
  const cells = new Set<number>();
  for (const center of new Set(tiles)) {
    const x = center % size, y = Math.floor(center / size);
    for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
      if (dx * dx + dy * dy > radius * radius || x + dx < 0 || x + dx >= size || y + dy < 0 || y + dy >= size) continue;
      cells.add(center + dy * size + dx);
    }
  }
  return cells;
}

function paint(state: State, cmd: Extract<GodCommand, {type: 'paint'}>): string {
  const { grid, ledger, config: { size } } = state;
  const { brush, tiles, radius } = cmd;
  const protectedTiles = new Set([...state.agents, ...state.shelters, ...state.signs].map(a => a.tile));
  const berths = new Set<number>();
  for(const v of state.villages??[]) {
    const yard=v.boat?.yard;
    if(!yard) continue;
    protectedTiles.add(yard.shore);berths.add(yard.berth);
    const trip=yard.voyage;
    if(trip) {
      protectedTiles.add(trip.destination);
      if(trip.phase==='boarding') protectedTiles.add(trip.origin);
      let pos=trip.tile;
      berths.add(pos);
      for(let i=trip.step;i<trip.course.length;i++) {
        pos=sailStep(pos,trip.course[i],size);
        berths.add(pos);
      }
    }
  }
  const changed = new Set<number>();
  let skipped = 0;
  for (const t of brushArea(tiles, radius, size)) {
    const old = grid.terrain[t];
    if (!t || t < size || t >= size * size - size || t % size === 0 || t % size === size - 1 ||
      berths.has(t) || (brush === 'ocean' && protectedTiles.has(t)) || (!old && !Object.hasOwn(LAND, brush))) { skipped++; continue; }
    const terrain = Object.hasOwn(LAND, brush) ? LAND[brush as keyof typeof LAND] : old;
    const setStock = (key: 'food' | 'water', amount: number) => {
      const delta = amount - grid[key][t];
      ledger[delta < 0 ? 'lost' : 'granted'][key] += Math.abs(delta);
      setTile(grid,key,t,amount);
      setTile(grid,key==='food'?'foodCap':'waterCap',t,amount);
    };
    const setGame = (amount: number) => {
      const delta = amount - grid.game[t];
      ledger.game[delta < 0 ? 'lost' : 'regrown'] += Math.abs(delta);
      setTile(grid,'game',t,amount);
    };
    if (brush === 'spring') setStock('water', 19);
    else if (brush === 'orchard') setStock('food', 14);
    else if (brush === 'herd') setGame(gameCapacity(terrain));
    else {
      if (old === terrain) continue;
      // The timber ledger uses current biome capacity as the baseline. Account for previously harvested units.
      ledger.woodRegrown += woodCapacity(old) - grid.wood[t];
      setTile(grid,'wood',t,woodCapacity(terrain));
      setTile(grid,'terrain',t,terrain);
      if (grid.biome && grid.deposit) {
        if (!terrain) { setTile(grid,'biome',t,0); setTile(grid,'deposit',t,0); }
        else if (!old) setTile(grid,'biome',t,nearestZone(t));
      }
      setTile(grid,'elevation',t,[30, 68, 94, 112, 153][terrain] + mix32(t ^ state.config.seed) % (terrain === LAND.highland ? 52 : 13));
      setTile(grid,'soil',t,0);
      if (!terrain) { setTile(grid,'paths',t,0); setTile(grid,'claims',t,0); }
      setStock('food', [0, 3, 8, 6, 2][terrain]);
      setStock('water', terrain === LAND.coast ? 9 : terrain ? grid.waterCap[t] : 0);
      setGame(Math.min(gameCapacity(terrain), grid.game[t]));
    }
    changed.add(t);
  }
  if (!changed.size) throw new Error(skipped ? 'Choose an interior tile. People, graves, shelters and omens stay on dry land. Shipyards and active sailing routes are protected.' : 'That terrain is already here.');
  if (Object.hasOwn(LAND,brush)) {invalidateCharts(grid.terrain);repairLand(state);}
  for (const a of state.agents) {
    a.memory = a.memory.filter(o => !changed.has(o.tile));
    if (a.goal !== null && !grid.terrain[a.goal]) a.goal = null;
  }
  return `${brush[0].toUpperCase() + brush.slice(1)} · ${changed.size} tile${changed.size === 1 ? '' : 's'}${skipped ? ' · ' + skipped + ' skipped' : ''}`;
}

function heal(a: Agent) {
  a.health = MAX_HEALTH;
  a.hunger = a.thirst = a.fatigue = a.sick = a.severity = 0;
}
function supply(state: State, a: Agent) {
  for (const key of ['food', 'water'] as const) {
    state.ledger.granted[key] += LOAD_LIMIT - a[key];
    a[key] = LOAD_LIMIT;
  }
}

export function directIntent(a: Agent, size: number, action: Order = 'wait'): Intent {
  const choice: Intent = { kind: 'wait', reason: 'idle', score: 0, resource: null, tile: a.tile };
  switch (action) {
    case 'north': case 'south': case 'east': case 'west':
      choice.kind = 'move';
      choice.tile += { north: -size, south: size, east: 1, west: -1 }[action];
      break;
    case 'eat': case 'drink': choice.kind = 'consume'; choice.resource = action === 'eat' ? 'food' : 'water'; break;
    case 'forage': case 'fetch': choice.kind = 'gather'; choice.resource = action === 'forage' ? 'food' : 'water'; break;
    case 'board': choice.reason='embark'; break;
    case 'shipyard': choice.kind='build'; choice.reason='shipyard'; break;
    case 'deliver': choice.kind='build'; choice.reason='boatbuilding'; break;
    case 'chop': choice.kind = 'collect-wood'; break;
    default: choice.kind = action;
  }
  return choice;
}

function settings(state: State) {
  return state.god ??= { controlled: null, immortal: [], protection: false, needs: false };
}

export function intervene(state: State, cmd: Exclude<GodCommand, { type: 'sign' | 'order' | 'smite' }>, living: Agent[]) {
  const { tick, agents, config } = state;
  if ('tile' in cmd && !state.grid.terrain[cmd.tile]) throw new Error('Choose dry land.');
  if ((cmd.type === 'create' || (cmd.type === 'person' && cmd.action === 'revive')) && living.length >= config.populationLimit) {
    throw new Error('This world is at its population limit.');
  }
  if(cmd.type==='voyage') return commission(state,cmd.tile,cmd.destination);
  if (cmd.type === 'farm') return plantField(state,cmd.tile);
  if (cmd.type === 'paint') return { tile: cmd.tiles[0], message: paint(state, cmd) };
  if (cmd.type === 'world') {
    const tile = living[0]?.tile ?? agents[0].tile;
    switch (cmd.action) {
      case 'knowledge': state.tech = [...TECHS]; return { tile, message: 'Toolmaking, medicine and fire unlocked' };
      case 'heal': living.forEach(heal); return { tile, message: 'Everyone healed' };
      case 'supply': living.forEach(a => supply(state, a)); return { tile, message: 'Every pack filled' };
      case 'protection': {
        const g = settings(state);
        g.protection = !g.protection;
        return { tile, message: g.protection ? 'Everyone is immortal' : 'World immortality lifted' };
      }
      case 'needs': {
        const g = settings(state);
        g.needs = !g.needs;
        if (g.needs) for (const a of living) a.hunger = a.thirst = a.fatigue = 0;
        return { tile, message: g.needs ? 'Hunger, thirst and fatigue suspended' : 'Needs restored' };
      }
    }
  }
  const { id } = cmd;
  if (cmd.type === 'create') {
    if (id !== agents.length + 1) throw new Error('Invalid new person ID.');
    const roll = (salt: number) => mix32(config.seed ^ Math.imul(id, 0x9e3779b1) ^ salt) % 101;
    const a: Agent = { id, tile: cmd.tile, name: personName(id, config.seed, cmd.sex), sex: cmd.sex, social: personality(config.seed, id),
      curiosity: roll(5), thrift: roll(6), temper: roll(7), genius: roll(8), openness: roll(9), religion: null,
      hunger: 0, thirst: 0, fatigue: 0, health: MAX_HEALTH, food: 0, water: 0, wood: 0, sick: 0, severity: 0,
      lastFight: null, grudge: null, goal: null, discoveries: 0, memory: [], decision: null, death: null, born: tick,
      initialAge: 20 * HOURS_PER_YEAR, generation: 1, parents: null, partners: [], pairedAt: null, lastBirth: null, home: null, plan: null };
    agents.push(a);
    supply(state, a);
    return { tile: a.tile, agent: id, message: a.name + ' created' };
  }
  const a = agents[id - 1];
  const revive = cmd.type === 'person' && cmd.action === 'revive';
  if (!a || Boolean(a.death) !== revive) throw new Error(revive ? 'Choose a deceased person.' : 'Choose a living person.');
  if(!state.grid.terrain[a.tile] && cmd.type==='teleport') throw new Error('Wait until the boat lands.');
  let message: string;
  if (cmd.type === 'teleport') {
    if(config.size===MASSIVE) {
      const {ids}=landIndex(state.grid.terrain,config.size);
      if(ids[a.tile]!==ids[cmd.tile]) throw new Error('A boat is needed to cross open water. Choose the same landmass.');
    }
    a.tile = cmd.tile;
    a.goal = null;
    message = 'Teleported';
  } else if (cmd.type === 'edit') {
    if (cmd.religion !== null && !state.religions[cmd.religion - 1]) throw new Error('Unknown faith.');
    a.name = cmd.name;
    a.religion = cmd.religion;
    for (const key of TRAITS) {
      if (key === 'ambition' || key === 'loyalty' || key === 'generosity' || key === 'forgiveness') a.social[key] = cmd.traits[key];
      else a[key] = cmd.traits[key];
    }
    message = 'Identity updated';
  } else {
    switch (cmd.action) {
      case 'possess': settings(state).controlled = id; a.goal = null; message = 'Under your control'; break;
      case 'release':
        if (state.god?.controlled !== id) throw new Error('This person is already autonomous.');
        state.god.controlled = null;
        message = 'Free will restored'; break;
      case 'heal': heal(a); message = 'Healed'; break;
      case 'supply': supply(state, a); message = 'Pack filled'; break;
      case 'immortal': {
        const g = settings(state);
        if (g.immortal.includes(id)) { g.immortal.splice(g.immortal.indexOf(id), 1); message = 'Mortality restored'; }
        else { g.immortal.push(id); heal(a); message = 'Immortality granted'; }
        break;
      }
      case 'revive':
        if (a.death?.cause === 'old-age') settings(state).immortal.push(id);
        a.death = null;
        a.decision = tick === a.born ? null : { ...directIntent(a, config.size), tick, outcome: 'applied' };
        heal(a);
        supply(state, a);
        message = 'Returned to life'; break;
    }
  }
  return { tile: a.tile, agent: id, message: a.name + ' · ' + message };
}
