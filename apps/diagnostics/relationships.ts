import type { Moment } from '../../packages/sim-core/personality.ts';
import { trust } from '../../packages/sim-core/personality.ts';
import type { PersonView } from './protocol.ts';

const memoryText: Record<Moment, string> = {
  gave: 'Shared supplies with', received: 'Received help from', built: 'Built a shelter with',
  partner: 'Formed a household with', child: 'Welcomed a child named', attacked: 'Attacked',
  hurt: 'Was attacked by', stole: 'Stole from', robbed: 'Lost goods to', traded: 'Traded with',
  forgave: 'Forgave', met: 'Spent the evening with', loss: 'Mourned',
};
const signed = (n: number) => (n > 0 ? '+' : '') + n;
export const bondColor = (n: number) => n >= 25 ? '#78edcf' : n <= -25 ? '#ff927d' : '#d4cee6';

export function strongest(people: PersonView[], side: 1 | -1): number | null {
  let score = 24, selected = null;
  for (const person of people) {
    if (person.death) continue;
    for (const bond of person.social.bonds) {
      if (people[bond.id - 1].death || bond.trust * side <= score) continue;
      selected = person.id;
      score = bond.trust * side;
    }
  }
  return selected;
}

function element<T extends keyof HTMLElementTagNameMap>(tag: T, text: string) {
  const item = document.createElement(tag);
  item.textContent = text;
  return item;
}

export function profile(root: HTMLElement, person: PersonView, people: PersonView[], follow: (id: number) => void) {
  const social = person.social;
  const traits = element('div', '');
  traits.className = 'disposition';
  for (const key of ['generosity', 'loyalty', 'ambition', 'forgiveness'] as const) {
    const row = element('div', key);
    row.append(element('b', String(social[key])));
    const bar = element('span', '');
    bar.style.width = social[key] + '%';
    row.append(bar);
    traits.append(row);
  }
  const rep = element('p', 'Reputation ' + signed(social.reputation) + '  ·  Family legacy ' + signed(social.legacy));
  rep.className = 'standing';
  const links = element('div', '');
  links.className = 'ties';
  const journal = element('ol', '');
  journal.className = 'memories';
  const link = (id: number, label: string) => {
    const other = people[id - 1];
    const button = element('button', label + other.name + (other.death ? ' †' : ''));
    button.type = 'button';
    button.onclick = () => follow(id);
    return button;
  };
  for (const bond of [...social.bonds].sort((a,b) => Math.abs(b.trust) - Math.abs(a.trust))) {
    const other = people[bond.id - 1], back = trust(other, person.id);
    const label = bond.trust >= 25 ? (back >= 25 ? 'Friends' : 'Trusts') : bond.trust <= -25 ? 'Rival' : 'Acquaintance';
    const button = link(bond.id, label + ' · ');
    button.style.borderLeftColor = bondColor(bond.trust);
    button.append(element('span', signed(bond.trust) + ' / ' + signed(back)));
    links.append(button);
  }
  if (!links.childElementCount) links.textContent = 'No connections recorded yet.';
  for (const memory of social.moments) {
    const entry = element('li', '');
    entry.append(element('span', 'Day ' + (1 + Math.floor(memory.tick / 24))), link(memory.id, memoryText[memory.kind] + ' '));
    journal.append(entry);
  }
  if (!journal.childElementCount) journal.append(element('li', 'No personal memories yet.'));
  const heading = (title: string) => {
    const h = element('h3', title);
    h.className = 'eyebrow';
    return h;
  };
  root.replaceChildren(heading('Personality'), traits, rep, heading('Trust · theirs / returned'), links,
    heading('Personal memories'), journal);
}
