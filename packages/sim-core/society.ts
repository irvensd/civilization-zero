import { setTile } from './changes.ts';
import { ADULT_AGE, CLAIM_RADIUS, GOVERNMENT_LIMIT, GOVERNMENT_MIN_RESIDENTS, HOURS_PER_DAY, MAX_HEALTH, SETTLEMENT_NAMES, TECHS, ageAt, settlementName } from './model.ts';
import type { Agent, EventFact, Law, Shelter, State } from './model.ts';
import { bucket } from './community.ts';
import { neighbors, tileDistance } from './spatial.ts';

/** How far beyond the shelter tile a settlement reaches. */
function settlement(state: State, tile: number): Set<number> {
  const area = new Set([tile]);
  for (let depth = 0; depth < 2; depth++) for (const cell of [...area]) {
    for (const next of neighbors(cell, state.config.size)) if (state.grid.terrain[next]) area.add(next);
  }
  return area;
}

/**
 * A settlement of at least eight residents at a completed shelter chooses a leader once a day.
 * The rule it adopts depends on whether the local land can feed it: scarcity favors sharing.
 */
export function formGovernments(state: State, live: Agent[], sites: ReadonlyMap<number, Shelter>, tick: number, emit: (fact: EventFact) => void): void {
  if (tick % HOURS_PER_DAY !== 6 || state.governments.length >= GOVERNMENT_LIMIT) return;
  const people = bucket(live);
  const governed = new Set(state.governments.map(entry => entry.tile));
  for (const site of [...sites.values()].sort((a, b) => a.tile - b.tile)) {
    if (governed.has(site.tile) || site.completed === null) continue;
    const area = settlement(state, site.tile);
    const residents = [...area].flatMap(tile => people.get(tile) ?? []).filter(person => person.home === site.tile);
    if (residents.length < GOVERNMENT_MIN_RESIDENTS) continue;
    const adults = residents.filter(person => !person.sick && person.health >= 600 && ageAt(person, tick) >= ADULT_AGE);
    if (!adults.length) continue;
    const standing = (a: Agent) => a.genius + (tick > state.config.socialAfter ? Math.trunc(a.social.reputation / 4) : 0);
    const leader = [...adults].sort((a, b) => standing(b) - standing(a) || b.temper - a.temper || a.id - b.id)[0];
    const land = [...area].reduce((sum, tile) => sum + state.grid.food[tile], 0);
    const law: Law = land < residents.length * 2 ? 'provision' : 'shelter';
    state.governments.push({ id: state.governments.length + 1, tile: site.tile, leader: leader.id, formed: tick, law, name: state.villages?.find(v=>v.houses.includes(site.tile))?.name ?? settlementName(state.config.seed, site.tile, tick) });
    governed.add(site.tile);
    // A settlement claims the land it lives from; claims are shown on the map and steady its residents' gathering.
    const claim = new Set([site.tile]);
    for (let depth = 0; depth < CLAIM_RADIUS; depth++) for (const cell of [...claim]) {
      for (const next of neighbors(cell, state.config.size)) if (state.grid.terrain[next]) claim.add(next);
    }
    for (const cell of claim) if (!state.grid.claims[cell]) setTile(state.grid,'claims',cell,state.governments.length);
    emit({ kind: 'government-formed', agent: leader.id, tile: site.tile, law });
    if (state.governments.length >= GOVERNMENT_LIMIT) return;
  }
}

/**
 * Once a day a healthy genius at a finished shelter works out the next technology.
 * Technologies are discovered in a fixed order; only a strong mind can make the leap.
 */
export function discoverTechnologies(state: State, live: Agent[], sites: ReadonlyMap<number, Shelter>, tick: number, emit: (fact: EventFact) => void): void {
  if (tick % HOURS_PER_DAY !== 12) return;
  const next = TECHS[state.tech.length];
  if (!next) return;
  for (const agent of live) {
    if (agent.death || agent.sick || agent.genius < 60 || agent.health < MAX_HEALTH * 0.7) continue;
    if (Math.max(agent.hunger, agent.thirst) >= 400) continue;
    if (sites.get(agent.tile)?.completed == null) continue;
    state.tech.push(next);
    emit({ kind: 'tech-discovered', agent: agent.id, tile: agent.tile, tech: next });
    return;
  }
}
