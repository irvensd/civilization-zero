import { childName } from './names.ts';
import { personality, sharingBonus, trust } from './personality.ts';
import { ADULT_AGE, BIRTH_INTERVAL, HOURS_PER_DAY, HOURS_PER_YEAR, MAX_HEALTH, SHELTER_WOOD, ageAt, partnerCapacity } from './model.ts';
import type { Agent, EventFact, Intent, Resource, Shelter, State } from './model.ts';
import { mix32 } from './random.ts';
import { neighbors } from './spatial.ts';

export type Buckets = Map<number, Agent[]>;
export function bucket(agents: Agent[]): Buckets {
  const result: Buckets = new Map();
  for (const agent of agents) {
    if (agent.death) continue;
    const cell = result.get(agent.tile);
    if (cell) cell.push(agent);
    else result.set(agent.tile, [agent]);
  }
  return result;
}
export const needFor = (a: Agent, resource: Resource) => resource === 'food' ? a.hunger : a.thirst;

export function canShare(donor: Agent, other: Agent, resource: Resource): boolean {
  return donor.id !== other.id && !other.death && donor[resource] >= 2 && needFor(donor, resource) < 290 &&
    other[resource] === 0 && needFor(other, resource) >= 285;
}

export function socialOptions(state: State, agent: Agent, people: Buckets, sites: ReadonlyMap<number, Shelter>, tick: number, mayStart = true): Intent[] {
  const { tile } = agent;
  const cells = [tile, ...neighbors(tile, state.config.size)];
  const options: Intent[] = [];
  const age = ageAt(agent, tick);
  const government = state.governments.find(entry => entry.tile === agent.home);
  const law = government?.law ?? null;
  const faith = (person: Agent) => person.religion === null ? null : state.religions[person.religion - 1]?.tenet ?? null;
  const ownTenet = faith(agent);
  const plan = agent.plan !== null && agent.plan.until > tick ? agent.plan.kind : null;
  if (!agent.sick && Math.max(agent.hunger, agent.thirst) < 405 && agent.fatigue < 340) {
    // Keep the original tile and resident order for tied sharing decisions.
    let nearbyAdult=false;
    for (const cell of cells) for (const other of people.get(cell) ?? []) {
      if (other.id!==agent.id && !other.death && ageAt(other,tick)>=ADULT_AGE) nearbyAdult=true;
      if (agent.water<2 && agent.food<2) continue;
      for (const resource of ['water', 'food'] as const) {
        const kinCare = law === 'provision' && other.home !== null && other.home === agent.home && other.sex !== agent.sex &&
          ageAt(other, tick) < ADULT_AGE && other[resource] === 0 && agent[resource] >= 2;
        if (canShare(agent, other, resource) || kinCare) {
          const fellowship = ownTenet === 'share' && faith(other) === 'share' && other.religion === agent.religion ? 10 : 0;
          options.push({ kind: 'share', reason: 'help', score: 62 + Math.floor(needFor(other, resource) / 4) + (kinCare ? 14 : 0) + fellowship +
            (tick > state.config.socialAfter ? sharingBonus(agent, other) : 0), tile: other.tile, resource, target: other.id });
        }
      }
    }
    if (age >= ADULT_AGE && agent.food && agent.water && agent.health >= 700 && Math.max(agent.hunger, agent.thirst) < 245) {
      const work = cells.filter(cell => {
        const site = sites.get(cell);
        return site && site.completed === null && (site.wood < SHELTER_WOOD - 1 || !site.builders.includes(agent.id) || site.builders.length > 1);
      }).sort((a, b) => (sites.get(b)?.wood ?? 0) - (sites.get(a)?.wood ?? 0) || a - b)[0];
      const shelter = (law === 'shelter' ? 12 : 0) + (ownTenet === 'shelter' ? 10 : 0) + (plan === 'build' ? 6 : 0);
      if (agent.wood && work !== undefined) options.push({ kind: 'build', reason: 'shelter', score: 79 + shelter, tile: work, resource: null });
      else if (!agent.wood && work !== undefined && state.grid.wood[tile]) options.push({ kind: 'collect-wood', reason: 'shelter', score: 70 + shelter, tile, resource: null });
      else if (!agent.wood && work !== undefined) {
        const source = cells.find(cell => state.grid.wood[cell] > 0);
        if (source !== undefined) options.push({ kind: 'move', reason: 'shelter', score: 56 + shelter, tile: source, resource: null });
      } else if (mayStart && work === undefined && !cells.some(cell => sites.has(cell)) && state.grid.wood[tile] && nearbyAdult) {
        options.push({ kind: agent.wood ? 'build' : 'collect-wood', reason: 'shelter', score: 61 + Math.floor(agent.thrift / 16), tile, resource: null });
      }
    }
  }
  // Only familiar places affect movement, and urgent survival choices still win.
  if (agent.home !== null && agent.home !== tile && agent.memory.some(record => record.tile === agent.home) && agent.food && agent.water && Math.max(agent.hunger, agent.thirst) < 245 && (agent.fatigue > 75 || agent.partners.length > 0)) {
    options.push({ kind: 'move', reason: 'family', score: 43 + Math.floor(agent.fatigue / 9) + (plan === 'family' ? 6 : 0), tile: agent.home, resource: null });
  }
  return options;
}

