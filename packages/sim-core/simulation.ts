import { voyages, invalidateCharts, landingJobs } from './voyages.ts';
import { boatJobs, deliverTimber, workAtYard } from './boatbuilding.ts';
import { captureGrid, setTile, beginEdit, stocks, startStream, drain } from './changes.ts';
import { ZONE, dormant, ecosystems, recovery } from './ecosystems.ts';
import { collectMaterial, hasProject, projectJobs } from './projects.ts';
import { activeAfter, growVillages, villageWork } from './villages.ts';
import { brushArea, directIntent, intervene, readCommand } from './authority.ts';
import type { GodCommand, Order } from './authority.ts';
import { experience, socialDay } from './personality.ts';
import { resolveConfig } from './config.ts';
import { ADULT_AGE, CAUSES, CHRONICLE_LIMIT, DAYS_PER_YEAR, DIVINE_COOLDOWN, DIVINE_LIMIT, DIVINE_POWERS, DIVINE_RADIUS, HOURS_PER_DAY, HOURS_PER_YEAR, LAND, LOAD_LIMIT, MASSIVE, MAX_DEBT, MAX_HEALTH, MAX_TICK, PATH_LIMIT, SHELTER_WOOD, SIGN_LIMIT, SIGN_MEMORY, SOIL_LIMIT, ageAt, gameCapacity, seasonAt, woodCapacity } from './model.ts';
import type { Agent, Cause, Divine, EventFact, Intent, Shelter, State, Summary, WorldEvent } from './model.ts';
import { bucket, canShare, socialOptions, visitFamilies } from './community.ts';
import { conflictOptions, fight } from './conflict.ts';
import { businessOptions, foundBusinesses, handOver, marketAction, marketIndex, ownerIndex, tidyBusinesses } from './economy.ts';
import { catchIllness } from './health.ts';
import { choosePlans } from './plans.ts';
import { spreadFaiths } from './religion.ts';
import { discoverTechnologies, formGovernments } from './society.ts';
import { tileDistance } from './spatial.ts';
import { neighbors } from './spatial.ts';
import { mix32 } from './random.ts';
import { RouteSearch, decide, firstStep, observe, RELIEF, RESOURCES } from './policy.ts';
import { generate } from './worldgen.ts';

type IntentEntry = { agent: Agent; choice: Intent; step?:number };
const MARKET_ACTIONS = new Set(['trade', 'steal', 'stock', 'withdraw']);

function lastSign(state: State): number | null {
  for (let i=state.divine.length-1; i>=0; i--) {
    const act = state.divine[i];
    if (act.power !== 'god' || act.command.type === 'sign') return act.tick;
  }
  return null;
}

export function totalStock(stock:Uint8Array) {
  let sum=0;
  for(let i=0;i<stock.length;i++) sum+=stock[i];
  return sum;
}

/** Read the current world or a historical snapshot without a live engine. */
export function summarize(state: State): Summary {
  const { grid, agents, tick, businesses, tallies } = state;
  const onLand = { food: 0, water: 0 }, carried = { food: 0, water: 0 }, stored = { food: 0, water: 0 };
  for (const resource of RESOURCES) {
    onLand[resource] = stocks(grid)?.[resource] ?? totalStock(grid[resource]);
    for (const agent of agents) carried[resource] += agent[resource];
    for (const shop of businesses) stored[resource] += shop.stock[resource];
  }
  const deathsBy = Object.fromEntries(CAUSES.map(cause => [cause, 0])) as Record<Cause, number>;
  let deaths = 0, sick = 0, females = 0, males = 0, believers = 0, wellFed = 0;
  for (const agent of agents) {
    if (!agent.death) {
      if (agent.sick) sick++;
      if (agent.sex === 'female') females++; else males++;
      if (agent.religion !== null) believers++;
      if (agent.food > 0 && agent.water > 0 && agent.hunger < 400 && agent.thirst < 400) wellFed++;
    } else { deaths++; deathsBy[agent.death.cause]++; }
  }
  const days = Math.floor(tick / HOURS_PER_DAY);
  return { tick, year: 1 + Math.floor(days / DAYS_PER_YEAR), day: 1 + days % DAYS_PER_YEAR,
    hour: tick % HOURS_PER_DAY, living: agents.length - deaths, deaths, deathsBy, females, males, sick, supplied: wellFed, believers,
    births: agents.reduce((n, a) => n + Number(Boolean(a.parents)), 0),
    generation: agents.reduce((max, a) => Math.max(max, a.generation), 1), shelters: state.shelters.filter(s => s.completed !== null).length,
    businesses: businesses.filter(shop => shop.closed === null).length, businessesFounded: businesses.length,
    technologies: state.tech.length+Number(!!state.villages?.some(v=>v.boat?.learned)), governments: state.governments.length, religions: state.religions.length,
    season: seasonAt(tick), game: stocks(grid)?.game ?? totalStock(grid.game),
    nextSign: (lastSign(state) ?? -DIVINE_COOLDOWN) + DIVINE_COOLDOWN,
    ...tallies, populationLimit: state.config.populationLimit, atCapacity: agents.length - deaths >= state.config.populationLimit, onLand, carried, stored };
}

// Copy each typed layer directly. Structured cloning large nested buffers can
// allocate an additional serialized copy of the entire planet.
function copyState(state:State):State {
  if(state.config.size!==MASSIVE) return structuredClone(state);
  return {...copyDetails(state),grid:copyGrid(state.grid)};
}

