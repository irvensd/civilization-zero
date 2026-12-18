import { sailStep } from '../sim-core/voyages.ts';
import type { Voyage } from '../sim-core/voyages.ts';
import { PASSENGERS, SHORE_RANGE, STUDY_DAYS, TIMBER_COST, vesselName } from '../sim-core/boatbuilding.ts';
import { PROJECT_COST, zones } from '../sim-core/ecosystems.ts';
import { MASSIVE, MASSIVE_V15, MASSIVE_V16, MASSIVE_V17, MASSIVE_V18, PLANET_VERSIONS } from '../sim-core/model.ts';
import { upgradeNames } from '../sim-core/names.ts';
import { readCommand } from '../sim-core/authority.ts';
import { BOND_LIMIT, MEMORY_SLOTS, MOMENTS, personality } from '../sim-core/personality.ts';
import type { Social } from '../sim-core/personality.ts';
import { integer, object, resolveConfig } from '../sim-core/config.ts';
import { BUSINESS_LIMIT, CAUSES, CHRONICLE_LIMIT, DIVINE_LIMIT, DIVINE_POWERS, FOUNDERS, GOVERNMENT_LIMIT, HOURS_PER_DAY, HOURS_PER_YEAR, LAWS, LOAD_LIMIT, MAX_DEBT, MAX_HEALTH, MAX_TICK, MEMORY_LIMIT, PARTNER_LIMIT, PATH_LIMIT, MAX_LIVING, MAX_PERSON_ID, PLAN_KINDS, RELIGION_LIMIT, SEXES, SHELTER_WOOD, SIGN_LIMIT, SOIL_LIMIT, STALL_LIMIT, TECHS, TENETS, VERSIONS, WORLD_FAITHS, gameCapacity, woodCapacity } from '../sim-core/model.ts';
import type { Agent, Business, DivineAct, Government, Grid, Law, Ledger, Observation, Plan, Religion, Shelter, Sign, State, Tallies, Tenet, Tech, Totals, WorldEvent } from '../sim-core/model.ts';
import { neighbors, tileDistance } from '../sim-core/spatial.ts';

export const MAX_SAVE_BYTES = 16 * 1024 * 1024;
const MAGIC = 'civilization-zero';
const gridKeys = ['terrain', 'elevation', 'foodCap', 'waterCap', 'food', 'water', 'wood', 'soil', 'paths', 'claims', 'game'] as const;
const regionalKeys = [...gridKeys, 'biome', 'deposit'] as const;
const layers = (grid: Grid) => grid.biome ? regionalKeys : gridKeys;
export const versionsFor = (state: State) => state.config.size !== MASSIVE ? VERSIONS : state.sailingAfter!==undefined ? PLANET_VERSIONS : state.shipyardsAfter!==undefined ? MASSIVE_V18 : state.boatbuildingAfter!==undefined ? MASSIVE_V17 : state.grid.biome ? MASSIVE_V16 : MASSIVE_V15;
const actions = ['extract', 'consume', 'gather', 'move', 'rest', 'wait', 'share', 'collect-wood', 'build', 'attack', 'trade', 'steal', 'stock', 'withdraw'] as const;
const reasons = ['outpost','embark','sailing','landfall','shipyard','boatbuilding','reserves', 'exploration', 'known-resource', 'need', 'fatigue', 'idle', 'help', 'shelter', 'family', 'illness', 'desperation', 'revenge', 'business', 'village', 'sign'] as const;
const outcomes = ['applied', 'unavailable'] as const;
const eventKinds = ['boarded','departed','landfall','yard-started','dock-built','boat-launched','boatbuilding','timber-ready','project','resource-discovered', 'resource-depleted', 'death', 'shared', 'shelter-built', 'family-formed', 'birth',
  'fight', 'theft', 'fell-ill', 'business-opened', 'business-closed', 'business-inherited', 'trade', 'tech-discovered',
  'religion-founded', 'converted', 'sign', 'miracle', 'village-growth', 'harvest', 'government-formed'] as const;
const targeting = new Set(['share', 'attack', 'trade', 'steal', 'stock', 'withdraw']);
const resources = ['food', 'water'] as const;

function tag<T extends string>(value: unknown, options: readonly T[], label: string): T {
  if (!options.includes(value as T)) throw new Error(`Unknown ${label}`);
  return value as T;
}
function array(value: unknown, limit: number, label: string): unknown[] {
  if (!Array.isArray(value) || value.length > limit) throw new Error(`Invalid ${label} length`);
  return value;
}
function string(value: unknown, max: number, label: string): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > max) throw new Error(`Invalid ${label}`);
  return value;
}
function counts(value: unknown, label: string): Totals {
  const obj = object(value, label);
  return { food: integer(obj.food, 0, Number.MAX_SAFE_INTEGER / 4, label), water: integer(obj.water, 0, Number.MAX_SAFE_INTEGER / 4, label) };
}

function encodeGrid(grid: Grid): Record<(typeof gridKeys)[number], string> {
  const result = {} as Record<keyof Grid, string>;
  for (const key of layers(grid)) {
    let bytes = '';
    for (let i = 0; i < grid[key]!.length; i += 8192) {
      bytes += String.fromCharCode(...grid[key]!.subarray(i, i + 8192));
    }
    result[key] = btoa(bytes);
  }
  return result;
}

