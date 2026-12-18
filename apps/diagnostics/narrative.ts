import { ecosystems } from '../../packages/sim-core/ecosystems.ts';
import { HOURS_PER_DAY } from '../../packages/sim-core/model.ts';
import type { Agent, Religion, WorldEvent } from '../../packages/sim-core/model.ts';

/** The part of a person the observer is given: everything but the engine's private memory. */
export type Person = Omit<Agent, 'memory' | 'goal' | 'discoveries'>;

/** The day a tick falls on, counting from day 1. */
export const dayOf = (tick: number) => Math.floor(tick / HOURS_PER_DAY) + 1;
const words = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const word = (n: number) => n <= 10 ? words[n] : String(n);
const cause = (value: string) => value === 'old-age' ? 'old age' : value === 'multiple' ? 'hunger and thirst'
  : value === 'judgment' ? 'divine judgment' : value === 'violence' ? 'their wounds' : value === 'illness' ? 'illness' : value;

/** A person's name, as the observer knows it. */
export const nameOf = (people: readonly Person[], id: number) => people[id - 1]?.name ?? `Person ${id}`;
const namesOf = (people: readonly Person[], ids: readonly number[]) => ids.map(id => nameOf(people, id));

/**
 * A weekly dispatch written from the events actually kept for the seven days before `day`.
 * Nothing is invented: every sentence is a count of recorded events.
 */
export function dispatch(day: number, people: readonly Person[], religions: readonly Religion[], chronicle: readonly WorldEvent[]): string[] {
  const from = (day - 7) * HOURS_PER_DAY, until = day * HOURS_PER_DAY;
  const week = chronicle.filter(event => event.tick > from && event.tick <= until);
  if (!week.length) return ['No news kept for this week. The log keeps the newest events and the first of each kind.'];
  const count = (kind: WorldEvent['kind']) => week.filter(event => event.kind === kind).length;
  const lines: string[] = [];
  const births = count('birth'), deaths = count('death'), families = count('family-formed');
  const shelters = count('shelter-built'), opened = count('business-opened'), fights = count('fight');
  const thefts = count('theft'), illnesses = count('fell-ill'), trades = count('trade');
  const faiths = count('religion-founded'), joined = count('converted'), techs = count('tech-discovered');
  const leaders = count('government-formed'), signs = count('sign');
  if (births) lines.push(`${births === 1 ? 'A baby was' : `${word(births)} babies were`} born.`);
  if (deaths) {
    const byCause = new Map<string, number>();
    for (const event of week) if (event.kind === 'death') byCause.set(event.cause, (byCause.get(event.cause) ?? 0) + 1);
    const why = [...byCause].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([value, n]) => `${cause(value)} (${n})`).join(', ');
    lines.push(`${deaths === 1 ? 'One person died' : `${word(deaths)} people died`} of ${why}.`);
  }
  if (families) lines.push(`${word(families)} ${families === 1 ? 'household formed' : 'households formed'}.`);
  if (shelters) lines.push(`${word(shelters)} ${shelters === 1 ? 'shelter was' : 'shelters were'} finished.`);
  if (opened) lines.push(`${word(opened)} new ${opened === 1 ? 'stall opened' : 'stalls opened'}.`);
  if (trades) lines.push(`${word(trades)} trade${trades === 1 ? '' : 's'} at a stall.`);
  if (fights) lines.push(`${word(fights)} fight${fights === 1 ? '' : 's'}.`);
  if (thefts) lines.push(`${word(thefts)} theft${thefts === 1 ? '' : 's'}.`);
  if (illnesses) lines.push(`${word(illnesses)} ${illnesses === 1 ? 'person fell' : 'people fell'} ill.`);
  if (faiths) {
    const founded = week.filter(event => event.kind === 'religion-founded');
    lines.push(`${word(faiths)} new ${faiths === 1 ? 'faith was' : 'faiths were'} made up: ${founded.map(event => event.name).join(', ')}.`);
  }
  if (joined) lines.push(`${word(joined)} ${joined === 1 ? 'person joined' : 'people joined'} a faith.`);
  if (techs) {
    const found = week.filter(event => event.kind === 'tech-discovered');
    lines.push(`${found.map(event => event.tech).join(', ')} ${found.length === 1 ? 'was' : 'were'} worked out.`);
  }
  if (leaders) {
    const formed = week.filter(event => event.kind === 'government-formed');
    lines.push(`${formed.map(event => `a settlement chose ${nameOf(people, event.agent)} and a rule of ${event.law}`).join('; ')}.`);
  }
  if (signs) lines.push(`${word(signs)} sign${signs === 1 ? '' : 's'} appeared in the sky.`);
  const notable = week.filter(event => !['resource-discovered', 'resource-depleted'].includes(event.kind)).slice(-5);
  for (const event of notable) lines.push(describe(event, people, religions));
  return lines;
}

