import { trust } from './personality.ts';
import { ADULT_AGE, FIGHT_COOLDOWN, HOURS_PER_YEAR, LOAD_LIMIT, ageAt } from './model.ts';
import type { Agent, EventFact, Intent, Resource, State } from './model.ts';
import { kin, needFor } from './community.ts';
import type { Buckets } from './community.ts';
import { mix32 } from './random.ts';
import { neighbors, tileDistance } from './spatial.ts';

const ready = (a: Agent, tick: number) => !a.sick && a.health >= 300 && ageAt(a, tick) >= ADULT_AGE &&
  (a.lastFight === null || tick - a.lastFight >= FIGHT_COOLDOWN);

/** Violence is a choice weighed against every other option: only desperate or wronged, quick-tempered adults consider it. */
export function conflictOptions(state: State, agent: Agent, people: Buckets, tick: number): Intent[] {
  if (!ready(agent, tick)) return [];
  const nearby = [agent.tile, ...neighbors(agent.tile, state.config.size)]
    .flatMap(cell => people.get(cell) ?? []).filter(other => other.id !== agent.id && !other.death);
  const options: Intent[] = [];
  if (agent.temper >= 50) for (const resource of ['water', 'food'] as const) {
    const need = needFor(agent, resource);
    if (agent[resource] || need < 480) continue;
    const victim = nearby.filter(other => other[resource] > 0 &&
        (tick <= state.config.socialAfter || agent.social.loyalty < 50 || trust(agent, other.id) < 25) && !agent.partners.includes(other.id) && !kin(agent, other, state.agents))
      .sort((a, b) => b[resource] - a[resource] || a.id - b.id)[0];
    if (victim) options.push({ kind: 'attack', reason: 'desperation', score: 120 + agent.temper + Math.floor((need - 480) / 3), tile: victim.tile, resource, target: victim.id });
  }
  if (agent.grudge !== null && agent.temper >= 40 && agent.health >= 600 && Math.max(agent.hunger, agent.thirst) < 400) {
    const enemy = nearby.find(other => other.id === agent.grudge);
    if (enemy) options.push({ kind: 'attack', reason: 'revenge', score: 70 + Math.floor(agent.temper / 2), tile: enemy.tile, resource: null, target: enemy.id });
  }
  return options;
}

function strength(a: Agent, tick: number): number {
  const years = ageAt(a, tick) / HOURS_PER_YEAR;
  return years < 16 ? 5 : years >= 60 ? 12 : 30;
}

/** Both sides are hurt. Health, temper, age and a seeded roll decide who wins; the defender has a small edge. */
export function fight(state: State, attacker: Agent, defender: Agent, choice: Intent, tick: number, wounded: Set<number>, emit: (fact: EventFact) => void): boolean {
  if (defender.death || defender.id === attacker.id || tileDistance(attacker.tile, defender.tile, state.config.size) > 1) return false;
  const roll = mix32(state.config.seed ^ Math.imul(tick, 0x9e3779b1) ^ Math.imul(attacker.id, 0x85ebca77) ^ defender.id);
  const attack = Math.floor(attacker.health / 10) + Math.floor(attacker.temper / 2) + strength(attacker, tick) + roll % 40;
  const defend = Math.floor(defender.health / 10) + Math.floor(defender.temper / 3) + strength(defender, tick) + (roll >>> 8) % 40 + 10;
  const won = attack > defend;
  const [winner, loser] = won ? [attacker, defender] : [defender, attacker];
  loser.health = Math.max(0, loser.health - (150 + (roll >>> 16) % 250));
  winner.health = Math.max(0, winner.health - (30 + (roll >>> 24) % 70));
  wounded.add(attacker.id);
  wounded.add(defender.id);
  let taken: Resource | null = null;
  if (won) {
    const resource = choice.resource ?? (defender.food || defender.water ? (defender.food >= defender.water ? 'food' : 'water') : null);
    if (resource && defender[resource] > 0 && attacker[resource] < LOAD_LIMIT) {
      defender[resource]--;
      attacker[resource]++;
      taken = resource;
    }
  }
  attacker.lastFight = defender.lastFight = tick;
  const motive = choice.reason === 'revenge' ? 'revenge' : 'robbery';
  // Revenge settles the score; a robbery leaves the victim with a grudge.
  if (motive === 'revenge') attacker.grudge = null;
  else defender.grudge = attacker.id;
  state.tallies.fights++;
  emit({ kind: 'fight', agent: attacker.id, tile: defender.tile, target: defender.id, winner: winner.id, resource: taken, motive });
  return true;
}