function canonicalPayload(state: State, encoded=encodeGrid(state.grid)) {
  const { config, tick, nextEvent, founderRandomState, grid, agents, ledger, shelters, businesses, tech, religions, governments, tallies, divine, signs, chronicle } = state;
  return { ...(state.sailingAfter!==undefined?{sailingAfter:state.sailingAfter}:{}),
    ...(state.shipyardsAfter!==undefined?{shipyardsAfter:state.shipyardsAfter}:{}),
    ...(state.boatbuildingAfter!==undefined?{boatbuildingAfter:state.boatbuildingAfter}:{}),config, tick, nextEvent, founderRandomState, grid: encoded,
    agents: agents.filter(a => !a.death), archive: agents.filter(a => a.death), ledger, shelters, businesses, tech, religions, governments, tallies, divine, signs, chronicle, ...(state.villages ? { villages: state.villages } : {}), ...(state.god ? { god: state.god } : {}) };
}

function canonicalJSON(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) => {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return entry;
    const record = entry as Record<string, unknown>;
    return Object.fromEntries(Object.keys(record).sort().map(key => [key, record[key]]));
  });
}

export async function stateDigest(state: State): Promise<string> {
  if(state.config.size!==MASSIVE) return digestOf([VERSIONS, canonicalPayload(state)]);
  // Fingerprint the raw layers. Gzip headers and compression levels can differ between browsers.
  const hashes={} as Record<keyof Grid,string>;
  for(const key of layers(state.grid)) {
    const bytes=await crypto.subtle.digest('SHA-256',state.grid[key] as Uint8Array<ArrayBuffer>);
    hashes[key]=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
  }
  return digestOf([versionsFor(state),canonicalPayload(state,hashes)]);
}

