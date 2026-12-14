import { ADULT_AGE, HOURS_PER_DAY, HOURS_PER_YEAR, ageAt } from './model.ts';
import type { Agent, PlanKind, Shelter, State } from './model.ts';

/**
 * At dawn each adult writes their own plan for the day. The plan is theirs alone;
 * it only nudges what they already want to do, and it lapses the next morning.
 */
export function choosePlans(state: State, live: Agent[], sites: ReadonlyMap<number, Shelter>, tick: number): void {
  if (tick % HOURS_PER_DAY !== 6) return;
  for (const agent of live) {
    if (agent.death || ageAt(agent, tick) < ADULT_AGE) continue;
    if (agent.plan !== null && agent.plan.until > tick) continue;
    const site = agent.home === null ? undefined : sites.get(agent.home);
    const shop = state.businesses.some(entry => entry.closed === null && entry.owner === agent.id);
    let kind: PlanKind = 'wander';
    if (agent.food < 3) kind = 'store-food';
    else if (agent.water < 3) kind = 'store-water';
    else if (site && site.completed === null) kind = 'build';
    else if (tick > state.config.socialAfter && shop && agent.social.ambition >= 65) kind = 'trade';
    else if (agent.partners.length === 0 && ageAt(agent, tick) < 50 * HOURS_PER_YEAR) kind = 'family';
    else if (shop) kind = 'trade';
    agent.plan = { kind, until: tick + HOURS_PER_DAY };
  }
}
