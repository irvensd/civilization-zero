import { mix32 } from './random.ts';
import type { Agent, Sex, State } from './model.ts';

const given = {
  female: 'Alma Anya Amara Alba Aya Briar Cleo Cora Dalia Esme Eden Eleni Freya Faye Hana Hazel Iris Ida Iona Isla Jaya Kaia Kira Lena Lucia Leila Luna Maeve Mara Mira Nadia Nina Nova Nora Olive Orla Pia Raya Rina Rosa Salma Sana Sera Selene Talia Tara Uma Vera Wren Yara Zara Zia Asha Ines Lila Maya Ada Amira Astrid Bria Mina Nia Opal Tessa'.split(' '),
  male: 'Ari Asher Arun Atlas Ben Cai Cole Dario Dante Elias Emil Ezra Finn Felix Gale Hugo Idris Ivan Jalen Kai Kian Leo Levi Luca Leon Mateo Milo Noah Nico Omar Orin Otis Pavel Remy Rio Rowan Ravi Samir Silas Sol Theo Tomas Victor Wade Xavi Yusuf Zane Adam Amir Bjorn Bram Cyrus Enzo Ewan Ian James Joel Karim Luis Micah Musa Niko Oscar Ren'.split(' '),
};
const families = 'Alder Ash Avery Beck Bell Bloom Blythe Brook Birch Calder Clay Cliff Cove Crow Dale Dawn Drake East Eden Elm Ember Ever Fenn Field Finch Flint Ford Fox Frost Gale Glen Grey Hale Hart Hawk Heath Hill Holt Lake Lane Lark Linden Marsh Moss North Oak Park Pike Quinn Reed Ridge River Rose Rowan Sage Shaw Snow Stone Vale West Wilde Willow Wolfe Wood'.split(' ');

// An odd stride permutes all 64 names before repeating. Naming never advances the simulation RNG.
export function personName(id: number, seed: number, sex: Sex, family = '') {
  const salt = mix32(seed ^ (sex === 'female' ? 0xd229 : 0xab41));
  const first = given[sex][(salt + Math.imul(id, (salt >>> 9) | 1)) & 63];
  const surname = family || families[(mix32(seed) + Math.imul(id, 27) + Math.floor((id-1)/64)) & 63];
  return first + ' ' + surname;
}

export function childName(id: number, seed: number, sex: Sex, parents: [number, number], people: Agent[]) {
  const parent = people[parents[mix32(seed ^ id) & 1] - 1];
  const last = parent.name.trim().split(/\s+/).at(-1)!;
  const surname = /^\d+$/.test(last) ? '' : last.slice(0,28);
  const name = personName(id, seed, sex, surname);
  const used = new Set(people.map(a => a.name));
  if (!used.has(name)) return name;
  for (const middle of families) {
    const full = name.replace(' ', ' ' + middle + ' ');
    if (!used.has(full)) return full;
  }
  return name.replace(' ', ' ' + families[id%64] + '-' + families[(id>>>6)%64] + ' ');
}

/** Upgrade numbered names after validating the original checksum, including old miracle text.
 * Apply edits in their original order so a later rename cannot change a child's birth name. */
export function upgradeNames(state: State) {
  const { agents, config: {seed} } = state;
  const edits = state.divine.flatMap(act => act.power === 'god' && act.command.type === 'edit'
    ? [{ tick:act.tick, ...act.command }] : []);
  const renamed = new Set(edits.map(e=>e.id));
  let cursor = 0;
  const defaults = new Map<number, string>();
  for (const a of agents) {
    while (cursor < edits.length && edits[cursor].tick < a.born) {
      const edit = edits[cursor++];
      agents[edit.id-1].name = edit.name;
    }
    if (a.name === 'Person ' + a.id || renamed.has(a.id)) {
      a.name = a.parents ? childName(a.id, seed, a.sex, a.parents, agents.slice(0, a.id-1)) : personName(a.id, seed, a.sex);
      defaults.set(a.id, a.name);
    }
  }
  for (const edit of edits) agents[edit.id-1].name = edit.name;
  for (const e of state.chronicle) {
    if (e.kind !== 'miracle' || !e.agent || !defaults.has(e.agent)) continue;
    const old = 'Person ' + e.agent;
    if (typeof e.message !== 'string') throw new Error('Invalid miracle message');
    if (e.message === old + ' created' || (e.message.startsWith(old + ' · ') && e.message !== old + ' · Identity updated')) {
      e.message = defaults.get(e.agent) + e.message.slice(old.length);
    }
  }
}
