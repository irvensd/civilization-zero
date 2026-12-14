import { ADULT_AGE, HOURS_PER_DAY, INVENTED_NAMES, RELIGION_LIMIT, TENETS, ageAt } from './model.ts';
import type { Agent, EventFact, Religion, Shelter, State } from './model.ts';
import { bucket } from './community.ts';
import { mix32 } from './random.ts';
import { neighbors, tileDistance } from './spatial.ts';

function reach(state: State, tile: number): Set<number> {
  const area = new Set([tile]);
  for (let depth = 0; depth < 2; depth++) for (const cell of [...area]) {
    for (const next of neighbors(cell, state.config.size)) if (state.grid.terrain[next]) area.add(next);
    }
  return area;
}

/**
 * Each afternoon people may make up a religion, and the unaffiliated may join one.
 * A new faith needs a curious, thoughtful founder and a community to receive it.
 * A faith spreads where at least two of its followers already live.
 */
export function spreadFaiths(state: State, live: Agent[], sites: ReadonlyMap<number, Shelter>, tick: number, emit: (fact: EventFact) => void): void {
  if (tick % HOURS_PER_DAY !== 15) return;
  const people = bucket(live);
  const residents = (site: Shelter) => [...reach(state, site.tile)]
    .flatMap(tile => people.get(tile) ?? []).filter(person => person.home === site.tile);
  // A recent sign makes people wonder, so a quieter mind may be the one who makes something of it.
  const signNear = (tile: number) => state.signs.some(mark => tick - mark.tick <= 30 * HOURS_PER_DAY &&
    tileDistance(mark.tile, tile, state.config.size) <= 2);

  if (state.religions.length < RELIGION_LIMIT) {
    const used = new Set(state.religions.map(religion => religion.name));
    const founder = [...live].filter(person => !person.death && !person.sick && person.religion === null &&
      person.curiosity >= (signNear(person.tile) ? 40 : 65) && person.genius >= 50 &&
      person.health >= 700 && Math.max(person.hunger, person.thirst) < 400 &&
      ageAt(person, tick) >= ADULT_AGE && sites.get(person.tile)?.completed != null)
      .sort((a, b) => b.curiosity - a.curiosity || a.id - b.id)
      .find(person => residents(sites.get(person.tile)!).length >= 4);
    if (founder) {
      const site = sites.get(founder.tile)!;
      const name = INVENTED_NAMES.find(candidate => !used.has(candidate));
      if (name) {
        const id = state.religions.length + 1;
        const religion: Religion = { id, name, kind: 'invented', founder: founder.id, founded: tick,
          tenet: TENETS[mix32(state.config.seed ^ id ^ tick) % TENETS.length] };
        state.religions.push(religion);
        founder.religion = id;
        emit({ kind: 'religion-founded', agent: founder.id, tile: site.tile, religion: id, name, from: null });
      }
    }
    // A sign can also split an existing faith: a follower present at it makes up a new one of their own.
    if (state.religions.length < RELIGION_LIMIT) {
      const split = [...sites.values()].sort((a, b) => a.tile - b.tile).find(site => {
        if (site.completed === null || !signNear(site.tile)) return false;
        const faiths = new Map<number, number>();
        for (const person of residents(site)) if (person.religion !== null) faiths.set(person.religion, (faiths.get(person.religion) ?? 0) + 1);
        return [...faiths.values()].some(count => count >= 3) && residents(site).some(person => person.religion !== null &&
          !person.sick && person.genius >= 40 && person.health >= 700 && Math.max(person.hunger, person.thirst) < 420);
      });
      if (split) {
        const faiths = new Map<number, number>();
        for (const person of residents(split)) if (person.religion !== null) faiths.set(person.religion, (faiths.get(person.religion) ?? 0) + 1);
        const [from] = [...faiths].filter(([, count]) => count >= 3).sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
        const prophet = residents(split).filter(person => person.religion === from && !person.sick && person.genius >= 40 &&
          person.health >= 700 && Math.max(person.hunger, person.thirst) < 420).sort((a, b) => b.curiosity - a.curiosity || a.id - b.id)[0];
        const name = INVENTED_NAMES.find(candidate => !used.has(candidate));
        if (from !== undefined && prophet && name) {
          const id = state.religions.length + 1;
          state.religions.push({ id, name, kind: 'invented', founder: prophet.id, founded: tick,
            tenet: TENETS[mix32(state.config.seed ^ id ^ tick) % TENETS.length] });
          prophet.religion = id;
          emit({ kind: 'religion-founded', agent: prophet.id, tile: split.tile, religion: id, name, from });
        }
      }
    }
  }

  for (const site of [...sites.values()].sort((a, b) => a.tile - b.tile)) {
    if (site.completed === null) continue;
    const here = residents(site);
    const counts = new Map<number, number>();
    for (const person of here) if (person.religion !== null) counts.set(person.religion, (counts.get(person.religion) ?? 0) + 1);
    const majority = [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
    if (!majority || majority[1] < 2) continue;
    const religion = state.religions[majority[0] - 1];
    for (const person of here) {
      if (person.religion !== null || person.sick) continue;
      person.religion = religion.id;
      emit({ kind: 'converted', agent: person.id, tile: person.tile, religion: religion.id, name: religion.name });
    }
  }
}