/** One sentence for an event, naming the people and the day. */
export function describe(event: WorldEvent, people: readonly Person[], religions: readonly Religion[]): string {
  const when = `Day ${dayOf(event.tick)}`;
  const name = (id: number) => nameOf(people, id);
  switch (event.kind) {
    case 'birth': return `${when}: ${name(event.agent)} was born to ${namesOf(people, event.parents).join(' and ')}.`;
    case 'death': return `${when}: ${name(event.agent)} died of ${cause(event.cause)}.`;
    case 'family-formed': return `${when}: ${name(event.agent)} and ${name(event.partner)} formed a household.`;
    case 'boarded': return when+' · '+name(event.agent)+' boarded '+event.vessel+' for '+event.region+'.';
    case 'departed': return when+' · '+event.vessel+' set sail for '+event.region+'.';
    case 'landfall': return when+' · '+name(event.agent)+' stepped ashore on '+event.region+'.';
    case 'yard-started': return when+' · '+name(event.agent)+' began work on the shipyard at '+event.name+'.';
    case 'dock-built': return when+' · '+name(event.agent)+' finished the dock at '+event.name+'.';
    case 'boat-launched': return when+' · '+name(event.agent)+' launched '+event.vessel+' at the new dock.';
    case 'boatbuilding': return when+' · '+name(event.agent)+' discovered boatbuilding at '+event.name+'.';
    case 'timber-ready': return when+' · '+name(event.agent)+' delivered the final log for '+event.name+'’s first boat.';
    case 'project': return when + ' · ' + name(event.agent) + ' finished the ' + ecosystems[event.zone].project.toLowerCase() + ' at ' + event.name + '.';
    case 'village-growth': return when + ' · ' + event.name + ' grew to ' + event.houses + (event.houses === 1 ? ' home.' : ' homes.');
    case 'harvest': return when + ' · ' + event.name + ' harvested ' + event.food + ' food.';
    case 'shelter-built': return `${when}: ${event.builders.length} people finished a shelter together.`;
    case 'business-opened': return `${when}: ${name(event.agent)} opened a ${event.good} stall.`;
    case 'business-closed': return `${when}: ${name(event.agent)}'s ${event.good} stall closed because ${event.why === 'no-customers' ? 'nobody came' : 'its owner died'}.`;
    case 'business-inherited': return `${when}: ${name(event.agent)} took over ${name(event.from)}'s ${event.good} stall.`;
    case 'trade': return `${when}: ${name(event.agent)} bought ${event.resource} at ${name(event.owner)}'s stall.`;
    case 'fight': return `${when}: ${name(event.agent)} fought ${name(event.target)} over ${event.resource ?? 'a grudge'} and ${name(event.winner)} won.`;
    case 'theft': return `${when}: ${name(event.agent)} stole ${event.resource} from ${name(event.owner)}'s stall.`;
    case 'shared': return `${when}: ${name(event.agent)} shared ${event.resource} with ${name(event.recipient)}.`;
    case 'fell-ill': return `${when}: ${name(event.agent)} fell ill.`;
    case 'tech-discovered': return `${when}: ${name(event.agent)} worked out ${event.tech}.`;
    case 'religion-founded': return `${when}: ${name(event.agent)} made up a faith, ${event.name}.`;
    case 'converted': return `${when}: ${name(event.agent)} joined ${event.name}.`;
    case 'miracle': return when + ' · ' + event.message;
    case 'sign': return event.power === 'omen' ? `${when}: a sign appeared in the sky.`
      : `${when}: ${event.power} touched the region.`;
    case 'government-formed': return `${when}: a settlement chose ${name(event.agent)} as its leader and a rule of ${event.law}.`;
    case 'resource-discovered': return `${when}: ${name(event.agent)} found ${event.resource}.`;
    case 'resource-depleted': return `${when}: ${name(event.agent)} took the last ${event.resource} from a place.`;
  }
}

/**
 * A person's life in plain sentences, built from what the world records about them:
 * their birth, household, children, work, faith and death, in order.
 */
export function lifeStory(person: Person, people: readonly Person[], religions: readonly Religion[], chronicle: readonly WorldEvent[]): string[] {
  const lines: string[] = [];
  const who = person.name;
  if (person.parents) lines.push(`${who} was born on day ${dayOf(person.born)} to ${namesOf(people, person.parents).join(' and ')}.`);
  else lines.push(`${who} arrived on the island on day ${dayOf(person.born)}.`);
  if (person.partners.length) {
    const partners = namesOf(people, person.partners);
    lines.push(person.partners.length === 1 ? `${who} lives with ${partners[0]}.` : `${who} lives with ${partners.join(' and ')}.`);
  }
  const children = people.filter(child => child.parents?.includes(person.id));
  if (children.length) lines.push(`${who} has ${word(children.length)} ${children.length === 1 ? 'child' : 'children'}: ${children.map(child => `${child.name} (day ${dayOf(child.born)})`).join(', ')}.`);
  if (person.religion !== null) {
    const religion = religions[person.religion - 1];
    if (religion) lines.push(`${who} holds to ${religion.name}${religion.founder === person.id ? ', which they made up' : ''}.`);
  }
  if (person.plan) lines.push(`On the day recorded, ${who} meant to ${person.plan.kind.replace('-', ' ')}.`);
  const own = chronicle.filter(event => {
    const record = event as unknown as Record<string, unknown>;
    if (record.agent === person.id) return true;
    if (record.kind === 'family-formed' && (record.agent === person.id || record.partner === person.id)) return true;
    return false;
  }).filter(event => event.kind !== 'birth' && event.kind !== 'death').slice(-10);
  for (const event of own) lines.push(describe(event, people, religions));
  if (person.death) lines.push(`${who} died of ${cause(person.death.cause)} on day ${dayOf(person.death.tick)}.`);
  return lines;
}
