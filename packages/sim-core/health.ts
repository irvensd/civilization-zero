import { HOURS_PER_DAY, HOURS_PER_YEAR, ageAt, seasonAt } from './model.ts';
import type { Agent, EventFact, State } from './model.ts';
import { bucket } from './community.ts';
import { mix32 } from './random.ts';

/**
 * Once a day each healthy person may fall ill. The chance, per thousand, rises with crowding,
 * deprivation, very young or old age, and sick people sharing the same tile. Fire and medicine help.
 */
export function catchIllness(state: State, live: Agent[], tick: number, emit: (fact: EventFact) => void): void {
  if (tick % HOURS_PER_DAY !== 12) return;
  const people = bucket(live);
  const sickBefore = new Set(live.filter(agent => !agent.death && agent.sick > 0).map(agent => agent.id));
  const care = (state.tech.includes('medicine') ? 1 : 0) + (state.tech.includes('fire') ? 1 : 0);
  const season = seasonAt(tick);
  for (const agent of live) {
    if (agent.death || agent.sick) continue;
    const here = people.get(agent.tile) ?? [];
    const contagious = here.filter(other => sickBefore.has(other.id)).length;
    const years = ageAt(agent, tick) / HOURS_PER_YEAR;
    const vulnerable = years < 5 || years >= 55;
    const chance = Math.max(1, 1 + (here.length >= 5 ? 2 : 0) + (agent.hunger >= 500 || agent.thirst >= 450 ? 3 : 0) +
      (vulnerable ? 3 : 0) + Math.min(15, contagious * 5) - care * 2 + (season === 'winter' ? 2 : season === 'summer' ? -1 : 0));
    const roll = mix32(state.config.seed ^ Math.imul(tick, 0x2c1b3c6d) ^ Math.imul(agent.id, 0x297a2d39));
    if (roll % 1000 >= chance) continue;
    agent.sick = 36 + (roll >>> 10) % 97;
    const severity = 2 + (roll >>> 20) % 5 + (vulnerable ? 2 : 0);
    agent.severity = Math.max(1, severity - (state.tech.includes('medicine') ? 1 : 0));
    emit({ kind: 'fell-ill', agent: agent.id, tile: agent.tile });
  }
}