function copyDetails({grid,agents,...rest}:State) {
  return {...structuredClone(rest),agents:agents.map(a=>({
    ...displayPerson(a),goal:a.goal,discoveries:a.discoveries,
    memory:a.memory.map(record=>({...record}))
  }))};
}

function checkpoint(state:State) {
  const tick=state.tick;
  if(state.config.size!==MASSIVE) {
    const saved=copyState(state);
    return {tick,restore:()=>copyState(saved)};
  }
  const details=copyDetails(state), restoreGrid=captureGrid(state.grid);
  return {tick,restore:()=>({...structuredClone(details),grid:restoreGrid()})};
}

function copyGrid(grid:State['grid']) {
  return Object.fromEntries(Object.entries(grid).map(([key,bytes])=>[key,bytes.slice()])) as State['grid'];
}

// Keep the UI independent of live decisions and social memories without
// serializing the entire route memory of every person on each update.
function displayPerson(agent:Agent):Omit<Agent,'memory'|'goal'|'discoveries'> {
  const {memory,goal,discoveries,social,parents,partners,plan,decision,death,...person}=agent;
  return {...person,partners:partners.slice(),parents:parents && [...parents],
    plan:plan && {...plan},decision:decision && {...decision},death:death && {...death},
    social:{...social,bonds:social.bonds.map(b=>({...b})),moments:social.moments.map(m=>({...m}))}};
}

export class Simulation {
  #state: State;
  readonly #route=new RouteSearch();
  // The roster retains stable IDs for ancestry. Only this ordered subset takes turns.
  #living: Agent[];
  // These sets are derived on restore. Their iteration order cannot affect any tile or event.
  readonly #recharge = { food: new Set<number>(), water: new Set<number>() };
  readonly #soil = new Set<number>();
  readonly #wood = new Set<number>();
  readonly #herds = new Set<number>();
  readonly #sites = new Map<number, Shelter>();
  readonly #undo: Array<{ state: State; revert?:(visit:(tile:number)=>void)=>void }> = [];
  #failed = false;
  readonly #snapshots: ReturnType<typeof checkpoint>[] = [];
  readonly #snapshotEvery: number;

  private constructor(state: State) {
    this.#state = state;
    this.#living = state.agents.filter(a => !a.death);
    // Smaller islands can afford more frequent snapshots; huge islands take fewer.
    this.#snapshotEvery = state.config.size === 128 ? 50 : state.config.size === 256 ? 100 : 200;
    for (const site of state.shelters) this.#sites.set(site.tile, site);
    this.#rebuildIndexes();
  }

  static create(config?: unknown): Simulation {
    return new Simulation(generate(resolveConfig(config)));
  }

  /** Hosts must validate imported snapshots with sim-format before restoring them. */
  static restore(state: State): Simulation {
    return new Simulation(copyState(state));
  }

  /**
   * Rebuilds a world from its configuration, re-applying the logged divine acts at the ticks they happened.
   * Hosts use this to check that a run with signs still reproduces exactly.
   */
  static replay(target: State): Simulation {
    return Simulation.replayFor(target, target.tick);
  }

  /** A god changes conditions and leaves signs. Nobody is forced to believe or choose anything. */
  act(power: Divine, tile: number): WorldEvent[] {
    this.#check();
    if (!DIVINE_POWERS.includes(power)) throw new Error('Unknown sign.');
    const state = this.#state;
    if (!Number.isSafeInteger(tile) || tile < 0 || tile >= state.grid.terrain.length || !state.grid.terrain[tile]) {
      throw new Error('Place the sign on land.');
    }
    const last = lastSign(state);
    if (last !== null && state.tick - last < DIVINE_COOLDOWN) return [];
    if (state.divine.length >= DIVINE_LIMIT && state.divine.filter(act => act.power !== 'god').length >= DIVINE_LIMIT) return [];
    return this.#apply(power, tile);
  }