export function kin(a: Agent, b: Agent, agents: Agent[]): boolean {
  // Two generations of shared ancestry, including direct parent/child pairs.
  function lineage(person: Agent): Set<number> {
    const ids = new Set([person.id]);
    for (const id of person.parents ?? []) {
      ids.add(id);
      for (const grand of agents[id - 1]?.parents ?? []) ids.add(grand);
    }
    return ids;
  }
  const other = lineage(b);
  return [...lineage(a)].some(id => other.has(id));
}

const canStartFamily = (a: Agent, tick: number) => {
  const age = ageAt(a, tick);
  return age >= ADULT_AGE && age < 50 * HOURS_PER_YEAR && a.health >= 725 && a.hunger < 410 && a.thirst < 410;
};
/** Someone accepts another partner while they are below their own openness limit. */
export const willing = (a: Agent) => a.partners.length < partnerCapacity(a.openness);
const pairArea = (state: State, site: Shelter) => {
  const area = new Set([site.tile]);
  for (let depth = 0; depth < 2; depth++) for (const tile of [...area]) {
    for (const next of neighbors(tile, state.config.size)) if (state.grid.terrain[next]) area.add(next);
  }
  return area;
};

export function visitFamilies(state: State, live: Agent[], tick: number, emit: (fact: EventFact) => void): void {
  if (tick % HOURS_PER_DAY || !state.shelters.length) return;
  const people = bucket(live);
  let available = state.config.populationLimit - state.agents.reduce((n, a) => n + Number(!a.death), 0);
  const assigned = new Map<number, number>();
  for (const person of live) {
    if (person.death || person.home === null) continue;
    if (person.parents && person.partners.length === 0 && ageAt(person, tick) === ADULT_AGE) person.home = null;
    if (person.home !== null) assigned.set(person.home, (assigned.get(person.home) ?? 0) + 1);
  }
  for (const site of state.shelters) {
    if (site.completed === null) continue;
    const nearby = [...pairArea(state, site)].flatMap(tile => people.get(tile) ?? []).sort((a, b) => a.id - b.id);
    let residents = assigned.get(site.tile) ?? 0;
    // Households grow by consent: a man and a woman may take another partner if that partner agrees.
    for (const adult of nearby) {
      if (residents >= 6) break;
      if (!willing(adult) || (adult.home !== null && adult.home !== site.tile) || !canStartFamily(adult, tick)) continue;
      const other = nearby.find(person =>
        (tick <= state.config.socialAfter || (trust(adult, person.id) > -25 && trust(person, adult.id) > -25)) && person.id !== adult.id && person.sex !== adult.sex && willing(person) &&
        !adult.partners.includes(person.id) && (person.home === null || person.home === site.tile) &&
        canStartFamily(person, tick) && !kin(adult, person, state.agents));
      if (!other) continue;
      for (const [person, partner] of [[adult, other], [other, adult]]) {
        if (person.home === null) residents++;
        person.home = site.tile;
        person.partners.push(partner.id);
        person.partners.sort((a, b) => a - b);
        if (person.pairedAt === null) person.pairedAt = tick;
      }
      emit({ kind: 'family-formed', agent: adult.id, tile: site.tile, partner: other.id });
    }
    // Births need a living mother and father who both live here and have supplies.
    const near = new Set(nearby.map(a => a.id));
    for (const mother of nearby) {
      if (residents >= 8 || available <= 0 || mother.sex !== 'female') continue;
      if (mother.home !== site.tile || !mother.partners.length || mother.pairedAt === null || tick - mother.pairedAt < 30 * HOURS_PER_DAY) continue;
      if (mother.lastBirth !== null && tick - mother.lastBirth < BIRTH_INTERVAL) continue;
      if (!(mother.food >= 2 && mother.water >= 2 && canStartFamily(mother, tick))) continue;
      const father = mother.partners.map(id => state.agents[id - 1]).find(person =>
        person && !person.death && person.sex === 'male' && person.home === site.tile && near.has(person.id) &&
        person.food >= 2 && person.water >= 2 && canStartFamily(person, tick));
      if (!father) continue;
      const id = state.agents.length + 1;
      const parents: [number, number] = [Math.min(mother.id, father.id), Math.max(mother.id, father.id)];
      const generation = Math.max(mother.generation, father.generation) + 1;
      const mutation = mix32(state.config.seed ^ id ^ tick);
      const inherit = (a: number, b: number, offset: number) => Math.max(0, Math.min(100, Math.floor((a + b) / 2) + offset));
      mother.food--; father.water--;
      mother.lastBirth = tick;
      available--;
      // Parents pass on recent resource locations, never inventory or personal visits.
      const memory: Agent['memory'] = [];
      for (const record of [...mother.memory, ...father.memory].sort((a, b) => b.seen - a.seen || a.tile - b.tile)) {
        if ((!record.waterSource && !record.food) || memory.some(item => item.tile === record.tile)) continue;
        memory.push({ ...record, visits: 0 });
        if (memory.length === 4) break;
      }
      state.agents.push({ social: personality(state.config.seed, id), id, name: childName(id, state.config.seed, mutation & 1 ? 'male' : 'female', parents, state.agents), tile: site.tile,
        sex: mutation & 1 ? 'male' : 'female',
        religion: mother.religion,
        curiosity: inherit(mother.curiosity, father.curiosity, mutation % 15 - 7),
        thrift: inherit(mother.thrift, father.thrift, (mutation >>> 4) % 15 - 7),
        temper: inherit(mother.temper, father.temper, (mutation >>> 8) % 15 - 7),
        genius: inherit(mother.genius, father.genius, (mutation >>> 12) % 15 - 7),
        openness: inherit(mother.openness, father.openness, (mutation >>> 16) % 15 - 7),
        hunger: 0, thirst: 0, fatigue: 0, health: MAX_HEALTH, food: 1, water: 1, wood: 0,
        sick: 0, severity: 0, lastFight: null, grudge: null,
        born: tick, initialAge: 0, generation, parents, partners: [], pairedAt: null, lastBirth: null,
        home: site.tile, goal: null, discoveries: memory.length, memory, decision: null, death: null, plan: null });
      residents++;
      emit({ kind: 'birth', agent: id, tile: site.tile, parents, generation });
    }
  }
}