async function digestOf(input: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalJSON(input));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function encodeSave(state: State): Promise<string> {
  const massive=state.config.size===MASSIVE;
  let packed:Grid|undefined;
  if(massive) {
    packed={} as Grid;
    for(const key of layers(state.grid)) {
      const stream=new Blob([state.grid[key] as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new CompressionStream('gzip'));
      packed[key]=new Uint8Array(await new Response(stream).arrayBuffer());
    }
  }
  const payload=canonicalPayload(state,encodeGrid(packed??state.grid));
  const versions=versionsFor(state);
  const digest=massive?await stateDigest(state):await digestOf([versions,payload]);
  const text = JSON.stringify({magic:MAGIC,versions,digest,payload});
  if (new TextEncoder().encode(text).length > MAX_SAVE_BYTES) throw new Error('Save exceeds 16 MiB');
  return text;
}

async function inflate(bytes:string,n:number) {
  const input=Uint8Array.from(bytes,c=>c.charCodeAt(0));
  const reader=new Blob([input]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const data=new Uint8Array(n);
  let length=0;
  for(;;) {
    const {value,done}=await reader.read();
    if(done) break;
    if(length+value.length>n) {
      await reader.cancel();
      throw new Error('Oversized map layer');
    }
    data.set(value,length);
    length+=value.length;
  }
  if(length!==n) throw new Error('Incomplete map layer');
  return data;
}

async function loadGrid(value: unknown, size: number, edited: boolean, regional:boolean): Promise<Grid> {
  const obj = object(value, 'grid');
  const n = size * size;
  const expected = Math.ceil(n / 3) * 4;
  const grid = {} as Grid;
  for (const key of regional ? regionalKeys : gridKeys) {
    const encoded = string(obj[key], size===MASSIVE?expected+65536:expected, key);
    if(size===MASSIVE) {
      const bytes=atob(encoded);
      if(btoa(bytes)!==encoded) throw new Error('Invalid map encoding');
      grid[key]=await inflate(bytes,n);
      continue;
    }
    if (encoded.length !== expected || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw new Error(`Invalid ${key} buffer`);
    const bytes = atob(encoded);
    if (bytes.length !== n || btoa(bytes) !== encoded) throw new Error(`Invalid ${key} buffer encoding`);
    grid[key] = Uint8Array.from(bytes, char => char.charCodeAt(0));
  }
  let land = 0, first = -1;
  for (let tile = 0; tile < n; tile++) {
    const { terrain, foodCap, waterCap, food, water } = grid;
    const edge = tile < size || tile >= n - size || tile % size === 0 || tile % size === size - 1;
    if (grid.biome && grid.deposit &&
        (terrain[tile] ? !grid.biome[tile] || grid.biome[tile] > zones.length || grid.deposit[tile] > 8 : grid.biome[tile] || grid.deposit[tile])) {
      throw new Error('Invalid ecosystem or deposit at ' + tile);
    }
    if (terrain[tile] > 4 || (edge && terrain[tile]) || foodCap[tile] > 14 || waterCap[tile] > 19 ||
      grid.wood[tile] > woodCapacity(terrain[tile]) || food[tile] > foodCap[tile] || water[tile] > waterCap[tile] || (!terrain[tile] && (foodCap[tile] || waterCap[tile])) ||
      grid.soil[tile] > SOIL_LIMIT || grid.paths[tile] > PATH_LIMIT || grid.claims[tile] > GOVERNMENT_LIMIT ||
      grid.game[tile] > gameCapacity(terrain[tile]) || (!terrain[tile] && (grid.soil[tile] || grid.paths[tile] || grid.claims[tile] || grid.game[tile]))) {
      throw new Error(`Invalid tile or stock at ${tile}`);
    }
    if (terrain[tile]) { if (first < 0) first = tile; land++; }
  }
  if(size===MASSIVE && land>0) return grid;
  if (edited && land > 0) return grid; // Intentional islands and channels are valid after painting.
  if (land < n / 5) throw new Error('Missing viable mainland');
  const reached = new Uint8Array(n);
  const queue = [first];
  reached[first] = 1;
  for (let i = 0; i < queue.length; i++) {
    for (const tile of neighbors(queue[i], size)) {
      if (reached[tile] || !grid.terrain[tile]) continue;
      reached[tile] = 1;
      queue.push(tile);
    }
  }
  if (queue.length !== land) throw new Error('Mainland is disconnected');
  return grid;
}

function loadSocial(value: unknown, id: number, count: number, born: number, until: number): Social {
  const raw = object(value, 'personality');
  const stats = (key: string) => integer(raw[key], 0, 100, key);
  const when = (entry: Record<string, unknown>) => {
    const other = integer(entry.id, 1, count, 'social contact');
    if (other === id) throw new Error('Invalid self relationship');
    return { id: other, tick: integer(entry.tick, Math.max(1, born), until, 'memory date') };
  };
  const bonds = array(raw.bonds, BOND_LIMIT, 'bonds').map(item => {
    const bond = object(item, 'bond');
    return { ...when(bond), trust: integer(bond.trust, -100, 100, 'trust') };
  });
  if (new Set(bonds.map(b => b.id)).size !== bonds.length) throw new Error('Duplicate bond');
  const moments = array(raw.moments, MEMORY_SLOTS, 'moments').map(item => {
    const moment = object(item, 'moment');
    return { ...when(moment), kind: tag(moment.kind, MOMENTS, 'memory kind') };
  });
  return { ambition: stats('ambition'), generosity: stats('generosity'), loyalty: stats('loyalty'),
    forgiveness: stats('forgiveness'), reputation: integer(raw.reputation, -100, 100, 'reputation'),
    legacy: integer(raw.legacy, -25, 25, 'family reputation'), bonds, moments };
}

function loadAgent(value: unknown, i: number, grid: Grid, tick: number, count: number, edited: boolean, created: number | undefined, sailing:boolean, legacySeed?: number): Agent {
  const obj = object(value, 'agent');
  const id = integer(obj.id, i + 1, i + 1, 'agent id');
  function tileField(raw: unknown, field: string): number {
    const tile = integer(raw, 0, grid.terrain.length - 1, field);
    if (!grid.terrain[tile]) throw new Error(`${field} must be on land`);
    return tile;
  }
  const seenTiles = new Set<number>();
  const memory: Observation[] = array(obj.memory, MEMORY_LIMIT, 'memory').map(record => {
    const obs = object(record, 'observation');
    const tile = tileField(obs.tile, 'observation tile');
    if (seenTiles.has(tile) || obs.waterSource !== (grid.waterCap[tile] > 0)) throw new Error('Invalid memory');
    seenTiles.add(tile);
    return { tile, seen: integer(obs.seen, 1, tick, 'seen'), visits: integer(obs.visits, 0, tick, 'visits'),
      food: integer(obs.food, 0, grid.foodCap[tile], 'observed food'), water: integer(obs.water, 0, grid.waterCap[tile], 'observed water'),
      game: integer(obs.game, 0, gameCapacity(grid.terrain[tile]), 'observed game'), waterSource: grid.waterCap[tile] > 0 };
  });
  const rawDecision = obj.decision === null ? null : object(obj.decision, 'decision');
  const rawDeath = obj.death === null ? null : object(obj.death, 'death');
  const action = rawDecision === null ? null : tag(rawDecision.kind, actions, 'action');
  const decision = rawDecision && action && { kind: action, reason: tag(rawDecision.reason, reasons, 'reason'),
    score: integer(rawDecision.score, 0, 2048, 'score'), tile: edited || (sailing && rawDecision.reason==='sailing') ? integer(rawDecision.tile, 0, grid.terrain.length - 1, 'past target') : tileField(rawDecision.tile, 'decision tile'),
    resource: rawDecision.resource === null ? null : tag(rawDecision.resource, resources, 'resource'),
    outcome: tag(rawDecision.outcome, outcomes, 'outcome'), tick: integer(rawDecision.tick, 1, tick, 'decision tick'),
    ...(targeting.has(action) ? { target: integer(rawDecision.target, 1, MAX_PERSON_ID, 'target') } : {}) };
  const born = integer(obj.born, created ?? (id <= FOUNDERS ? 0 : 1), created ?? (id <= FOUNDERS ? 0 : tick), 'birth tick');
  const firstGeneration = id <= FOUNDERS || created !== undefined;
  const initialAge = integer(obj.initialAge, 0, firstGeneration ? 28 * HOURS_PER_YEAR : 0, 'starting age');
  const generation = integer(obj.generation, firstGeneration ? 1 : 2, firstGeneration ? 1 : MAX_PERSON_ID, 'generation');
  const temper = integer(obj.temper, 0, 100, 'temper');
  const genius = integer(obj.genius, 0, 100, 'genius');
  const openness = integer(obj.openness, 0, 100, 'openness');
  const sex = tag(obj.sex, SEXES, 'sex');
  const religion = obj.religion === null ? null : integer(obj.religion, 1, RELIGION_LIMIT, 'religion');
  const rawPartners = array(obj.partners, PARTNER_LIMIT, 'partners').map(id => integer(id, 1, MAX_PERSON_ID, 'partner'));
  if (new Set(rawPartners).size !== rawPartners.length || rawPartners.some((id, i) => i > 0 && rawPartners[i - 1] >= id) ||
    rawPartners.includes(id)) throw new Error('Invalid partner list');
  const partners = rawPartners;
  const sick = integer(obj.sick, 0, 132, 'remaining illness');
  const severity = integer(obj.severity, 0, 8, 'illness severity');
  const lastFight = obj.lastFight === null ? null : integer(obj.lastFight, born + 1, tick, 'last fight');
  const grudge = obj.grudge === null ? null : integer(obj.grudge, 1, MAX_PERSON_ID, 'grudge');
  const ids = obj.parents === null ? [] : array(obj.parents, 2, 'parents');
  if (firstGeneration ? obj.parents !== null : ids.length !== 2) throw new Error('Invalid parents');
  const parents: [number, number] | null = firstGeneration ? null : [integer(ids[0], 1, id - 1, 'parent'), integer(ids[1], 1, id - 1, 'parent')];
  if (parents && parents[0] >= parents[1]) throw new Error('Invalid parent order');
  const pairedAt = obj.pairedAt === null ? null : integer(obj.pairedAt, born, tick, 'pair date');
  if ((partners.length === 0) !== (pairedAt === null)) throw new Error('Invalid pairing date');
  const lastBirth = obj.lastBirth === null ? null : integer(obj.lastBirth, born, tick, 'last child');
  const home = obj.home === null ? null : tileField(obj.home, 'home');
  const wood = integer(obj.wood, 0, 1, 'carried wood');
  const plan: Plan | null = obj.plan === null ? null : (() => {
    const entry = object(obj.plan, 'plan');
    return { kind: tag(entry.kind, PLAN_KINDS, 'plan'), until: integer(entry.until, tick + 1, tick + 2 * HOURS_PER_DAY, 'plan end') };
  })();
  const death = rawDeath && { tick: integer(rawDeath.tick, rawDeath.cause === 'judgment' ? born : 1, tick, 'death tick'), cause: tag(rawDeath.cause, CAUSES, 'cause') };
  const health = integer(obj.health, 0, MAX_HEALTH, 'health');
  if ((death !== null) !== (health === 0) || ((sick === 0) !== (severity === 0)) ||
    (sick > 0 && (health === 0 || death !== null))) throw new Error('Inconsistent health status');
  const food = integer(obj.food, 0, LOAD_LIMIT, 'carried food'), water = integer(obj.water, 0, LOAD_LIMIT, 'carried water');
  if ((death && ((death.tick <= born && death.cause !== 'judgment') || food > 0 || water > 0 || wood > 0 || partners.length > 0 || grudge !== null || plan !== null)) ||
    (tick === born ? Boolean(decision) : decision?.tick !== (death?.tick ?? tick))) throw new Error('Inconsistent agent status');
  const social = legacySeed === undefined ? loadSocial(obj.social, id, count, born, death?.tick ?? tick) : personality(legacySeed, id);
  return { id, social, name: string(obj.name, 80, 'agent name'), tile: sailing?integer(obj.tile,0,grid.terrain.length-1,'agent tile'):tileField(obj.tile, 'agent tile'), sex, religion,
    curiosity: integer(obj.curiosity, 0, 100, 'curiosity'), thrift: integer(obj.thrift, 0, 100, 'thrift'), temper, genius, openness,
    hunger: integer(obj.hunger, 0, MAX_DEBT, 'hunger'), thirst: integer(obj.thirst, 0, MAX_DEBT, 'thirst'),
    fatigue: integer(obj.fatigue, 0, MAX_DEBT, 'fatigue'), health, sick, severity, lastFight, grudge, food, water,
    goal: obj.goal === null ? null : tileField(obj.goal, 'goal'), discoveries: integer(obj.discoveries, memory.length, 5 * tick, 'discoveries'),
    memory, decision, death, wood, born, initialAge, generation, parents, partners, pairedAt, lastBirth, home, plan };
}

export async function decodeSave(text: string): Promise<State> {
  if (text.length > MAX_SAVE_BYTES || new TextEncoder().encode(text).byteLength > MAX_SAVE_BYTES) throw new Error('Save exceeds 16 MiB');
  const envelope = object(JSON.parse(text), 'save');
  if (envelope.magic !== MAGIC) throw new Error('Not a Civilization Zero checkpoint');
  const versions = object(envelope.versions, 'versions');
  const legacy = versions.schema === 10 && versions.rules === 10;
  const prior = legacy || (versions.schema === 11 && versions.rules === 11);
  const upgrade = prior || (versions.schema === 12 && versions.rules === 12);
  const preVillage = upgrade || (versions.schema === 13 && versions.rules === 13);
  const sailing=versions.schema===PLANET_VERSIONS.schema;
  const construction=sailing || versions.schema===MASSIVE_V18.schema;
  const maritime=construction || versions.schema===MASSIVE_V17.schema;
  const regional=maritime || versions.schema===MASSIVE_V16.schema;
  const planet = regional || versions.schema === MASSIVE_V15.schema;
  const expected = sailing ? PLANET_VERSIONS : construction ? MASSIVE_V18 : maritime ? MASSIVE_V17 : regional ? MASSIVE_V16 : planet ? MASSIVE_V15 : preVillage ? { ...VERSIONS, schema: versions.schema, rules: versions.rules } : VERSIONS;
  for (const [key, v] of Object.entries(expected)) {
    if (versions[key] !== v) throw new Error(`Incompatible checkpoint ${key} version`);
  }
  const obj = object(envelope.payload, 'payload');
  const config = resolveConfig(obj.config);
  if(planet!==(config.size===MASSIVE)) throw new Error('Incompatible generator for world size');
  const tick = integer(obj.tick, 0, MAX_TICK, 'tick');
  if (legacy) config.socialAfter = tick;
  const living = array(obj.agents, config.populationLimit, 'agents');
  const archive = array(obj.archive, MAX_PERSON_ID, 'archive');
  const count = living.length + archive.length;
  const n = config.size ** 2;
  const created = new Map<number, number>();
  const judgments = new Map<number, number>();
  let edits = 0, revivals = 0, previous = -1;
  const divine: DivineAct[] = array(obj.divine, prior ? DIVINE_LIMIT : MAX_SAVE_BYTES, 'divine acts').map(value => {
    const act = object(value, 'divine act');
    const tickAt = integer(act.tick, 0, tick, 'sign tick');
    const tile = integer(act.tile, 0, n - 1, 'sign tile');
    if (tickAt < previous) throw new Error('Invalid divine act');
    previous = tickAt;
    if (!prior && act.power === 'god') {
      const command = readCommand(act.command, config.size, count);
      if (command.type === 'paint') edits++;
      if (command.type === 'smite') judgments.set(command.id,tickAt);
      if (command.type === 'person' && command.action === 'revive') revivals++;
      if (command.type === 'order') {
        if (tickAt >= tick) throw new Error('Incomplete order');
        previous++;
      }
      if (command.type === 'create') {
        if (command.id <= FOUNDERS || created.has(command.id)) throw new Error('Invalid created person');
        created.set(command.id, tickAt);
      }
      return { tick: tickAt, tile, power: 'god', command };
    }
    return { tick: tickAt, power: tag(act.power, DIVINE_POWERS, 'power'), tile };
  });
  const maxEvents = 1 + 16 * MAX_LIVING * tick + 2 * divine.length;
  const nextEvent = integer(obj.nextEvent, 1, maxEvents, 'event sequence');
  const founderRandomState = integer(obj.founderRandomState, 1, 0xffffffff, 'random state');
  const grid = await loadGrid(obj.grid, config.size, edits > 0, regional);
  if (!edits && divine.some(act => !grid.terrain[act.tile] && !(sailing && act.power==='god' && ['edit','person','world'].includes(act.command.type)))) throw new Error('Invalid divine act');
  // Merge by stable ID before validating links. Never allocate by an untrusted ID.
  const records = [...living, ...archive];
  for (const [i, record] of records.entries()) {
    if ((object(record, 'agent').death === null) !== (i < living.length)) throw new Error('Invalid archive membership');
  }
  records.sort((a, b) => Number(object(a, 'agent').id) - Number(object(b, 'agent').id));
  const agents = records.map((agent, i) => loadAgent(agent, i, grid, tick, records.length, edits > 0, created.get(i + 1), sailing, legacy ? config.seed : undefined));
  if (agents.length < FOUNDERS) throw new Error('Missing founders');
  const built = new Map<number, Shelter>();
  const shelters = array(obj.shelters, grid.terrain.length, 'shelters').map(value => {
    const site = object(value, 'shelter');
    const tile = integer(site.tile, 0, grid.terrain.length - 1, 'shelter tile');
    const wood = integer(site.wood, 1, SHELTER_WOOD, 'shelter wood');
    const builders = array(site.builders, wood, 'builders').map(id => integer(id, 1, agents.length, 'builder'));
    const completed = site.completed === null ? null : integer(site.completed, 1, tick, 'construction date');
    if (built.has(tile) || !grid.terrain[tile] || !builders.length || new Set(builders).size !== builders.length ||
      (completed !== null) !== (wood === SHELTER_WOOD) || (completed !== null && builders.length < 2)) throw new Error('Invalid shelter');
    const result: Shelter = { tile, wood, builders, completed };
    built.set(tile, result);
    return result;
  });
  for (const a of agents) {
    if (a.death?.cause === 'judgment' && judgments.get(a.id) !== a.death.tick) throw new Error('Missing judgment');
    if (a.home !== null && built.get(a.home)?.completed == null) throw new Error('Missing home shelter');
    if ((a.partners.length === 0) !== (a.pairedAt === null)) throw new Error('Missing partnership date');
    for (const id of a.partners) {
      const other = agents[id - 1];
      if (!other || !other.partners.includes(a.id)) throw new Error('Invalid partnership');
    }
    if (a.decision?.target !== undefined && (a.decision.target > (a.decision.kind === 'share' || a.decision.kind === 'attack' ? agents.length : BUSINESS_LIMIT) ||
      (a.decision.target === a.id && (a.decision.kind === 'share' || a.decision.kind === 'attack')))) throw new Error('Invalid action target');
    if (a.grudge !== null && (a.grudge === a.id || a.grudge > agents.length)) throw new Error('Invalid grudge');
    if (a.parents) {
      const parents = a.parents.map(id => agents[id - 1]);
      if (parents.some(p => p.born >= a.born || (p.death && (p.death.tick < a.born || (p.death.tick === a.born && p.death.cause !== 'judgment')))) || a.generation !== Math.max(...parents.map(p => p.generation)) + 1) {
        throw new Error('Invalid ancestry');
      }
    }
  }
  const rawLedger = object(obj.ledger, 'ledger');
  const rawGame = object(rawLedger.game, 'game stock');
  const ledger: Ledger = { initial: counts(rawLedger.initial, 'initial'), regrown: counts(rawLedger.regrown, 'regrown'),
    granted: counts(rawLedger.granted, 'granted'), hunted: counts(rawLedger.hunted, 'hunted'),
    consumed: counts(rawLedger.consumed, 'consumed'), lost: counts(rawLedger.lost, 'lost'),
    woodRegrown: integer(rawLedger.woodRegrown, 0, 6 * grid.terrain.length + tick * MAX_LIVING, 'regrown wood'),
    woodLost: integer(rawLedger.woodLost, 0, agents.length + revivals, 'lost wood'),
    game: { initial: integer(rawGame.initial, 0, 4 * grid.terrain.length, 'initial game'),
      regrown: integer(rawGame.regrown, 0, grid.terrain.length * (1 + 4 * edits + Math.floor(tick / 168)), 'regrown game'),
      lost: integer(rawGame.lost, 0, 4 * grid.terrain.length * (1 + edits), 'lost game') },
    gameHunted: integer(rawLedger.gameHunted, 0, 2 * tick * MAX_LIVING, 'hunted game') };
  // A stall is a real place holding real goods. One tile may have at most one food and one water stall.
  const stalls = new Set<string>();
  const businesses = array(obj.businesses, BUSINESS_LIMIT, 'businesses').map((value, i) => {
    const shop = object(value, 'business');
    const good = tag(shop.good, resources, 'stall good');
    const owner = integer(shop.owner, 1, agents.length, 'stall owner');
    const tile = integer(shop.tile, 0, grid.terrain.length - 1, 'stall tile');
    const stock = counts(shop.stock, 'stall stock');
    const founded = integer(shop.founded, 1, tick, 'founded tick');
    const lastTrade = integer(shop.lastTrade, founded, tick, 'last trade tick');
    const trades = integer(shop.trades, 0, 8 * tick, 'trade count');
    const closed = shop.closed === null ? null : integer(shop.closed, lastTrade, tick, 'closed tick');
    const key = `${tile}:${good}`;
    if (integer(shop.id, i + 1, i + 1, 'business id') !== i + 1 || built.get(tile)?.completed == null ||
      stock.food > STALL_LIMIT || stock.water > STALL_LIMIT || (closed === null && stalls.has(key))) {
      throw new Error('Invalid business');
    }
    if (closed === null) stalls.add(key);
    return { id: i + 1, owner, tile, good, stock, founded, closed, trades, lastTrade };
  });
  const rawTallies = object(obj.tallies, 'tallies');
  const tallies: Tallies = { fights: integer(rawTallies.fights, 0, 8 * tick, 'fight count'),
    thefts: integer(rawTallies.thefts, 0, 8 * tick, 'theft count'), trades: integer(rawTallies.trades, 0, 16 * tick, 'trade count') };
  if (businesses.reduce((sum, shop) => sum + shop.trades, 0) !== tallies.trades) throw new Error('Imbalanced trade tallies');
  for (const resource of resources) {
    const physical = grid[resource].reduce((sum, v) => sum + v, 0) + agents.reduce((sum, a) => sum + a[resource], 0)
      + businesses.reduce((sum, shop) => sum + shop.stock[resource], 0);
    if (physical !== ledger.initial[resource] + ledger.regrown[resource] + ledger.granted[resource] + ledger.hunted[resource] - ledger.consumed[resource] - ledger.lost[resource]) {
      throw new Error(`Imbalanced ${resource} ledger`);
    }
  }
  const game = grid.game.reduce((sum, units) => sum + units, 0);
  if (game !== ledger.game.initial + ledger.game.regrown - ledger.gameHunted - ledger.game.lost) throw new Error('Imbalanced game ledger');
  const rawTech = array(obj.tech, TECHS.length, 'technology');
  if (rawTech.some((name, i) => name !== TECHS[i])) throw new Error('Invalid technology order');
  const tech = rawTech as Tech[];
  const governed = new Set<number>();
  const governments: Government[] = array(obj.governments, GOVERNMENT_LIMIT, 'governments').map((value, i) => {
    const entry = object(value, 'government');
    const tile = integer(entry.tile, 0, grid.terrain.length - 1, 'government tile');
    const leader = integer(entry.leader, 1, agents.length, 'government leader');
    const formed = integer(entry.formed, 6, tick, 'government date');
    const law = tag(entry.law, LAWS, 'law');
    const name = string(entry.name, 60, 'settlement name');
    if (integer(entry.id, i + 1, i + 1, 'government id') !== i + 1 || governed.has(tile) || built.get(tile)?.completed == null) {
      throw new Error('Invalid government');
    }
    governed.add(tile);
    return { id: i + 1, tile, leader, formed, law, name };
  });
  const rawReligions = array(obj.religions, RELIGION_LIMIT, 'religions');
  const names = new Set<string>();
  const religions: Religion[] = rawReligions.map((value, i) => {
    const entry = object(value, 'religion');
    const kind = entry.kind === 'invented' ? 'invented' : tag(entry.kind, WORLD_FAITHS, 'faith');
    const name = string(entry.name, 40, 'religion name');
    const founder = integer(entry.founder, 1, agents.length, 'religion founder');
    const founded = integer(entry.founded, 0, tick, 'religion date');
    const tenet: Tenet = tag(entry.tenet, TENETS, 'tenet');
    if (integer(entry.id, i + 1, i + 1, 'religion id') !== i + 1 || names.has(name)) throw new Error('Invalid religion');
    names.add(name);
    return { id: i + 1, name, kind, founder, founded, tenet };
  });
  for (const a of agents) if (a.religion !== null && a.religion > religions.length) throw new Error('Unknown religion');
  previous = -1;
  const signs: Sign[] = array(obj.signs, SIGN_LIMIT, 'signs').map(value => {
    const mark = object(value, 'sign');
    const tile = integer(mark.tile, 0, grid.terrain.length - 1, 'sign tile');
    const tickAt = integer(mark.tick, 0, tick, 'sign tick');
    if (tickAt < previous || !grid.terrain[tile]) throw new Error('Invalid sign');
    previous = tickAt;
    return { tile, tick: tickAt };
  });
  previous = 0;
  const chronicle: WorldEvent[] = array(obj.chronicle, CHRONICLE_LIMIT, 'chronicle').map(value => {
    const event = object(value, 'event');
    const tickAt = integer(event.tick, 0, tick, 'event tick');
    const seq = integer(event.seq, 1, maxEvents, 'event sequence');
    const agent = event.agent === undefined ? undefined : integer(event.agent, 1, agents.length, 'event agent');
    const tile = event.tile === undefined ? undefined : integer(event.tile, 0, grid.terrain.length - 1, 'event tile');
    if (seq <= previous) throw new Error('Invalid chronicle order');
    previous = seq;
    if(event.kind==='boarded' || event.kind==='departed' || event.kind==='landfall') {
      if(!sailing || !agent || tile===undefined) throw new Error('Invalid voyage event');
      string(event.name,80,'home port');
      string(event.vessel,96,'boat name');
      string(event.region,80,'destination name');
    }
    if(['yard-started','dock-built','boat-launched'].includes(String(event.kind))) {
      if(!construction || !agent || tile===undefined) throw new Error('Invalid shipyard event');
      string(event.name,80,'home port');
      string(event.vessel,96,'boat name');
    }
    if(event.kind==='boatbuilding' || event.kind==='timber-ready') {
      if(!maritime || !agent || tile===undefined) throw new Error('Invalid boatbuilding event');
      string(event.name,80,'settlement name');
    }
    if (event.kind==='project') {
      if (!regional || !agent || tile === undefined) throw new Error('Invalid village project');
      integer(event.zone,1,zones.length,'project climate');
      string(event.name,80,'project name');
    }
    return { ...event, kind: tag(event.kind, eventKinds, 'event kind'), tick: tickAt, seq,
      ...(agent === undefined ? {} : { agent }), ...(tile === undefined ? {} : { tile }) } as WorldEvent;
  });
  const woodStock = grid.wood.reduce((sum, units) => sum + units, 0) + agents.reduce((sum, a) => sum + a.wood, 0)
    + shelters.reduce((sum, s) => sum + s.wood, 0) + ledger.woodLost;
  const state: State = { config, tick, nextEvent, founderRandomState, grid, agents, ledger, shelters, businesses, tech, religions, governments, tallies, divine, signs, chronicle };
  if(maritime) state.boatbuildingAfter=integer(obj.boatbuildingAfter,0,tick,'boatbuilding start');
  if(construction) state.shipyardsAfter=integer(obj.shipyardsAfter,state.boatbuildingAfter!,tick,'shipyard start');
  if(sailing) state.sailingAfter=integer(obj.sailingAfter,state.shipyardsAfter!,tick,'sailing start');
  const aboard=new Set<number>();
  const reserved=new Set<number>();
  if (!preVillage && obj.villages !== undefined) {
    const used = new Set<number>(), names = new Set<string>();
    const land = (value:unknown) => {
      const t = integer(value,0,n-1,'village tile');
      if (!grid.terrain[t]) throw new Error('Village on water');
      return t;
    };
    state.villages = array(obj.villages,shelters.length,'villages').map(raw=>{
      const v = object(raw,'village'), center = land(v.center);
      const name = string(v.name,80,'village name');
      const founded = integer(v.founded,1,tick,'village date');
      const houses = array(v.houses,shelters.length,'houses').map(value=>{
        const t = land(value);
        if (used.has(t) || built.get(t)?.completed == null || tileDistance(t,center,config.size)>14) throw new Error('Invalid village house');
        used.add(t);return t;
      });
      if (houses[0]!==center || names.has(name) || built.get(center)!.completed!>founded) throw new Error('Invalid village center');
      names.add(name);
      const farms = array(v.farms,n,'farms').map(value=>{
        const f = object(value,'farm'), tile = land(f.tile);
        if (used.has(tile) || built.has(tile) || ![1,2].includes(grid.terrain[tile]) ||
          !houses.some(h=>tileDistance(h,tile,config.size)<=6)) throw new Error('Invalid farm');
        used.add(tile);
        return { tile, planted: integer(f.planted,founded,tick,'planting date'),
          growth:integer(f.growth,0,3,'crop growth'), harvests:integer(f.harvests,0,tick,'harvests') };
      });
      const roads = array(v.roads,n,'roads').map((value):[number,number]=>{
        const pair=array(value,2,'road'), a=land(pair[0]), b=land(pair[1]);
        if (tileDistance(a,b,config.size)!==1 || grid.paths[a]!==PATH_LIMIT || grid.paths[b]!==PATH_LIMIT) throw new Error('Invalid road');
        return [a,b];
      });
      const harvested = integer(v.harvested,0,ledger.regrown.food,'village harvest');
      const lastHarvest = v.lastHarvest === null ? null : integer(v.lastHarvest,founded,tick,'harvest date');
      if (Boolean(harvested)!==(lastHarvest!==null)) throw new Error('Invalid harvest total');
      const materials = regional && v.materials !== undefined ? integer(v.materials,1,PROJECT_COST,'project progress') : undefined;
      let boat;
      if(v.boat!==undefined) {
        if(!maritime || houses.length<2) throw new Error('Invalid boatbuilding village');
        const b=object(v.boat,'boatbuilding');
        const studies=integer(b.studies,1,STUDY_DAYS,'boatbuilding studies');
        const learned=b.learned===null?null:integer(b.learned,Math.max(founded,state.boatbuildingAfter!+1),tick,'discovery date');
        const inventor=b.inventor===null?null:integer(b.inventor,1,agents.length,'inventor');
        const timber=integer(b.timber,0,TIMBER_COST,'boat timber');
        if((studies===STUDY_DAYS)!==(learned!==null) || !!inventor!==!!learned || (timber && !learned)) throw new Error('Invalid boatbuilding progress');
        let yard;
        if(b.yard!==undefined) {
          if(!construction || !learned || tick<=state.shipyardsAfter!) throw new Error('Invalid shipyard');
          const y=object(b.yard,'shipyard');
          const shore=land(y.shore), berth=integer(y.berth,0,n-1,'berth');
          if(grid.terrain[berth] || tileDistance(shore,berth,config.size)!==1 || tileDistance(shore,center,config.size)>SHORE_RANGE ||
            reserved.has(shore) || reserved.has(berth)) throw new Error('Invalid shipyard location');
          reserved.add(shore);reserved.add(berth);
          const used=integer(y.used,0,TIMBER_COST,'timber used');
          const lastWork=y.lastWork===null?null:integer(y.lastWork,Math.max(learned,state.shipyardsAfter!)+1,tick,'shipyard work');
          if(used+timber!==TIMBER_COST || !!used!==!!lastWork) throw new Error('Invalid shipyard wood ledger');
          let vessel;
          if(y.vessel!==undefined) {
            const ship=object(y.vessel,'boat');
            const builder=integer(ship.builder,1,agents.length,'shipbuilder');
            if(used!==TIMBER_COST || !lastWork || ship.launched!==lastWork || ship.owner!==center ||
              ship.capacity!==PASSENGERS || ship.name!==vesselName(center,name)) throw new Error('Invalid launched boat');
            vessel={name:ship.name,owner:center,capacity:PASSENGERS,builder,launched:lastWork};
          }
          let voyage:Voyage|undefined;
          if(y.voyage!==undefined) {
            if(!sailing || !vessel) throw new Error('Voyage without a boat');
            const trip=object(y.voyage,'voyage');
            const phase=tag(trip.phase,['boarding','sailing','landing','arrived'] as const,'voyage phase');
            const origin=integer(trip.origin,0,n-1,'departure shore'), start=integer(trip.start,0,n-1,'departure berth');
            const destination=land(trip.destination),region=string(trip.region,80,'destination');
            const since=integer(trip.since,Math.max(vessel.launched,state.sailingAfter!),tick,'voyage date');
            const tile=integer(trip.tile,0,n-1,'boat position');
            const course=trip.course;
            if(typeof course!=='string' || course.length>n || /[^NWES]/.test(course) ||
              tileDistance(origin,start,config.size)!==1 || (phase==='boarding' && !grid.terrain[origin])) throw new Error('Invalid sailing route');
            const step=integer(trip.step,0,course.length,'distance sailed');
            let pos=start;
            for(let index=0;index<=course.length;index++) {
              if((index===step && tile!==pos) || (index>=step && grid.terrain[pos])) throw new Error('Invalid vessel location');
              if(index===course.length) break;
              const next=sailStep(pos,course[index],config.size);
              if(next<0 || next>=n || tileDistance(pos,next,config.size)!==1) throw new Error('Invalid sailing route');
              pos=next;
            }
            const roster=(raw:unknown)=>array(raw,PASSENGERS,'crew').map(id=>integer(id,1,agents.length,'sailor'));
            const crew=roster(trip.crew),landed=roster(trip.landed);
            const all=[...crew,...landed];
            if(tileDistance(pos,destination,config.size)!==1 || all.length>PASSENGERS || new Set(all).size!==all.length ||
              (phase==='boarding' && step!==0) || (phase!=='boarding' && !all.length) ||
              (phase!=='landing' && phase!=='arrived' && landed.length) ||
              ((phase==='arrived' || phase==='landing') && step!==course.length) ||
              (phase==='arrived' && crew.length) || ((phase==='sailing'||phase==='landing') && !crew.length))
              throw new Error('Invalid voyage progress');
            for(const id of crew) {
              const a=agents[id-1];
              if(aboard.has(id) || a.death || a.tile!==tile || a.decision?.reason!=='sailing' || a.decision.tile!==tile)
                throw new Error('Invalid passenger');
              aboard.add(id);
            }
            voyage={phase,origin,start,destination,region,since,tile,course,step,crew,landed};
          }
          yard={shore,berth,used,lastWork,...(vessel?{vessel}:{}),...(voyage?{voyage}:{})};
        }
        boat={studies,learned,inventor,timber,...(yard?{yard}:{})};
      }
      return { center, name, founded, houses, farms, roads, harvested, lastHarvest, ...(materials ? { materials } : {}),...(boat?{boat}:{}) };
    });
    if (state.villages.reduce((n,v)=>n+v.harvested,0)>ledger.regrown.food) throw new Error('Invalid total crop yield');
  }
  if(sailing && agents.some(a=>!grid.terrain[a.tile] && !aboard.has(a.id))) throw new Error('Person at sea without a boat');
  const timber=state.villages?.reduce((sum,v)=>sum+(v.boat?.timber??0)+(v.boat?.yard?.used??0),0)??0;
  if (woodStock+timber !== grid.terrain.reduce((sum, terrain) => sum + woodCapacity(terrain), 0) + ledger.woodRegrown) throw new Error('Imbalanced wood ledger');
  if (!prior && obj.god !== undefined) {
    const g = object(obj.god, 'God mode');
    const alive = (raw: unknown) => {
      const id = integer(raw, 1, count, 'living person');
      if (agents[id - 1].death) throw new Error('Person is deceased');
      return id;
    };
    const immortal = array(g.immortal, living.length, 'immortals').map(alive);
    if (new Set(immortal).size !== immortal.length || typeof g.protection !== 'boolean' || typeof g.needs !== 'boolean') {
      throw new Error('Invalid God mode settings');
    }
    state.god = { controlled: g.controlled === null ? null : alive(g.controlled), immortal, protection: g.protection, needs: g.needs };
  }
  if(planet) {
    if(await stateDigest(state)!==envelope.digest) throw new Error('Checkpoint digest mismatch');
  } else if (legacy) {
    // Recreate the validated v10 payload for checksum verification before enabling the new rules.
    const payload = canonicalPayload(state);
    const { socialAfter, ...oldConfig } = config;
    const previous = ({ social, ...rest }: Agent) => rest;
    const old = { ...payload, config: oldConfig, agents: payload.agents.map(previous), archive: payload.archive.map(previous) };
    if (await digestOf([expected, old]) !== envelope.digest) throw new Error('Checkpoint digest mismatch');
  } else if (await digestOf([expected, canonicalPayload(state)]) !== envelope.digest) throw new Error('Checkpoint digest mismatch');
  if(regional && !sailing) state.sailingAfter=tick;
  if(regional && !construction) state.shipyardsAfter=tick;
  if(regional && !maritime) state.boatbuildingAfter=tick;
  if (upgrade) upgradeNames(state);
  if (preVillage && tick>24) config.villagesAfter=tick;
  return state;
}