  /** Keep short-lived, same-hour undo separate from the saved replay timeline. */
  get canUndo(): boolean { return this.#undo.length > 0; }
  undo(): void {
    this.#check();
    const before = this.#undo.pop();
    if (!before) throw new Error('Nothing to undo this hour.');
    this.#restore(before.state, before.revert);
  }

  intervene(input: GodCommand, reversible = false): WorldEvent[] {
    this.#check();
    const state = this.#state;
    const cmd = readCommand(input, state.config.size, state.agents.length + Number(input.type === 'create'));
    const save = reversible && cmd.type !== 'order';
    const edit = save ? beginEdit(state.grid) : undefined;
    const before = !save ? null : edit
      ? { ...copyDetails(state), grid:state.grid }
      : this.snapshot();
    let events:WorldEvent[];
    try { events = this.#intervene(cmd); }
    finally { edit?.finish(); }
    if (before) {
      if (this.#undo.length >= (state.config.size===MASSIVE?3:8)) this.#undo.shift();
      this.#undo.push({state:before,revert:edit?.revert});
    }
    if (!reversible) this.#undo.length = 0;
    return events;
  }

  #intervene(cmd: GodCommand): WorldEvent[] {
    const state = this.#state;
    if (cmd.type === 'sign') {
      if (!state.grid.terrain[cmd.tile]) throw new Error('Choose dry land.');
      return this.#apply(cmd.power, cmd.tile, cmd);
    }
    if (cmd.type === 'order') {
      if (state.tick >= MAX_TICK) throw new Error('Maximum simulation tick reached.');
      if (state.god?.controlled !== cmd.id) throw new Error('Possess this person first.');
      const a = state.agents[cmd.id - 1];
      const choice = directIntent(a, state.config.size, cmd.action);
      if(!state.grid.terrain[a.tile]) throw new Error('Aboard ship. Press Play to sail or wait for landfall.');
      if(cmd.action==='board' && (a.sick || ageAt(a,state.tick+1)<ADULT_AGE || !state.villages?.some(v=>{
        const trip=v.boat?.yard?.voyage;
        return trip?.phase==='boarding' && trip.origin===a.tile && trip.crew.length<v.boat!.yard!.vessel!.capacity;
      }))) throw new Error('Board with a healthy adult at a departure shore with an open seat.');
      if (!state.grid.terrain[choice.tile]) throw new Error(state.config.size===MASSIVE?'Open water. Board a boat from shore.':'Open water. Teleport to land across the sea.');
      state.divine.push({ tick: state.tick, tile: a.tile, power: 'god', command: cmd });
      try { return this.#applyTick(cmd.action); }
      catch (error) { this.#failed = true; throw error; }
    }
    if (cmd.type === 'smite') {
      const agent = state.agents[cmd.id-1];
      if (!agent || agent.death) throw new Error('Choose a living person.');
      if(!state.grid.terrain[agent.tile]) throw new Error('Wait until the boat lands.');
      if (state.god?.protection || state.god?.immortal.includes(agent.id)) throw new Error('Lift immortality before passing judgment.');
      const { tick } = state;
      const events: WorldEvent[] = [];
      this.#die(agent, 'judgment', tick, fact => {
        events.push({ ...fact, tick, seq: state.nextEvent++ });
        experience(state, fact, tick);
      });
      this.#living = this.#living.filter(a => !a.death);
      state.divine.push({ tick, tile: agent.tile, power:'god', command:cmd });
      this.#record(events);
      return events;
    }
    const result = intervene(state, cmd, this.#living);
    if (cmd.type === 'paint') {
      for (const tile of brushArea(cmd.tiles,cmd.radius,state.config.size)) this.#indexTile(tile);
    }
    if (cmd.type === 'create' || (cmd.type === 'person' && cmd.action === 'revive')) this.#living = state.agents.filter(a => !a.death);
    state.divine.push({ tick: state.tick, tile: result.tile, power: 'god', command: cmd });
    const events: WorldEvent[] = [{ kind: 'miracle', ...result, tick: state.tick, seq: state.nextEvent++ }];
    this.#record(events);
    return events;
  }

  #apply(power: Divine, tile: number, command?: GodCommand): WorldEvent[] {
    const state = this.#state, { grid } = state;
    const events: WorldEvent[] = [];
    const sign = (food: number, water: number) => {
      events.push({ kind: 'sign', power, tile, food, water, tick: state.tick, seq: state.nextEvent++ });
    };
    if (command) state.divine.push({ tick: state.tick, power: 'god', tile, command });
    else { this.#undo.length = 0; state.divine.push({ tick: state.tick, power, tile }); }
    if (power === 'omen') {
      state.signs.push({ tile, tick: state.tick });
      if (state.signs.length > SIGN_LIMIT) state.signs.splice(0, state.signs.length - SIGN_LIMIT);
      sign(0, 0);
      this.#record(events);
      return events;
    }
    const resource = power === 'blight' ? 'food' : power === 'rain' ? 'water' : 'food';
    let gained = 0, lost = 0;
    for (const cell of this.#region(tile)) {
      const cap = resource === 'food' ? grid.foodCap[cell] : grid.waterCap[cell];
      if (power === 'blight') {
        const removed = Math.min(command ? 14 : 2, grid[resource][cell]);
        if (!removed) continue;
        setTile(grid,resource,cell,grid[resource][cell] - removed);
        state.ledger.lost[resource] += removed;
        lost += removed;
        if (state.config.replenishment) this.#recharge[resource].add(cell);
      } else {
        // Rain and bounty enrich the land itself, so even a full tile can hold more afterwards.
        const limit = resource === 'food' ? 14 : 19;
        const cap = resource === 'food' ? grid.foodCap[cell] : grid.waterCap[cell];
        if (!cap && !command) continue;
        const target = command ? limit : Math.min(limit, cap + 2);
        const added = Math.min(command ? limit : 2, target - grid[resource][cell]);
        if (added <= 0) continue;
        setTile(grid,resource,cell,grid[resource][cell] + added);
        if (resource === 'food') setTile(grid,'foodCap',cell,Math.max(cap,target));
        else setTile(grid,'waterCap',cell,Math.max(cap,target));
        state.ledger.granted[resource] += added;
        gained += added;
        if (!state.config.replenishment) continue;
        if (grid[resource][cell] < Math.max(cap, target)) this.#recharge[resource].add(cell);
        else this.#recharge[resource].delete(cell);
      }
    }
    if (command && power === 'rain') {
      for (const a of this.#living) for (const obs of a.memory) obs.waterSource = grid.waterCap[obs.tile] > 0;
    }
    sign(resource === 'food' ? gained - lost : 0, resource === 'water' ? gained : 0);
    this.#record(events);
    return events;
  }

  /** Soil rests slowly; hard gathering leaves ground that recovers over weeks. */
  #restSoil(tick: number): void {
    const { grid } = this.#state;
    for (const tile of this.#soil) {
      // Building a farm can also reset the soil between recovery days.
      if (!grid.soil[tile]) { this.#soil.delete(tile); continue; }
      if ((tile + tick) % 7) continue;
      setTile(grid,'soil',tile,grid.soil[tile]-1);
      if (!grid.soil[tile]) this.#soil.delete(tile);
    }
  }

  /** Herds grow slowly where they already live, never beyond what the land can carry. */
  #breedHerds(): void {
    const { grid, ledger } = this.#state;
    for (const tile of this.#herds) {
      const cap = gameCapacity(grid.terrain[tile]);
      if (grid.game[tile] >= cap) continue;
      setTile(grid,'game',tile,grid.game[tile]+1);
      ledger.game.regrown++;
    }
  }

  /** Herds wander to neighboring land, so game is never in the same place for long. */
  #moveHerds(tick: number): void {
    const { grid, config } = this.#state;
    // An earlier move can raise a later herd to two. Test its size only
    // when its turn arrives, but skip sorting tiles outside today's group.
    const turns:number[]=[];
    for (const tile of this.#herds) if ((tile+tick)%3===0) turns.push(tile);
    for (const tile of turns.sort((a,b)=>a-b)) {
      if (grid.game[tile] < 2) continue;
      const to = neighbors(tile, config.size).filter(next => grid.terrain[next] && grid.game[next] < gameCapacity(grid.terrain[next]))
        .sort((a, b) => grid.game[a] - grid.game[b] || a - b)[0];
      if (to === undefined) continue;
      setTile(grid,'game',tile,grid.game[tile]-1);
      setTile(grid,'game',to,grid.game[to]+1);
      this.#herds.add(to);
      if (!grid.game[tile]) this.#herds.delete(tile);
    }
  }

  /** Keep the first of each event kind and the newest events. */
  #record(events: WorldEvent[]): void {
    const log = this.#state.chronicle;
    for (const event of events) log.push(event);
    if (log.length <= CHRONICLE_LIMIT) return;
    // Drop the oldest duplicates together, keeping the first of each kind.
    const seen = new Set<string>();
    let excess = log.length - CHRONICLE_LIMIT, kept = 0, read = 0;
    while (excess) {
      const event = log[read++];
      if (seen.has(event.kind)) excess--;
      else { seen.add(event.kind); log[kept++] = event; }
    }
    log.splice(kept, read - kept);
  }

  #region(center: number): number[] {
    const { size } = this.#state.config;
    const x0 = center % size, y0 = Math.floor(center / size), cells: number[] = [];
    for (let dy = -DIVINE_RADIUS; dy <= DIVINE_RADIUS; dy++) for (let dx = -DIVINE_RADIUS; dx <= DIVINE_RADIUS; dx++) {
      const x = x0 + dx, y = y0 + dy;
      if (x < 0 || y < 0 || x >= size || y >= size) continue;
      const tile = y * size + x;
      if (this.#state.grid.terrain[tile]) cells.push(tile);
    }
    return cells;
  }

  get tick(): number { this.#check(); return this.#state.tick; }

  snapshot(): State { this.#check(); return copyState(this.#state); }

  /** One ordered consumer. Full snapshots remain independent for saves and history. */
  frame(reset=false) {
    this.#check();
    const {grid,...metadata}=this.#state;
    const full=reset || !stocks(grid);
    if (full) startStream(grid);
    return {
      state: structuredClone(metadata),
      summary: this.summary(),
      totals: {...stocks(grid)!},
      map: full ? {grid:copyGrid(grid)} : {patch:drain(grid)},
    };
  }

  /** Compact live updates. Saves, baseline digests and replay still use full agents. */
  displayFrame() {
    this.#check();
    const {grid,agents,config,villages,shelters,businesses,governments,religions,signs,god,chronicle,divine}=this.#state;
    const totals=stocks(grid);
    if(!totals) throw new Error('Display update before baseline');
    const state={
      ...structuredClone({config,villages,shelters,businesses,governments,religions,signs,god,
        chronicle:chronicle.slice(-400),divine:divine.slice(-8)}),
      agents:agents.map(displayPerson)
    };
    return {state,summary:this.summary(),totals:{...totals},map:{patch:drain(grid)}};
  }

  recentEvents() { return structuredClone(this.#state.chronicle); }

  inspect(id: number): Agent | null {
    this.#check();
    const agent = this.#state.agents[id - 1];
    return agent ? structuredClone(agent) : null;
  }

  summary(): Summary {
    this.#check();
    return summarize(this.#state);
  }

  #check(): void {
    if (this.#failed) throw new Error('The engine stopped during a tick; restore a verified checkpoint.');
  }

  step(): WorldEvent[] {
    this.#check();
    if (this.#state.tick >= MAX_TICK) throw new Error('Maximum simulation tick reached.');
    try { return this.#applyTick(); }
    catch (error) { this.#failed = true; throw error; }
  }

  #applyTick(order?: Order): WorldEvent[] {
    this.#undo.length = 0;
    const state = this.#state;
    const { grid, config, agents, ledger } = state;
    const tick = state.tick + 1;
    const events: WorldEvent[] = [];
    const emit = (fact: EventFact) => {
      events.push({ ...fact, tick, seq: state.nextEvent++ });
      experience(state, fact, tick);
    };
    const viability = voyages(state,this.#living,tick,emit,order==='board'?state.god?.controlled??undefined:undefined);
    const beforeBirths = agents.length;
    let died = false;
    for (const agent of viability) if (agent.plan !== null && agent.plan.until <= tick) agent.plan = null;
    choosePlans(state, viability, this.#sites, tick);
    const season = seasonAt(tick);
    const growth = season === 'spring' ? 80 : season === 'summer' ? 100 : season === 'autumn' ? 130 : 300;
    for (const resource of RESOURCES) {
      if (!config.replenishment) continue;
      const base = (resource === 'food' ? 10 : 3) * 100 / config.replenishment;
      const cap = resource === 'food' ? grid.foodCap : grid.waterCap;
      for (const tile of this.#recharge[resource]) {
        if (resource === 'water' && dormant(grid,tile,season) && !state.tech.includes('fire')) continue;
        const localGrowth = grid.biome ? recovery(grid.biome[tile],season,resource==='water') : growth;
        const coast = resource === 'water' && grid.terrain[tile] === LAND.coast;
        const period = Math.max(1, Math.ceil(base * localGrowth * (resource === 'food' ? 1 + grid.soil[tile] / 2 : coast ? 0.6 : 1) / 100));
        if ((tick + tile) % period !== 0) continue;
        setTile(grid,resource,tile,grid[resource][tile]+1);
        ledger.regrown[resource]++;
        if (grid[resource][tile] === cap[tile]) this.#recharge[resource].delete(tile);
      }
    }
    if (tick % HOURS_PER_DAY === 3) this.#restSoil(tick);
    for (const tile of this.#wood) {
      if (dormant(grid,tile,season)) continue;
      const days = grid.biome ? ecosystems[grid.biome[tile]].woodDays : 10;
      const period = days * HOURS_PER_DAY * (grid.terrain[tile] === LAND.forest ? 1 : 2);
      if ((tick + tile) % period !== 0) continue;
      setTile(grid,'wood',tile,grid.wood[tile]+1);
      ledger.woodRegrown++;
      if (grid.wood[tile] === woodCapacity(grid.terrain[tile])) this.#wood.delete(tile);
    }
    if (tick % (7 * HOURS_PER_DAY) === 12) this.#breedHerds();
    if (tick % HOURS_PER_DAY === 7) this.#moveHerds(tick);

    const intents: IntentEntry[] = [];
    const people = bucket(viability);
    const occupancy = new Map([...people].map(([tile, group]) => [tile, group.length]));
    for (const agent of viability) {
      if (state.god?.needs) { observe(state, agent, tick, emit); continue; }
      const child = ageAt(agent, tick) < ADULT_AGE;
      agent.hunger = Math.min(MAX_DEBT, agent.hunger + (child ? 8 : 11));
      const heat = grid.biome?.[agent.tile] === ZONE.desert && season === 'summer' ? 4 : 0;
      agent.thirst = Math.min(MAX_DEBT, agent.thirst + (child ? 12 : 16) + heat);
      agent.fatigue = Math.min(MAX_DEBT, agent.fatigue + 6);
      observe(state, agent, tick, emit);
    }
    // Residents can help on any number of projects, but start only one house of their own.
    const starters = tick > activeAfter(state) ? new Set(state.shelters.map(s=>s.builders[0])) : null;
    const plots = new Set(state.villages?.flatMap(v=>v.farms.map(f=>f.tile)));
    const villageJobs = villageWork(state, this.#sites, tick);
    landingJobs(state,viability,tick,villageJobs);
    projectJobs(state, viability, tick, villageJobs);
    boatJobs(state,viability,tick,villageJobs,emit,
      order==='shipyard' && state.god?.controlled ? agents[state.god.controlled-1].tile : undefined);
    const market = marketIndex(state.businesses), owners = ownerIndex(state.businesses);
    for (const agent of viability) {
      if (state.god?.controlled === agent.id) {
        intents.push({ agent, choice: directIntent(agent, config.size, order) });
        continue;
      }
      const options = [
        ...socialOptions(state, agent, people, this.#sites, tick, !starters?.has(agent.id) && !plots.has(agent.tile)),
        ...conflictOptions(state, agent, people, tick),
        ...businessOptions(state, agent, market, owners, tick),
      ];
      const job = villageJobs.get(agent.id);
      if (job) options.push(job);
      // A sick person mostly rests, but still eats, drinks or flees danger when it matters more.
      if (agent.sick) options.push({ kind: 'rest', reason: 'illness', score: 95 + agent.severity * 5, tile: agent.tile, resource: null });
      const home = agent.home === null ? undefined : state.governments.find(entry => entry.tile === agent.home);
      const bonus = home && grid.claims[agent.tile] === home.id ? 4 : 0;
      const route=this.#route;
      const choice=decide(agent, config.size, tick, occupancy, options,
        agent.religion === null ? null : state.religions[agent.religion - 1]?.tenet ?? null, state.signs, bonus, route);
      intents.push({agent,choice,step:route.step});
    }

    for (const { agent, choice, step } of intents) {
      if (choice.kind !== 'move') continue;
      // A sign in the sky can be seen from afar, so walking to it may cross land nobody has visited yet.
      const marked = state.signs.some(mark => mark.tile === choice.tile && tick - mark.tick <= SIGN_MEMORY);
      const extended=marked || choice.reason==='village';
      const to = state.god?.controlled === agent.id ? choice.tile :
        !extended && step!==undefined ? step : firstStep(agent, choice.tile, config.size, tick,
          extended ? cell => grid.terrain[cell] !== LAND.ocean : undefined);
      const applied = to !== null && tileDistance(agent.tile,to,config.size)===1 && !!grid.terrain[to];
      if (applied) {
        const kind = grid.terrain[to];
        const base = kind === LAND.highland ? 7 : 3;
        if (!state.god?.needs) agent.fatigue = Math.min(MAX_DEBT, agent.fatigue + Math.max(1, base - grid.paths[to]) + (dormant(grid,to,season) ? 2 : 0));
        if (grid.paths[to] < PATH_LIMIT) setTile(grid,'paths',to,grid.paths[to]+1);
        agent.tile = to;
      }
      agent.goal = applied && to !== choice.tile ? choice.tile : null;
      agent.decision = { ...choice, tick, outcome: applied ? 'applied' : 'unavailable' };
    }
    // No fixed founder always wins a stock race. Rotate over the current ascending live IDs.
    const wounded = new Set<number>();
    for (let index = 0; index < intents.length; index++) {
      const { agent, choice } = intents[(index + (tick - 1) % intents.length) % intents.length];
      if (choice.kind === 'move') continue;
      const resource = choice.resource;
      let applied = true;
      if (choice.kind === 'gather' && resource) {
        const tools = resource === 'food' && hasProject(state,agent.tile,ZONE.volcanic);
        const take = (state.tech.includes('toolmaking') ? 2 : 1) + Number(tools);
        const room = LOAD_LIMIT - agent[resource];
        const fromLand = Math.min(take, grid[resource][agent.tile], room);
        const fromGame = fromLand === 0 && resource === 'food' && room > 0 ? Math.min(take - Number(tools), grid.game[agent.tile], room) : 0;
        applied = fromLand > 0 || fromGame > 0;
        if (fromLand) {
          setTile(grid,resource,agent.tile,grid[resource][agent.tile] - fromLand);
          agent[resource] += fromLand;
          if (config.replenishment) this.#recharge[resource].add(agent.tile);
          if (resource === 'food' && (agent.tile + tick) % 4 === 0 && grid.soil[agent.tile] < SOIL_LIMIT) {
            this.#soil.add(agent.tile);
            setTile(grid,'soil',agent.tile,grid.soil[agent.tile]+1);
          }
          if (!grid[resource][agent.tile]) emit({ kind: 'resource-depleted', agent: agent.id, tile: agent.tile, resource });
        } else if (fromGame) {
          setTile(grid,'game',agent.tile,grid.game[agent.tile]-fromGame);
          agent.food += fromGame;
          ledger.hunted.food += fromGame;
          ledger.gameHunted += fromGame;
          if (grid.game[agent.tile]) this.#herds.add(agent.tile);
          else this.#herds.delete(agent.tile);
        }
      } else if (choice.kind === 'consume' && resource) {
        applied = agent[resource] > 0;
        if (applied) {
          agent[resource]--;
          ledger.consumed[resource]++;
          const need = resource === 'food' ? 'hunger' : 'thirst';
          const preserved = resource === 'food' && hasProject(state,agent.tile,ZONE.desert);
          agent[need] = Math.max(0, agent[need] - RELIEF[resource] - (preserved ? 40 : 0));
        }
      } else if (choice.kind === 'share' && resource) {
        const other = agents[(choice.target ?? 0) - 1];
        applied = Boolean(other && tileDistance(agent.tile, other.tile, config.size) <= 1 && canShare(agent, other, resource));
        if (applied && other) {
          agent[resource]--;
          other[resource]++;
          emit({ kind: 'shared', agent: agent.id, tile: agent.tile, recipient: other.id, resource });
        }
      } else if (choice.kind === 'attack') {
        const other = agents[(choice.target ?? 0) - 1];
        applied = Boolean(other) && fight(state, agent, other, choice, tick, wounded, emit);
      } else if (MARKET_ACTIONS.has(choice.kind)) {
        applied = marketAction(state, agent, choice, tick, emit);
      } else if (choice.kind === 'extract') {
        applied = collectMaterial(state,agent,tick,emit);
      } else if (choice.kind === 'collect-wood') {
        applied = agent.wood === 0 && grid.wood[agent.tile] > 0;
        if (applied) {
          agent.wood++;
          setTile(grid,'wood',agent.tile,grid.wood[agent.tile]-1);
          if (grid.wood[agent.tile] < woodCapacity(grid.terrain[agent.tile])) this.#wood.add(agent.tile);
        }
      } else if (choice.kind === 'build') {
        applied = choice.reason==='shipyard' ? workAtYard(state,agent,tick,emit) :
          choice.reason==='boatbuilding' ? deliverTimber(state,agent,tick,emit) : this.#contribute(agent, choice.tile, tick, emit);
      } else if (choice.kind === 'rest') {
        const sheltered = this.#sites.get(agent.tile)?.completed != null;
        const fire = sheltered && state.tech.includes('fire') ? 18 : 0;
        const winter = sheltered && seasonAt(tick) === 'winter' ? 12 : 0;
        agent.fatigue = Math.max(0, agent.fatigue - (sheltered ? 108 + fire + winter : 72));
      }
      agent.goal = null;
      agent.decision = { ...choice, tick, outcome: applied ? 'applied' : 'unavailable' };
    }

    for (const agent of viability) {
      if (state.god?.needs) agent.hunger = agent.thirst = agent.fatigue = 0;
      const hungry = agent.hunger >= 720, thirsty = agent.thirst >= 600;
      const illness = agent.sick ? agent.severity : 0;
      const damage = (hungry ? 18 : 0) + (thirsty ? 32 : 0) + (agent.fatigue >= 900 ? 4 : 0) + illness;
      if (damage) agent.health = Math.max(0, agent.health - damage);
      else if (agent.hunger < 360 && agent.thirst < 360 && agent.fatigue < 400) agent.health = Math.min(MAX_HEALTH, agent.health + 12);
      if (agent.sick) {
        agent.sick = Math.max(0,agent.sick - (hasProject(state,agent.tile,ZONE.rainforest) ? 2 : 1));
        if (!agent.sick) agent.severity = 0;
      }
      const violent = wounded.has(agent.id);
      // Exhaustion can compound other harm, but is not independently fatal under these rules.
      if (!agent.health && !hungry && !thirsty && !illness && !violent) agent.health = 1;
      const oldAge = ageAt(agent, tick) >= (63 + mix32(config.seed ^ agent.id ^ 0x8085) % 23) * HOURS_PER_YEAR;
      if (oldAge) agent.health = 0;
      if (state.god?.protection || state.god?.immortal.includes(agent.id)) agent.health = MAX_HEALTH;
      if (agent.health) continue;
      const cause: Cause = oldAge ? 'old-age' : violent ? 'violence' : hungry && thirsty ? 'multiple' : thirsty ? 'thirst' : hungry ? 'hunger' : 'illness';
      this.#die(agent, cause, tick, emit);
      died = true;
    }
    socialDay(state, viability, tick);
    visitFamilies(state, viability, tick, emit);
    catchIllness(state, viability, tick, emit);
    tidyBusinesses(state, tick, emit);
    foundBusinesses(state, viability, this.#sites, tick, emit);
    formGovernments(state, viability, this.#sites, tick, emit);
    discoverTechnologies(state, viability, this.#sites, tick, emit);
    spreadFaiths(state, viability, this.#sites, tick, emit);
    growVillages(state,viability,tick,emit,this.#recharge.food);
    if (died) this.#living = this.#living.filter(a => !a.death);
    for (let i = beforeBirths; i < agents.length; i++) this.#living.push(agents[i]);
    state.tick = tick;
    this.#record(events);
    // Keep the three most recent Massive checkpoints.
    if(config.size===MASSIVE && tick%this.#snapshotEvery===0 && this.#snapshots.length>=3) this.#snapshots.shift();
    if (tick % this.#snapshotEvery === 0 && this.#snapshots.length < (state.config.size === 128 ? 40 : state.config.size === 256 ? 30 : 20)) {
      this.#snapshots.push(checkpoint(state));
    }
    return events;
  }

  /** Re-executes a deterministic world from its configuration and re-applies logged divine acts. */
  static replayFor(target: State, until: number): Simulation {
    const sim = new Simulation(generate(resolveConfig(target.config), !!target.grid.biome));
    if(target.boatbuildingAfter!==undefined) sim.#state.boatbuildingAfter=target.boatbuildingAfter;
    else delete sim.#state.boatbuildingAfter;
    if(target.shipyardsAfter!==undefined) sim.#state.shipyardsAfter=target.shipyardsAfter;
    else delete sim.#state.shipyardsAfter;
    if(target.sailingAfter!==undefined) sim.#state.sailingAfter=target.sailingAfter;
    else delete sim.#state.sailingAfter;
    sim.#replayUntil(target, until);
    return sim;
  }

  // Orders consume one hour. All other interventions belong to the displayed hour,
  // including edits made after a snapshot was taken at that exact tick.
  #replayUntil(target: State, until: number): void {
    let index = this.#state.divine.length;
    for (;;) {
      const act = target.divine[index];
      if (act && act.tick === this.tick) {
        if (act.power === 'god') {
          if (act.command.type === 'order' && this.tick === until) return;
          this.#intervene(act.command);
        } else this.#apply(act.power, act.tile);
        index++;
      } else if (this.tick < until) this.#applyTick();
      else return;
    }
  }

  /**
   * Builds a read-only view of the world as it stood at `tick`, from the nearest kept snapshot,
   * without touching the live world. Returns null when no snapshot reaches that far back.
   */
  viewAt(tick: number): State | null {
    this.#check();
    if (!Number.isSafeInteger(tick) || tick < 0 || tick > this.#state.tick) throw new Error('Cannot look back to that time.');
    if (tick === this.#state.tick) return copyState(this.#state);
    let baseIndex = -1;
    for (let i = 0; i < this.#snapshots.length; i++) {
      if (this.#snapshots[i].tick <= tick) baseIndex = i;
      else break;
    }
    if (baseIndex < 0) return null;
    const copy = new Simulation(this.#snapshots[baseIndex].restore());
    copy.#replayUntil(this.#state, tick);
    // The temporary simulation owns the restored buffers exclusively.
    return copy.#state;
  }

  /** Restore the live world to an earlier snapshot and replay forward to exactly `tick`. */
  rewindTo(tick: number): void {
    this.#check();
    if (!Number.isSafeInteger(tick) || tick < 0 || tick > this.#state.tick) {
      throw new Error('Cannot look back to that time.');
    }
    if (tick === this.#state.tick) return;
    // Find the nearest snapshot at or before the target tick.
    let baseIndex = -1;
    for (let i = 0; i < this.#snapshots.length; i++) {
      if (this.#snapshots[i].tick <= tick) baseIndex = i;
      else break;
    }
    if (baseIndex < 0) throw new Error('No saved history reaches that far back.');
    // Discard snapshots newer than the target; they would no longer apply.
    this.#snapshots.splice(baseIndex + 1);
    // Rebuild the engine from the snapshot, then step forward tick by tick.
    const rebuilt = new Simulation(this.#snapshots[baseIndex].restore());
    rebuilt.#replayUntil(this.#state, tick);
    this.#undo.length = 0;
    this.#restore(rebuilt.#state);
  }

  #indexTile(tile:number) {
    const {grid,config}=this.#state;
    const sync=(index:Set<number>, active:boolean)=>active ? index.add(tile) : index.delete(tile);
    sync(this.#wood,grid.wood[tile]<woodCapacity(grid.terrain[tile]));
    sync(this.#soil,grid.soil[tile]>0);
    sync(this.#herds,grid.game[tile]>0);
    sync(this.#recharge.food,!!config.replenishment && grid.food[tile]<grid.foodCap[tile]);
    sync(this.#recharge.water,!!config.replenishment && grid.water[tile]<grid.waterCap[tile]);
  }

  #restore(state: State, revert?:(visit:(tile:number)=>void)=>void): void {
    this.#state = state;
    this.#living = state.agents.filter(a => !a.death);
    this.#sites.clear();
    for (const site of state.shelters) this.#sites.set(site.tile, site);
    invalidateCharts(state.grid.terrain);
    if (revert) revert(tile=>this.#indexTile(tile));
    else this.#rebuildIndexes();
  }

  /** Ticks at which a full world state was kept for looking back, oldest first. */
  history(): number[] { return this.#snapshots.map(s => s.tick); }

  /** Rebuild derived recharge, timber and herd sets after a rewind. */
  #rebuildIndexes(): void {
    this.#soil.clear();
    this.#wood.clear();
    this.#herds.clear();
    for (const resource of RESOURCES) this.#recharge[resource].clear();
    const state = this.#state;
    for (const resource of RESOURCES) {
      const cap = resource === 'food' ? state.grid.foodCap : state.grid.waterCap;
      if (!state.config.replenishment) continue;
      for (let tile = 0; tile < cap.length; tile++) {
        if (state.grid[resource][tile] < cap[tile]) this.#recharge[resource].add(tile);
      }
    }
    for (let tile = 0; tile < state.grid.wood.length; tile++) {
      if (state.grid.terrain[tile] && state.grid.wood[tile] < woodCapacity(state.grid.terrain[tile])) this.#wood.add(tile);
      if (state.grid.soil[tile]) this.#soil.add(tile);
      if (state.grid.game[tile] > 0) this.#herds.add(tile);
    }
  }

  #die(agent: Agent, cause: Cause, tick: number, emit: (fact: EventFact) => void) {
    const state = this.#state, { agents, ledger } = state;
    const viability = this.#living;
    if (state.god?.controlled === agent.id) state.god.controlled = null;
    agent.health = 0;
    agent.death = { tick, cause };
    agent.memory = [];
    agent.goal = null;
    const partnerId = agent.partners[0] ?? null;
    for (const id of agent.partners) {
      const partner = agents[id - 1];
      if (!partner) continue;
      partner.partners = partner.partners.filter(other => other !== agent.id);
      if (!partner.partners.length) partner.pairedAt = null;
    }
    agent.partners = [];
    agent.pairedAt = null;
    agent.plan = null;
    agent.sick = agent.severity = 0;
    agent.grudge = null;
    for (const other of viability) if (other.grudge === agent.id) other.grudge = null;
    ledger.woodLost += agent.wood;
    agent.wood = 0;
    for (const resource of RESOURCES) {
      ledger.lost[resource] += agent[resource];
      agent[resource] = 0;
    }
    emit({ kind: 'death', agent: agent.id, tile: agent.tile, cause });
    handOver(state, agent, partnerId, tick, emit);
  }

  #contribute(agent: Agent, tile: number, tick: number, emit: (fact: EventFact) => void): boolean {
    const { config, grid, shelters } = this.#state;
    if (!agent.wood || !grid.terrain[tile] || tileDistance(agent.tile, tile, config.size) > 1) return false;
    let site = this.#sites.get(tile);
    if (!site) {
      if (agent.tile !== tile || this.#state.villages?.some(v=>v.farms.some(f=>f.tile===tile))) return false;
      site = { tile, wood: 0, builders: [], completed: null };
      this.#sites.set(tile, site);
      shelters.push(site);
    }
    if (site.completed !== null || (site.wood === SHELTER_WOOD - 1 && site.builders.length === 1 && site.builders[0] === agent.id)) return false;
    agent.wood--;
    site.wood++;
    if (!site.builders.includes(agent.id)) site.builders.push(agent.id);
    if (site.wood === SHELTER_WOOD) {
      site.completed = tick;
      emit({ kind: 'shelter-built', agent: agent.id, tile, builders: [...site.builders] });
    }
    return true;
  }
}
