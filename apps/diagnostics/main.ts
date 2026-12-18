/// <reference types="vite/client" />
import { ecosystems } from '../../packages/sim-core/ecosystems.ts';
import TerrainWorker from './terrain-worker.ts?worker&inline';
import { MapCache } from './map-cache.ts';
import { villageAt } from './settlements.ts';
import { villagePanel } from './village-panel.ts';
import { stage } from '../../packages/sim-core/villages.ts';
import { human, appearance, activity } from './humans.ts';
import credits from './credits.txt?raw';
import { cover, decorate, icon } from './art.ts';
import { profile, strongest } from './relationships.ts';
import { navigation } from './navigation.ts';
import { skyPanel } from './sky-panel.ts';
import { MASSIVE, ageAt, HOURS_PER_DAY, HOURS_PER_YEAR } from '../../packages/sim-core/model.ts';
import type { WorldEvent } from '../../packages/sim-core/model.ts';
import { godTools } from './god.ts';
import './authority.css';
import { Atlas, zooms, generationColors } from './atlas.ts';
import type { Layer, Zoom } from './atlas.ts';
import type { PersonView, Reply, Request, Snapshot } from './protocol.ts';
import { browserStorage } from './storage.ts';
import { dispatch, lifeStory } from './narrative.ts';
import { Trends, TREND_COLORS, TREND_KEYS, TREND_LABELS } from './trends.ts';

function get<T extends HTMLElement = HTMLElement>(id: string): T { return document.getElementById(id) as T; }
decorate();
get('credits').textContent = credits;
const atlas = new Atlas(get<HTMLCanvasElement>('map'),get<HTMLCanvasElement>('humans'),()=>new TerrainWorker());
atlas.onSurfaceReady=redraw;
const motion = matchMedia('(prefers-reduced-motion: reduce)');
atlas.reduced = motion.matches;
motion.onchange = () => { atlas.reduced = motion.matches; redraw(); };
const status = get('status');
const reset = get<HTMLButtonElement>('reset');
const verify = get<HTMLButtonElement>('verify');
const play = get<HTMLButtonElement>('play');
const picker = get<HTMLSelectElement>('person');
const overview = get<HTMLButtonElement>('overview');
const events = get('events');
const buttons = [...document.querySelectorAll<HTMLButtonElement>('button[data-ticks]')];
const layerButtons = [...document.querySelectorAll<HTMLButtonElement>('button[data-layer]')];
const newsButtons = [...document.querySelectorAll<HTMLButtonElement>('button[data-news]')];
const sickList = get('sick-list');
const deathList = get('death-list');
const faithList = get('faith-list');
const storyDay = get<HTMLInputElement>('story-day');
const storyDayLabel = get('story-day-label');
const storyPlace = get('story-place');
const storySettlement = get('story-settlement');
const dispatchText = get('dispatch');
const storyProse = get('story-prose');
const trendsKey = get('trends-key');
const trendsNote = get('trends-note');
const trends = new Trends(get<HTMLCanvasElement>('trends'));
const trails = new Map<number, number[]>();
const rewindSlider = get<HTMLInputElement>('rewind');
const rewindLabel = get('rewind-label');
const backNow = get<HTMLButtonElement>('back-now');
const saveButton = get<HTMLButtonElement>('save');
const saveName = get<HTMLInputElement>('save-name');
const savedList = get('saved-list');
const exportButton = get<HTMLButtonElement>('export');
const importButton = get<HTMLButtonElement>('import');
const importFile = get<HTMLInputElement>('import-file');
const storageStatus = get('storage-status');
const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
const legends = {
  bonds: 'Solid mint lines show trust. Dashed coral lines show rivals. Pale lines mark acquaintances. Select a person to see their view.',
  people: 'Zoom in to watch named residents. Gold dots mark people from afar. Lime dots mean illness. Tap land to recenter.',
  generations: 'Match dots to the generation key under Follow a person. Colors repeat every five generations.',
  lands: 'Colored borders mark claimed land. Tap a settlement name to visit its founding house.',
  faiths: 'Dots are colored by faith · Grey: no faith · Same color means the same religion',
  food: 'Green: food available · Orange: running low · Red: empty · Pale dots: people',
  water: 'Blue: water available · Orange: running low · Red: empty · Pale dots: people',
};
let speed = 1;
let notice: ReturnType<typeof setTimeout>;
let world: Snapshot | null = null;
let layer: Layer = 'people';
let zoom: Zoom = 'whole';
let news: 'latest' | 'milestones' = 'latest';
let following: number | null = null;
let place: number | null = null;
let busy = false, playing = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let listKey = '', familyKey = '', optionsCount = 0;
let lastSign = 0, pendingSign: string | null = null;
let pendingSave: 'keep' | 'download' | null = null;

let queued: Request | null = null;
const tools = godTools({
  atlas, redraw, visit, world: () => world, selected: () => following, follow, layer:setLayer,
  focus: () => setZoom('street'), fit: () => setZoom('whole'),
  pause: () => { if (playing) stop(); hideMobile(); },
  report, send: command => { if (busy) queued = command; else request(command); },
});
function controls() {
  const locked = busy || playing;
  const viewingPast = world !== null && world.viewing !== null;
  reset.disabled=locked;
  for (const button of [...buttons, verify]) button.disabled = locked || !world || viewingPast;
  tools.controls((busy && !playing) || !world || viewingPast);
  play.disabled = viewingPast || !world?.summary.living || (busy && !playing);
  const action = playing ? 'Pause' : 'Play';
  if (play.dataset.mode !== action) {
    play.dataset.mode = action;
    play.replaceChildren(icon(action));
    play.title = action + ' (Space)';
    play.setAttribute('aria-label',action);
  }
  const phase = viewingPast ? 'History' : playing ? 'Playing' : busy ? 'Working' : 'Paused';
  get('state-name').textContent = phase;
  get('state').classList.toggle('live', playing);
  const history = world?.history ?? [];
  backNow.disabled = !world || !viewingPast;
  rewindSlider.disabled = !world || history.length === 0;
  saveButton.disabled = !world || locked || viewingPast;
  exportButton.disabled = !world || viewingPast;
  importButton.disabled = locked;
}
/** The tick the live world is actually at. */
function liveNow(world: Snapshot): number { return world.liveTick ?? world.summary.tick; }
/** The tick currently shown, which is the live tick unless we are looking back. */
function viewingNow(world: Snapshot): number { return world.viewing ?? liveNow(world); }
function report(text: string, error = false) {
  if (status.textContent !== text) status.textContent = text;
  status.classList.toggle('error', error);
  clearTimeout(notice);
  status.hidden = /^(Ready|Paused|Playing|Pausing)/.test(text);
  if (!text.endsWith('…')) notice = setTimeout(() => { status.hidden = true; }, error ? 5800 : 3100);
}
function request(message: Request, label?: string) {
  if (busy) return;
  if (label) report(label);
  busy = true;
  controls();
  worker.postMessage(message);
}
function stop(text?: string) {
  playing = false;
  atlas.crowd.duration = 165;
  clearTimeout(timer);
  if (text) report(text);
  controls();
}
function playStep() {
  if (playing && !busy) {
    atlas.crowd.duration = Math.floor(420/speed);
    request({ command:'advance', ticks:1 });
  }
}
let dirty=false;
function redraw() {
  dirty=true;
  scheduleFrame();
}
function mapText(id:string,value:string) {
  const node=get(id);
  if(node.textContent!==value) node.textContent=value;
}
function renderMap() {
  if (!world) return;
  get('social-controls').hidden = layer !== 'bonds';
  if (layer === 'bonds') {
    const subject = following === null ? null : world.people[following - 1];
    get<HTMLButtonElement>('read-profile').disabled = !subject;
    get('social-status').textContent = subject ? subject.name + ' · ' + subject.social.bonds.length + ' contacts' : 'Choose a person or advance time to form connections.';
    get<HTMLButtonElement>('closest').disabled = !strongest(world.people, 1);
    get<HTMLButtonElement>('rival').disabled = !strongest(world.people, -1);
  }
  atlas.draw(world, layer, following, place, trails, zoom);
  atlas.planet.highlight(following!==null ? world.people[following-1]?.tile??null : place);
  const caption=zoom==='whole'?'Meet people':'World view';
  const label=get('camera').lastChild!;
  if(label.textContent!==caption) label.textContent=caption;
  get('show-names').hidden = !atlas.showingPeople;
  get('return-focus').hidden=!atlas.detached && zoom!=='whole';
  get('locate').hidden = zoom === 'whole';
  if (zoom !== 'whole') atlas.locator(get<HTMLCanvasElement>('mini'));
  overview.disabled = following === null && place === null && zoom === 'whole';
  get<HTMLButtonElement>('zoom-in').disabled = zoom === 'street';
  get<HTMLButtonElement>('zoom-out').disabled = zoom === 'whole';
  get('inspect').hidden = following === null && place === null;
  mapText('marker',following !== null ? named(following) : (place===null ? undefined : villageAt(world,place)?.name) ?? 'Land');
  const watch=atlas.watched;
  const tile = (following === null ? undefined : world.people[following - 1]?.tile) ?? watch?.voyage?.tile ?? watch?.berth ?? place;
  if(watch?.vessel) mapText('marker',watch.vessel.name);
  mapText('tile-info',tile === null ? 'Tap land to explore' : atlas.describe(tile, world));
  mapText('map-legend',legends[layer]);
}
let frame = 0, lastFrame = 0;
function scheduleFrame() {
  if (frame || !world || document.hidden) return;
  const motion=!atlas.reduced && world.viewing===null;
  if(!dirty && !(motion && (atlas.animated || atlas.camera.moving))) return;
  frame=requestAnimationFrame(now=>{
    frame=0;
    if(!world) return;
    if(dirty) {
      dirty=false;
      renderMap();
      lastFrame=now;
    } else if(atlas.camera.moving || atlas.tracking || now-lastFrame>=30) {
      lastFrame=now;
      if(atlas.camera.moving || atlas.tracking) {
        atlas.draw(world,layer,following,place,trails,zoom);
        get('show-names').hidden=!atlas.showingPeople;
        if(zoom!=='whole') atlas.locator(get<HTMLCanvasElement>('mini'));
      } else atlas.animate(now);
    }
    scheduleFrame();
  });
}
document.addEventListener('visibilitychange',()=>{
  if(document.hidden) {cancelAnimationFrame(frame);frame=0;}
  else redraw();
});
function setZoom(next:Zoom) {
  if(!nav.pinching) {
    atlas.camera.ease(next==='whole' || zoom==='whole'?330:215);
    if(next==='whole') atlas.reset();
  }
  zoom=next;
  redraw();
}
function setLayer(next: Layer) {
  layer = next;
  if (layer === 'bonds' && world && following === null) {
    follow(strongest(world.people, 1) ?? world.people.find(a => !a.death)?.id ?? null);
  }
  for (const item of layerButtons) item.setAttribute('aria-pressed', String(item.dataset.layer === next));
  redraw();
}
function follow(id: number | null) {
  if (id !== null && !world?.people[id - 1]) return;
  if(id!==null || zoom==='whole') { atlas.reset();atlas.camera.ease(300); }
  else if(atlas.camera.view) {
    const {x,y}=atlas.camera.view;
    atlas.center(x,y);
  }
  atlas.watchPort=null;
  following = id;
  place = null;
  picker.value = id === null ? '' : String(id);
  familyKey = '';
  tools.selection();
  redraw();
  renderPerson();
  renderStory();
}
const named = (id?: number) => world?.people[(id ?? 0)-1]?.name ?? 'Someone';
function why(person: PersonView): string {
  const { decision: d, death, sick } = person;
  if (death) return `${person.name} died of ${cause(death.cause)} on day ${Math.floor(death.tick / HOURS_PER_DAY) + 1}.`;
  if (world?.god?.controlled === person.id) {
    if (!d || d.kind === 'wait') return 'Waiting for your orders.';
    if (d.outcome === 'applied') return 'Under your control. Choose the next action or release them to act freely.';
  }
  if (sick) return `${person.name} is ill and resting whenever they safely can.`;
  if (!d) return person.parents ? 'Just born. They start with food and water from their parents.' : 'Just arrived. Press Play to see what they do.';
  const resource = d.resource === 'water' ? 'drinking water' : 'food';
  const reason = d.resource === 'water' ? 'thirsty' : 'hungry';
  if (d.outcome === 'unavailable') {
    if (d.kind === 'extract') return 'There was no available material or unfinished project within reach.';
    if (d.kind === 'gather') return `Tried to gather ${resource}, but there was none left when it was their turn.`;
    if (d.kind === 'share') return 'Tried to share supplies, but the other person moved away or no longer needed them.';
    if (d.kind === 'attack') return 'Went to fight, but their opponent moved out of reach.';
    if (d.kind === 'trade') return 'Went to buy, but the stall was empty or they lacked the other resource.';
    if (d.kind === 'steal') return 'Went to steal from a stall, but someone was guarding it.';
    return 'Tried to act, but could not finish that action this hour.';
  }
  if(d.reason==='outpost') return 'Building a shelter at the landing site.';
  if(d.reason==='sailing') return 'Aboard a ship. Follow the voyage in Villages.';
  if(d.reason==='embark') return 'Walking to the departure shore.';
  if(d.reason==='landfall') return 'Stepping off the boat to explore a new shore.';
  if(d.reason==='shipyard') return d.kind==='build' ? 'Working at the shipyard.' : 'Walking to the shipyard.';
  if(d.reason==='boatbuilding') return d.kind==='build' ? 'Delivered timber to the founding house.' :
    d.kind==='collect-wood' ? 'Cutting timber for a boat.' : person.wood ? 'Bringing timber to the founding house.' : 'Looking for boat timber.';
  switch (d.kind) {
    case 'move': return d.reason==='village' && world?.deposit?.[d.tile] ? 'Heading to a local resource for a village project.' : d.reason === 'village' ? 'Heading back to their village.' : d.reason === 'known-resource' ? `Heading toward a known source of ${resource} to replenish their supplies.` :
      d.reason === 'family' ? 'Heading back to the shelter they call home.' : d.reason === 'shelter' ? 'Looking for wood to help build a shelter.' :
      d.reason === 'business' ? 'Heading back to the stall they run.' : 'Exploring nearby land to find useful places.';
    case 'gather': return `Gathering ${resource} so they have some for later.`;
    case 'consume': return `${d.resource === 'water' ? 'Drinking' : 'Eating'} because they were ${reason}.`;
    case 'rest': return d.reason === 'illness' ? 'Resting to recover from illness.' : 'Resting because they were tired.';
    case 'share': return `Gave ${resource} to ${named(d.target)}, who needed it.`;
    case 'extract': return 'Gathering a local resource for a village project.';
    case 'collect-wood': return 'Collecting wood to help build a shelter.';
    case 'build': return 'Contributed wood to a shared shelter.';
    case 'attack': return d.reason === 'revenge' ? `Fighting ${named(d.target)} back after a robbery.` :
      `Fighting ${named(d.target)} for ${resource} out of desperation.`;
    case 'trade': return `Buys ${resource} at a neighbor's stall.`;
    case 'steal': return `Stealing ${resource} from an unguarded stall out of desperation.`;
    case 'stock': return `Stocking their own stall with ${resource}.`;
    case 'withdraw': return `Taking ${resource} from their own stall.`;
    case 'wait': return 'Waiting in place; no other action was worth taking right now.';
  }
}
function writeReadings(target: HTMLElement, readings: [string, string][]) {
  target.replaceChildren(...readings.map(([label, value]) => {
    const div = document.createElement('div'), dt = document.createElement('dt'), dd = document.createElement('dd');
    dt.textContent = label; dd.textContent = value; div.append(dt, dd);
    return div;
  }));
}
function renderPerson() {
  const person = world && following !== null ? world.people[following - 1] : undefined;
  get('person-card').hidden = !person;
  if (!person || !world) return;
  const portrait = get<HTMLCanvasElement>('portrait').getContext('2d')!;
  portrait.clearRect(0,0,144,144);
  human(portrait,person,appearance(world.seed,person,world.summary.tick),72,161,142,1,1,false,true);
  get('resident-name').textContent = person.name;
  get('activity').textContent = activity(person,world.god?.controlled===person.id);
  const age = ageAt(person, person.death?.tick ?? world.summary.tick);
  const years = Math.floor(age / HOURS_PER_YEAR);
  const days = Math.floor(age / HOURS_PER_DAY);
  get('person-action').textContent = why(person);
  get('person-bio').textContent = `${person.name} · ${person.sex === 'female' ? 'woman' : 'man'} · ${person.religion === null ? 'no faith' : world.religions[person.religion - 1]?.name ?? 'no faith'} · ${years ? `${years} ${years === 1 ? 'year' : 'years'} old` : `${days} ${days === 1 ? 'day' : 'days'} old`} · Generation ${person.generation} · ${person.partners.length} ${person.partners.length === 1 ? 'partner' : 'partners'}`;
  const need = (value: number) => value < 250 ? 'Low' : value < 550 ? 'Rising' : 'High';
  writeReadings(get('person-needs'), [['Health', `${Math.round(person.health / 10)}%`], ['Mind', `${person.genius}/100`], ['Illness', person.sick ? `${Math.ceil(person.sick / 24)} days` : 'None'],
    ['Hunger', need(person.hunger)], ['Thirst', need(person.thirst)], ['Tiredness', need(person.fatigue)], ['Plan today', person.plan ? planLabel(person.plan.kind) : 'None'],
    ['Wood carried', String(person.wood)], ['Food carried', String(person.food)], ['Water carried', String(person.water)]]);
  const social = get('person-social');
  const keySocial = JSON.stringify([person.id, person.social, world.summary.deaths, person.social.bonds.map(b=>named(b.id)),
    person.social.bonds.map(b => world!.people[b.id - 1].social.bonds.find(r => r.id === person.id)?.trust)]);
  if (keySocial !== social.dataset.key) {
    profile(social, person, world.people, id => { follow(id); setLayer('bonds'); });
    social.dataset.key = keySocial;
  }
  const children = world.people.filter(child => child.parents?.includes(person.id)).map(child => child.id);
  const relatives = world.people;
  const grandparents = [...new Set(person.parents?.flatMap(id => relatives[id - 1].parents ?? []) ?? [])];
  const siblings = relatives.filter(a => a.id !== person.id && a.parents?.some(id => person.parents?.includes(id))).map(a => a.id);
  const grandchildren = relatives.filter(a => a.parents?.some(id => children.includes(id))).map(a => a.id);
  const key = JSON.stringify([person.id, person.partners, relatives.length, world.summary.deaths]);
  if (familyKey === key) return;
  familyKey = key;
  const family = get('person-family'); family.replaceChildren();
  const groups: [string, number[]][] = [
    ['Grandparents', grandparents], ['Parents', person.parents ?? []], ['Siblings', siblings],
    ['Partners', person.partners], ['Children', children], ['Grandchildren', grandchildren],
  ];
  if (!groups.some(([, ids]) => ids.length)) family.textContent = 'No family connections recorded yet.';
  for (const [label, ids] of groups) {
    if (!ids.length) continue;
    const prefix = document.createElement('span'); prefix.textContent = label; family.append(prefix);
    for (const id of ids) {
      const button = document.createElement('button'); button.type = 'button';
      const relative = relatives[id - 1];
      button.textContent = relative.name + (relative.death ? ' †' : '');
      button.title = 'Generation ' + relative.generation + (relative.death ? ' · died on day ' + (Math.floor(relative.death.tick / HOURS_PER_DAY) + 1) : ' · living');
      button.addEventListener('click', () => { follow(id); picker.focus({ preventScroll: true }); }); family.append(button);
    }
  }
}
function cause(value: string): string {
  return value === 'multiple' ? 'hunger and thirst' : value === 'old-age' ? 'old age' : value === 'judgment' ? 'divine judgment' : value === 'violence' ? 'their wounds' : value === 'illness' ? 'illness' : value;
}
function headline(event: WorldEvent) {
  switch (event.kind) {
    case 'death': return `${named(event.agent)} died of ${cause(event.cause)}.`;
    case 'shared': return `${named(event.agent)} shared ${event.resource} with ${named(event.recipient)}.`;
    case 'birth': return `${named(event.agent)} was born to ${event.parents.map(named).join(' and ')} (generation ${event.generation}).`;
    case 'family-formed': return `${named(event.agent)} and ${named(event.partner)} formed a household.`;
    case 'village-growth': return event.name + ' is now a ' + stage(event.houses).toLowerCase() + ' with ' + event.houses + (event.houses===1?' home.':' homes.');
    case 'boarded': return named(event.agent)+' boarded '+event.vessel+' for '+event.region+'.';
    case 'departed': return event.vessel+' set sail for '+event.region+'.';
    case 'landfall': return named(event.agent)+' stepped ashore on '+event.region+'.';
    case 'yard-started': return named(event.agent)+' started a shipyard at '+event.name+'.';
    case 'dock-built': return event.name+' finished its dock. Work can begin on '+event.vessel+'.';
    case 'boat-launched': return named(event.agent)+' launched '+event.vessel+'.';
    case 'boatbuilding': return named(event.agent)+' discovered boatbuilding in '+event.name+'.';
    case 'timber-ready': return event.name+' has enough timber for its first boat.';
    case 'project': return event.name + ' completed ' + ecosystems[event.zone].project.toLowerCase() + '.';
    case 'harvest': return event.name + ' harvested ' + event.food + ' food.';
    case 'shelter-built': return `${event.builders.length} people finished building a shelter together.`;
    case 'resource-depleted': return `${named(event.agent)} took the last ${event.resource} from a spot.`;
    case 'resource-discovered': return `${named(event.agent)} found ${event.resource === 'water' ? 'drinking water' : 'food'}.`;
    case 'fight': return event.motive === 'revenge'
      ? `${named(event.agent)} fought ${named(event.target)} for revenge; ${named(event.winner)} won.`
      : `${named(event.agent)} attacked ${named(event.target)} for ${event.resource}; ${named(event.winner)} won.`;
    case 'theft': return `${named(event.agent)} stole ${event.resource} from ${named(event.owner)}'s stall.`;
    case 'fell-ill': return `${named(event.agent)} fell ill.`;
    case 'business-opened': return `${named(event.agent)} opened a ${event.good} stall.`;
    case 'business-closed': return `A ${event.good} stall closed (${event.why === 'no-customers' ? 'no customers' : 'its owner died'}).`;
    case 'business-inherited': return `${named(event.agent)} took over ${named(event.from)}'s ${event.good} stall.`;
    case 'trade': return `${named(event.agent)} bought ${event.resource} from ${named(event.owner)}'s stall.`;
    case 'tech-discovered': return `${named(event.agent)} worked out ${event.tech}.`;
    case 'religion-founded': return `${named(event.agent)} made up a new faith: ${event.name}.`;
    case 'converted': return `${named(event.agent)} joined ${event.name}.`;
    case 'miracle': return event.message;
    case 'sign': return event.power === 'omen' ? 'A sign appeared in the sky. Nobody is told what it means.'
      : event.power === 'rain' ? `Rain fell across the region (${event.water > 0 ? '+' : ''}${event.water} water).`
      : event.power === 'bounty' ? `The land yielded more food (${event.food > 0 ? '+' : ''}${event.food} food).`
      : `A blight struck the region (${event.food} food).`;
    case 'government-formed': return `A settlement chose ${named(event.agent)} as its leader and adopted a rule of ${event.law === 'provision' ? 'sharing food with the needy' : 'shelter first'}.`;
  }
}
function renderNews(force = false) {
  const items = world?.viewing != null ? world.chronicle.filter(e => news === 'latest' || !e.kind.startsWith('resource-')).slice(-30) : world?.[news] ?? [];
  const key = `${news}:${items.map(e => e.seq).join(',')}`;
  if (!force && (key === listKey || events.contains(document.activeElement))) return;
  listKey = key;
  events.replaceChildren();
  if (!items.length) {
    const li = document.createElement('li'); li.textContent = news === 'latest' ? 'Nothing yet. Press Play.' : 'No milestones yet. Try skipping ahead.'; events.append(li);
  }
  for (const event of [...items].reverse()) {
    const row = document.createElement('li'), button = document.createElement('button'), date = document.createElement('span');
    button.type = 'button'; date.textContent = `Day ${Math.floor(event.tick / HOURS_PER_DAY) + 1} · Show on map`;
    button.append(date, headline(event)); row.append(button); events.append(row);
    button.addEventListener('click', () => {
      if(event.kind==='yard-started' || event.kind==='dock-built' || event.kind==='boat-launched') {
        visit(event.tile);page('villages',!phone.matches);return;
      }
      if(event.kind==='boarded' || event.kind==='departed' || event.kind==='landfall') {
        const port=world?.villages.find(v=>v.name===event.name);
        if(port) {watchBoat(port.center);page('villages',!phone.matches);return;}
      }
      atlas.watchPort=null;atlas.reset();following = null; picker.value = ''; place = event.tile;
      redraw(); renderPerson();
      setZoom('close'); hideMobile();
      overview.focus({ preventScroll: true });
    });
  }
}
function roster(target: HTMLElement, rows: [number, string, string][], empty: string) {
  const key = rows.map(row => row.join(':')).join('|');
  if (target.dataset.key === key) return;
  target.dataset.key = key;
  target.replaceChildren();
  if (!rows.length) {
    const li = document.createElement('li'); li.textContent = empty; target.append(li); return;
  }
  for (const [id, date, text] of rows) {
    const row = document.createElement('li'), button = document.createElement('button'), when = document.createElement('span');
    button.type = 'button'; when.textContent = date; button.append(when, text); row.append(button); target.append(row);
    button.addEventListener('click', () => {
      follow(id);
      page('characters');
    });
  }
}
function renderPeople() {
  if (!world) return;
  const day = (tick: number) => `Day ${Math.floor(tick / HOURS_PER_DAY) + 1}`;
  const living = world.people.filter(person => !person.death);
  const sick = living.filter(person => person.sick > 0).sort((a, b) => b.sick - a.sick || a.id - b.id)
    .map(person => [person.id, day(world!.summary.tick), ` ${person.name} · ${person.sex} · ill for about ${Math.ceil(person.sick / 24)} more days`] as [number, string, string]);
  roster(sickList, sick, 'Nobody is sick right now.');
  const dead = world.people.filter(person => person.death).sort((a, b) => b.death!.tick - a.death!.tick || a.id - b.id).slice(0, 12)
    .map(person => [person.id, day(person.death!.tick), ` ${person.name} died of ${cause(person.death!.cause)}`] as [number, string, string]);
  roster(deathList, dead, 'Nobody has died yet.');
  const followers = new Map<number, number>();
  for (const person of living) if (person.religion !== null) followers.set(person.religion, (followers.get(person.religion) ?? 0) + 1);
  const faithLabel = (religion: { tenet: string }) => religion.tenet === 'share' ? 'sharing' : religion.tenet === 'shelter' ? 'building' :
    religion.tenet === 'wander' ? 'wandering' : 'keeping';
  const faiths = world.religions.map(religion => ({ religion, count: followers.get(religion.id) ?? 0 }))
    .sort((a, b) => b.count - a.count || a.religion.id - b.religion.id)
    .map(({ religion, count }) => [religion.founder, `${religion.name} · ${religion.kind === 'invented' ? 'made up on this world' : 'brought by the founders'}`,
      ` · ${count} ${count === 1 ? 'follower' : 'followers'} · ${faithLabel(religion)}`] as [number, string, string]);
  roster(faithList, faiths, 'No faiths yet.');
}
function planLabel(kind: string): string {
  return kind === 'store-food' ? 'Store food' : kind === 'store-water' ? 'Store water' : kind === 'build' ? 'Build a shelter'
    : kind === 'family' ? 'Find a partner' : kind === 'trade' ? 'Trade at the stall' : 'Wander';
}
function paragraph(text: string): HTMLParagraphElement {
  const p = document.createElement('p'); p.textContent = text; return p;
}
function renderStory() {
  const snapshot = world;
  const person = snapshot && following !== null ? snapshot.people[following - 1] : undefined;
  const day = Math.max(1, Number(storyDay.value) || 1);
  storyDayLabel.textContent = String(day);
  storySettlement.replaceChildren();
  if (!snapshot) return;
  const week = dispatch(day, snapshot.people, snapshot.religions, snapshot.chronicle);
  dispatchText.replaceChildren(...week.map(paragraph));
  if (!person) {
    storyPlace.textContent = 'Nobody is being followed.';
    storyProse.replaceChildren(paragraph('Follow a person to read their life.'));
    return;
  }
  storyPlace.textContent = `${person.name} · ${person.sex === 'female' ? 'woman' : 'man'} · ${person.religion === null ? 'no faith' : snapshot.religions[person.religion - 1]?.name ?? 'no faith'} · ${person.plan ? planLabel(person.plan.kind) : 'no plan today'}`;
  const home = person.home;
  const government = home === null ? undefined : snapshot.governments.find(entry => entry.tile === home);
  const residents = home === null ? 0 : snapshot.people.filter(other => !other.death && other.home === home).length;
  const stalls = home === null ? 0 : snapshot.businesses.filter(shop => shop.closed === null && shop.tile === home).length;
  writeReadings(storySettlement, [
    ['Home', home === null ? 'None' : `Shelter at square ${home}`],
    ['Leader', government ? `${named(government.leader)}` : 'None'],
    ['Rule', government ? government.law === 'provision' ? 'Provision' : 'Shelter first' : 'None'],
    ['Residents', String(residents)],
    ['Stalls', String(stalls)],
    ['Health', `${Math.round(person.health / 10)}%`],
    ['Faith', person.religion === null ? 'No faith' : snapshot.religions[person.religion - 1]?.name ?? 'No faith'],
    ['Life', person.death ? `Died of ${cause(person.death.cause)}` : `${Math.floor(ageAt(person, snapshot.summary.tick) / HOURS_PER_YEAR)} years old`],
  ]);
  const lines = lifeStory(person, snapshot.people, snapshot.religions, snapshot.chronicle);
  const key = `${person.id}:${day}:${week.join('|')}:${lines.join('|')}`;
  if (storyProse.dataset.key === key) return;
  storyProse.dataset.key = key;
  storyProse.replaceChildren(...lines.map(paragraph));
}
function renderTrends() {
  const latest = trends.latest;
  const key = latest ? `${latest.tick}` : 'none';
  if (trendsKey.dataset.key !== key) {
    trendsKey.dataset.key = key;
    trendsKey.replaceChildren(...TREND_KEYS.map(name => {
      const item = document.createElement('li');
      item.textContent = `${TREND_LABELS[name]} ${latest ? latest[name] : '—'}`;
      item.style.color = TREND_COLORS[name];
      return item;
    }));
  }
  const viewingPast = world !== null && world.viewing !== null;
  trendsNote.textContent = viewingPast ? 'The lines pause while you look back at an earlier day.'
    : latest ? `The lines follow the live world from day 1. Latest point: day ${Math.floor(latest.tick / HOURS_PER_DAY) + 1}.`
    : 'The lines begin when the world starts to play.';
}
function update(snapshot: Snapshot) {
  if (snapshot.fresh) {
    atlas.watchPort=null;
    place=null;
    following = snapshot.size!==MASSIVE && snapshot.summary.tick===0 && !snapshot.people[25]?.death ? 26 : null;
    zoom = following || place!==null ? 'street' : 'whole';
    layer = 'people';
    for (const btn of layerButtons) btn.setAttribute('aria-pressed',String(btn.dataset.layer === layer));
    get('atlas-tab').hidden=snapshot.size!==MASSIVE;
    page(snapshot.size===MASSIVE?'geography':following?'characters':'summary',false);
    hideMobile();
    get<HTMLDialogElement>('worlds').close();
    cover(get<HTMLCanvasElement>('cover'), snapshot.seed);
    get('world-id').textContent = snapshot.size===MASSIVE?'MASSIVE  /  2,048 × 2,048':'ISLAND  /  ' + String(snapshot.seed).padStart(3,'0');
    const names = ['Windhaven','Valoria','Eldermere','Silverfen','Aurelia','Greenfall','Solstice','Ashen Bay','Evermist','Ithara'];
    get('island-name').textContent = get('short-title').textContent = names[snapshot.seed % names.length];
    trails.clear();
    trends.reset();
    lastSign = 0;
    pendingSign = null;
    storyDay.value = '1';
    delete storyDay.dataset.touched;
    delete get('person-social').dataset.key;
    picker.length = 1; optionsCount = 0;
    familyKey = '';
  }
  if (world?.viewing !== snapshot.viewing) { trails.clear(); listKey=''; }

  if (following !== null && !snapshot.people[following - 1]) following = null;
  if (snapshot.feedback && world && snapshot.people.some((a,i)=>world!.people[i]?.name !== a.name)) {
    familyKey = ''; listKey = ''; delete get('person-social').dataset.key;
  }
  world = snapshot;
  atlas.planet.update(snapshot);
  skies.update(snapshot);
  const { summary } = world;
  if (snapshot.viewing === null) { trends.sample(snapshot); trends.draw(); }
  for (const person of snapshot.people) {
    if (person.death) { trails.delete(person.id); continue; }
    const path = trails.get(person.id) ?? [];
    if (path[path.length - 1] !== person.tile) path.push(person.tile);
    if (path.length > 6) path.shift();
    trails.set(person.id, path);
  }
  for (const event of snapshot.latest) {
    if (event.kind === 'sign' && event.seq > lastSign) { lastSign = event.seq; pendingSign = headline(event); }
  }
  const absoluteDay = 1 + Math.floor(summary.tick / HOURS_PER_DAY);
  storyDay.max = String(absoluteDay);
  if (!storyDay.dataset.touched || Number(storyDay.value) > absoluteDay) storyDay.value = String(absoluteDay);
  // The rewind slider only offers the moments a full world state was kept, never arbitrary hours.
  const live = liveNow(snapshot);
  const shown = viewingNow(snapshot);
  const firstSnapshot = snapshot.history[0] ?? 0;
  rewindSlider.min = String(Math.min(firstSnapshot, live));
  rewindSlider.max = String(live);
  rewindSlider.value = String(Math.min(Math.max(shown, firstSnapshot), live));
  rewindLabel.textContent = shown >= live ? 'now' : `day ${Math.floor(shown / HOURS_PER_DAY) + 1} of day ${Math.floor(live / HOURS_PER_DAY) + 1} · looking back`;
  for (const key of ['living', 'deaths', 'births', 'shelters', 'sick', 'supplied', 'businesses', 'fights', 'females', 'males', 'technologies', 'governments', 'religions', 'believers', 'game', 'generation', 'tick'] as const) get(key).textContent = String(summary[key]);
  get('season').textContent = summary.season.charAt(0).toUpperCase() + summary.season.slice(1);
  journal(snapshot);
  get('vitals').textContent = summary.living + ' / ' + summary.populationLimit + ' alive · ' + summary.births + ' births · ' + summary.deaths + ' deaths';
  get('date').textContent = `${summary.season.charAt(0).toUpperCase() + summary.season.slice(1)}, year ${summary.year}, day ${summary.day}, ${String(summary.hour).padStart(2, '0')}:00`;
  get('limit').hidden = !summary.atCapacity;
  if (snapshot.terrain || optionsCount !== world.people.length || get('cohorts').dataset.deaths !== String(summary.deaths)) {
    const cohorts = get('cohorts'); cohorts.replaceChildren(); cohorts.dataset.deaths = String(summary.deaths);
    const counts = new Map<number, { total: number; living: number; first: number }>();
    for (const a of world.people) {
      const count = counts.get(a.generation) ?? { total: 0, living: 0, first: a.id };
      count.total++;
      if (!a.death) {
        if (count.living === 0) count.first = a.id;
        count.living++;
      }
      counts.set(a.generation, count);
    }
    for (const [generation, count] of counts) {
      const button = document.createElement('button');
      button.style.borderLeft = '4px solid ' + generationColors[(generation - 1) % generationColors.length];
      button.textContent = 'Gen ' + generation + ' · ' + count.living + ' of ' + count.total + ' alive';
      button.onclick = () => { follow(count.first); setLayer('generations'); };
      cohorts.append(button);
    }
  }
  if (optionsCount > world.people.length) { picker.length = 1; optionsCount = 0; }
  get('digest').textContent = world.digest || 'Check replay to calculate the current fingerprint.';
  for (let i = optionsCount; i < world.people.length; i++) picker.add(new Option(world.people[i].name, String(world.people[i].id)));
  for (const a of world.people) {
    const name = (a.death ? '† ' : '') + a.name;
    if (picker.options[a.id].text !== name) picker.options[a.id].text = name;
  }
  optionsCount = world.people.length;
  picker.value = following === null ? '' : String(following);
  panel.update(snapshot,place);
  tools.update(snapshot);
  redraw(); renderPerson(); renderPeople(); renderStory(); renderTrends(); renderNews(Boolean(snapshot.terrain));
}

const mapCache=new MapCache();
worker.onmessage = ({ data }: MessageEvent<Reply>) => {
  busy = false;
  if (data.type === 'error') {
    queued = null; tools.failed();
    closeDialogs();
    if (data.restart) world = null;
    stop(); report(data.message, true); refreshSaved(); return;
  }
  if (data.type === 'verified') {
    get('digest').textContent=data.digest;
    report(data.matches ? 'Replay matches: the same map number gave exactly the same world.' : 'Replay did not match.', !data.matches);
    controls(); return;
  }
  if (data.type === 'saved') {
    status.hidden = true;
    const asFile = pendingSave === 'download';
    pendingSave = null;
    if (asFile) {
      download({ name: saveName.value.trim() || `World ${data.seed}`, text: data.text });
      report('File ready to download.'); controls();
    } else void storeWorld(data);
    return;
  }
  update(mapCache.apply(data));
  if (queued) { const command = queued; queued = null; request(command); return; }
  if (data.feedback) { report(data.feedback); pendingSign=null; lastSign=data.latest.at(-1)?.seq ?? 0; controls(); return; }
  if (!data.summary.living) { stop('Everyone has died. Create a person or choose someone to revive.'); return; }
  if (pendingSign) { report(pendingSign); pendingSign = null; controls(); return; }
  if (data.viewing !== null) { report(`Looking back at day ${Math.floor(data.viewing / HOURS_PER_DAY) + 1}. Press Return to now.`); controls(); return; }
  if (playing) {
    report('Playing'); controls(); timer = setTimeout(playStep, 485/speed);
  } else { report(data.summary.tick ? 'Paused. Press Play to keep going.' : 'Ready. Press Play to start.'); controls(); }
};

async function storeWorld(saved: { text: string; tick: number; seed: number; size: number; people: number }) {
  const name = saveName.value.trim() || `World ${saved.seed}, day ${Math.floor(saved.tick / HOURS_PER_DAY) + 1}`;
  const entry = { name, saved: Date.now(), tick: saved.tick, seed: saved.seed, size: saved.size, people: saved.people, text: saved.text };
  try {
    await browserStorage.put(entry);
    storageStatus.textContent = `Saved as “${name}”.`;
    saveName.value = '';
    await refreshSaved();
  } catch (error) {
    storageStatus.textContent = `${error instanceof Error ? error.message : 'Could not store the world.'} Use Download file instead.`;
    download(entry);
  }
  controls();
}
function download(entry: { name: string; text: string }) {
  const blob = new Blob([entry.text], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `${entry.name.replace(/[^\w -]+/g, '').trim() || 'civilization-zero'}.cz0.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}
async function refreshSaved() {
  if (!browserStorage.available()) { storageStatus.textContent = 'This browser cannot keep saved worlds here. Download a file instead.'; return; }
  try {
    const saved = await browserStorage.list();
    savedList.replaceChildren();
    if (!saved.length) {
      const li = document.createElement('li'); li.className = 'muted'; li.textContent = 'Nothing saved yet.'; savedList.append(li); return;
    }
    for (const entry of saved) {
      const li = document.createElement('li'), name = document.createElement('span'), load = document.createElement('button'), remove = document.createElement('button');
      name.className = 'saved-name';
      name.append(entry.name);
      const meta = document.createElement('span'); meta.className = 'saved-meta';
      meta.textContent = `World ${entry.seed} · day ${Math.floor(entry.tick / HOURS_PER_DAY) + 1} · ${entry.size} × ${entry.size}`;
      name.append(meta);
      load.type = 'button'; load.className = 'quiet'; load.textContent = 'Open';
      remove.type = 'button'; remove.className = 'quiet'; remove.textContent = 'Remove';
      load.addEventListener('click', async () => {
        const full = await browserStorage.get(entry.name);
        if (full?.text) request({ command: 'load', text: full.text }, `Opening “${entry.name}”…`);
      });
      remove.addEventListener('click', async () => {
        await browserStorage.remove(entry.name);
        await refreshSaved();
      });
      li.append(name, load, remove);
      savedList.append(li);
    }
  } catch (error) {
    storageStatus.textContent = error instanceof Error ? error.message : 'Could not list saved worlds.';
  }
}

play.addEventListener('click', () => {
  tools.cancel();
  if (playing) { stop(busy ? 'Pausing…' : 'Paused. Press Play to keep going.'); return; }
  playing = true; report('Playing…'); controls(); playStep();
});
rewindSlider.addEventListener('change', () => {
  if (!world) return;
  const chosen = Number(rewindSlider.value);
  const tick = [...world.history, liveNow(world)].reduce((a, b) => Math.abs(a - chosen) <= Math.abs(b - chosen) ? a : b);
  if (!Number.isFinite(tick)) return;
  stop();
  request({ command: 'rewind', tick }, `Looking back to day ${Math.floor(tick / HOURS_PER_DAY) + 1}…`);
});
backNow.addEventListener('click', () => {
  if (!world) return;
  stop();
  request({ command: 'rewind', tick: liveNow(world) }, 'Returning to today…');
});
saveButton.addEventListener('click', () => { stop(); pendingSave = 'keep'; request({ command: 'save' }, 'Saving this world…'); });
exportButton.addEventListener('click', () => {
  if (!world) return;
  stop();
  pendingSave = 'download';
  request({ command: 'save' }, 'Preparing the file…');
});
importButton.addEventListener('click', () => importFile.click());
importFile.addEventListener('change', async () => {
  const file = importFile.files?.[0];
  importFile.value = '';
  if (!file) return;
  if (file.size > 16 * 1024 * 1024) { storageStatus.textContent = 'That file is larger than 16 MiB.'; return; }
  const text = await file.text();
  stop();
  request({ command: 'load', text }, `Opening ${file.name}…`);
});
if (browserStorage.available()) void refreshSaved();
else storageStatus.textContent = 'This browser cannot keep saved worlds here. Download a file instead.';
worker.onerror = () => { world = null; busy = false; stop(); report('Something broke. Reload the page to start again.', true); };
let resumeOnReturn = false;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    // Leaving the app stops the loop; coming back resumes it, so a glance away does not end the run.
    resumeOnReturn = playing;
    if (playing) stop('Paused while away. It will resume when you come back.');
  } else if (resumeOnReturn) {
    resumeOnReturn = false;
    if (!playing && world) { playing = true; report('Playing…'); controls(); playStep(); }
  }
});
function visit(tile:number) {
  if(!world) return;
  tools.cancel();
  follow(null);atlas.reset();place=tile;
  panel.update(world,tile);
  setLayer('people');setZoom('street');hideMobile();
}
atlas.planet.guide.changed=redraw;
atlas.planet.guide.visit=tile=>{ atlas.planet.visit?.(tile); setZoom('street'); };
atlas.planet.visit=tile=>{
  if(!world) return;
  if (tools.choosingDestination) {
    atlas.center(tile % world.size + .5, Math.floor(tile / world.size) + .5);
  } else {
    tools.cancel();follow(null);atlas.reset();place=tile;
  }
  setLayer('people');setZoom('detail');hideMobile();
};
function watchBoat(center:number) {
  visit(center);
  if(get('villages').hidden) page('villages',!phone.matches);
  atlas.watchPort=center;
  redraw();
}
const panel=villagePanel(visit,watchBoat,origin=>atlas.planet.destinations(origin),(tile,destination)=>{
  stop();
  const message:Request={command:'god',action:{type:'voyage',tile,destination}};
  if(busy) queued=message;
  else request(message);
  watchBoat(tile);
});
get('mode').addEventListener('change',()=>{if(world)panel.update(world,place);});
get('scan-villages').onclick=()=>{tools.cancel();follow(null);setLayer('lands');setZoom('whole');hideMobile();};
get('config').addEventListener('submit', event => { event.preventDefault(); stop(); request({command:'new'},'Charting continents and oceans…'); });
for (const button of buttons) button.addEventListener('click', () => request({ command: 'advance', ticks: Number(button.dataset.ticks) }, 'Skipping ahead…'));
verify.addEventListener('click', () => request({ command: 'verify' }, 'Replaying from the very start…'));
for (const side of [1, -1] as const) {
  get(side === 1 ? 'closest' : 'rival').onclick = () => {
    if (!world) return;
    const id = strongest(world.people, side);
    if (id !== null) { follow(id); setZoom('closer'); }
  };
}
get('read-profile').onclick = () => page('characters');
get('see-bonds').onclick = () => {
  setLayer('bonds'); setZoom('closer');
  hideMobile();
};
picker.addEventListener('change', () => {
  follow(picker.value ? Number(picker.value) : null);
  if (following) { setLayer('people'); setZoom('street'); hideMobile(); }
});
get('show-names').onclick = () => {
  atlas.names = !atlas.names;
  get('show-names').setAttribute('aria-pressed',String(atlas.names)); redraw();
};
get('camera').onclick = () => {
  if (!world) return;
  if (zoom !== 'whole') { overview.click(); if(world.size===MASSIVE) page('geography',false); return; }
  tools.cancel();
  const a = world.people.find(p=>p.id === (world?.god?.controlled ?? 26) && !p.death) ?? world.people.find(p=>!p.death);
  if (a) { follow(a.id); setLayer('people'); setZoom('street'); if (!phone.matches) page('characters'); }
};
overview.addEventListener('click', () => {
  if (!tools.choosingDestination) follow(null);
  setZoom('whole');
});
const cinema=get('cinema');
function cinematic(on:boolean) {
  if(!world) return;
  tools.cancel();skies.close();hideMobile();
  atlas.scenic=on;
  atlas.editing=!on && !get('tools-terrain').hidden;
  document.body.classList.toggle('cinematic',on);
  cinema.setAttribute('aria-pressed',String(on));
  cinema.title=on?'Exit cinematic view (H)':'Cinematic view (H)';
  cinema.setAttribute('aria-label',cinema.title);
  cinema.replaceChildren(icon(on?'X':'Telescope'));
  if(on) setLayer('people');
  atlas.camera.ease(240);
  redraw();
  cinema.blur();
}
cinema.onclick=()=>cinematic(!atlas.scenic);
const skies=skyPanel(atlas,redraw,()=>{
  if(layer!=='people' && layer!=='lands') { tools.cancel();setLayer('people'); }
});
atlas.canvas.addEventListener('click', event => {
  if (!world) return;
  if (busy && tools.targeting) return;
  if (nav.dragged) return;
  if (tools.click(event)) return;
  const region=atlas.findRegion(event);
  if(region!==undefined) {atlas.planet.visit?.(region);return;}
  const center=atlas.findSettlement(event);
  if(center!==undefined) { visit(center);if(!atlas.scenic) page('villages',!phone.matches);return; }
  const hit=atlas.findTile(event,true);
  const vessel=world.villages.find(v=>v.boat?.yard?.voyage?.tile===hit);
  if(vessel) {
    watchBoat(vessel.center);
    if(!atlas.scenic) page('villages',!phone.matches);
    return;
  }
  const id = atlas.findPerson(event, world);
  if (id !== null) {
    follow(id);
    if(atlas.scenic) { setZoom('street');return; }
    if (!tools.activatePerson()) { setZoom('street'); page('characters'); }
    else if (!phone.matches && !document.body.classList.contains('collapsed')) page('characters');
    return;
  }
  const target = hit;
  if(target!==null && world.villages.some(v=>v.boat?.yard?.berth===target)) {
    visit(target);
    if(!atlas.scenic) page('villages',true);
    return;
  }
  const tile = atlas.findTile(event);
  if (tile === null) return;
  if(villageAt(world,tile) || world.shelters.some(s=>s.tile===tile)) { visit(tile); if(!atlas.scenic) page('villages',!phone.matches); return; }
  follow(null);atlas.reset();place = tile;
  setZoom(zoom === 'whole' ? 'close' : zoom);
});
for (const button of layerButtons) button.addEventListener('click', () => setLayer(button.dataset.layer as Layer));
for (const button of newsButtons) button.addEventListener('click', () => {
  news = button.dataset.news as typeof news;
  for (const item of newsButtons) item.setAttribute('aria-pressed', String(item === button));
  renderNews(true);
});
storyDay.addEventListener('input', () => { storyDay.dataset.touched = 'yes'; renderStory(); });
request({command:'new'},'Charting continents and oceans…');

const phone = matchMedia('(max-width: 940px)');
function hideMobile() { document.body.classList.remove('sheet'); }
function toggleJournal(open:boolean) {
  document.body.classList.toggle('collapsed',!open);
  get('panel-toggle').replaceChildren(icon(open ? 'PanelRightClose' : 'PanelRightOpen'));
  get('panel-toggle').setAttribute('aria-expanded',String(open));
}
function page(id:string, open=true) {
  if(atlas.planet.guide.active || id==='geography') redraw();
  for (const item of document.querySelectorAll<HTMLElement>('.page')) item.hidden = item.id !== id;
  for (const button of document.querySelectorAll<HTMLElement>('[data-view]')) button.setAttribute('aria-pressed',String(button.dataset.view===id));
  if (open) {
    toggleJournal(true);
    if (phone.matches) document.body.classList.add('sheet');
  }
  document.querySelector('.pages')!.scrollTop = 0;
}
for (const link of document.querySelectorAll<HTMLButtonElement>('[data-view],[data-page]')) {
  link.onclick=()=>page(link.dataset.view ?? link.dataset.page!);
}
get('mobile-panel').onclick=()=>document.body.classList.add('sheet');
get('fold').onclick=hideMobile;
get('panel-toggle').onclick=()=>toggleJournal(document.body.classList.contains('collapsed'));
get('clear').onclick=()=>follow(null);
phone.onchange=()=>{ toggleJournal(true); hideMobile(); };
function closeDialogs() {
  for (const el of document.querySelectorAll<HTMLDialogElement>('dialog[open]')) el.close();
}
for (const button of document.querySelectorAll<HTMLElement>('[data-open]')) {
  button.onclick=()=>{
    const id=button.dataset.open!;
    if (playing && id !== 'stats') stop('Paused.');
    if (id !== 'help') tools.cancel();
    get<HTMLDialogElement>(id).showModal();
  };
}
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.querySelector<HTMLElement>('[data-close]')!.onclick=()=>dialog.close();
  dialog.onclick=e=>{if (e.target===dialog) dialog.close();};
}
for (const button of [...buttons,verify,backNow]) button.addEventListener('click',closeDialogs);
rewindSlider.addEventListener('change',closeDialogs);
for (const button of document.querySelectorAll<HTMLElement>('[data-speed]')) {
  button.onclick=()=>{
    speed=Number(button.dataset.speed);
    for (const option of document.querySelectorAll('[data-speed]')) option.setAttribute('aria-pressed',String(option===button));
  };
}
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-resource]')) {
  button.onclick=()=>{setLayer(button.dataset.resource as Layer);hideMobile();};
}
if (!document.fullscreenEnabled) get('expand').hidden=true;
get('expand').onclick=async()=>{
  if (document.fullscreenElement) await document.exitFullscreen();
  else await document.documentElement.requestFullscreen();
};
document.onfullscreenchange=()=>{
  const active=!!document.fullscreenElement;
  get('expand').replaceChildren(icon(active?'Minimize':'Maximize'));
  get('expand').title=active?'Exit full screen':'Full screen';
};

function journal(snapshot: Snapshot) {
  const {summary:s}=snapshot;
  get('year-day').textContent='Year '+s.year+' · Day '+s.day;
  get('time-of-day').textContent=get('season').textContent+' · '+String(s.hour).padStart(2,'0')+':00';
  const dayIcon = get('day-icon');
  if (dayIcon.dataset.season!==s.season) {
    dayIcon.dataset.season=s.season;
    dayIcon.replaceChildren(icon(s.season==='winter'?'Snowflake':s.season==='autumn'?'Leaf':s.season==='spring'?'Sprout':'Sun'));
  }
  get('mobile-living').textContent=s.living+' alive';
  get('map-caption').textContent=snapshot.size+' × '+snapshot.size;
  get('capacity').textContent='/ '+s.populationLimit;
  get('generation-label').textContent='Gen. '+s.generation;
  for(const label of document.querySelectorAll<HTMLElement>('[data-copy]')) label.textContent=get(label.dataset.copy!).textContent;
  for (const resource of ['food','water'] as const) {
    const total=s.onLand[resource], cap=snapshot[resource].totalCapacity;
    get(resource+'-count').textContent=total.toLocaleString('en-US');
    get(resource+'-bar').style.width=(cap?100*total/cap:0)+'%';
    get(resource+'-count').parentElement!.title=total+' of '+cap+' on land. Show '+resource+' layer';
  }
  const recent=get('recent');
  const stories = snapshot.viewing !== null ? snapshot.chronicle :
    snapshot.milestones.length ? snapshot.milestones : snapshot.latest.length ? snapshot.latest : snapshot.chronicle;
  const key=String(stories.at(-1)?.seq ?? 0);
  if (recent.dataset.key===key && !snapshot.terrain) return;
  recent.dataset.key=key;
  recent.replaceChildren();
  for (const event of stories.slice(-4).reverse()) {
    const row=document.createElement('li'), text=document.createElement('button'), date=document.createElement('small');
    date.textContent='Day '+(1+Math.floor(event.tick/HOURS_PER_DAY))+' · '+String(event.tick%24).padStart(2,'0')+':00';
    text.append(headline(event),date);
    text.onclick=()=>{follow(null);atlas.reset();place=event.tile;setZoom('close');hideMobile();};
    row.append(icon(event.kind==='death'?'Skull':event.kind==='birth'?'Sprout':event.kind==='shelter-built'?'House':
      event.kind==='family-formed'?'Heart':event.kind==='fight'?'TriangleAlert':'ScrollText'),text);
    recent.append(row);
  }
  if (!stories.length) {
    const row=document.createElement('li'), text=document.createElement('div'), date=document.createElement('small');
    date.textContent='Day 1 · 00:00';
    text.append('100 founders arrived on this world.',date);
    row.append(icon('Footprints'),text);recent.append(row);
  }
}

const hover=get('hover-info');
const nav=navigation({
  atlas,tools,redraw,zoom:()=>zoom,setZoom,ready:()=>!!world && !!atlas.camera.view,
  following:()=>following!==null,hover:showHover
});
function returnFocus() {
  if(following===null && place===null) return;
  atlas.reset();setZoom('street');
}
get('return-focus').onclick=returnFocus;
function showHover(e:PointerEvent) {
  if(!world || atlas.scenic) return;
  const tile=atlas.findTile(e,world.size===MASSIVE), id=tools.targeting ? null : atlas.findPerson(e,world);
  if (id===null && (tile===null || playing)) return;
  hover.textContent=id===null?atlas.describe(tile!,world):world.people[id-1].name+' · '+activity(world.people[id-1],world.god?.controlled===id);
  hover.hidden=false;
  const box=atlas.canvas.getBoundingClientRect();
  hover.style.left=Math.min(box.width-hover.offsetWidth-10,e.clientX-box.left+16)+'px';
  hover.style.top=Math.min(box.height-hover.offsetHeight-10,e.clientY-box.top+16)+'px';
}
atlas.canvas.addEventListener('click',()=>{hover.hidden=true;});
new ResizeObserver(redraw).observe(atlas.canvas);
new ResizeObserver(([entry]) => {
  atlas.dockHeight = entry.contentRect.height;
  document.documentElement.style.setProperty('--dock-height', atlas.dockHeight + 'px');
  redraw();
}).observe(document.querySelector('.authority')!);
document.addEventListener('keydown',e=>{
  if (document.querySelector('dialog[open]') || e.altKey || e.metaKey || e.ctrlKey ||
    (e.target instanceof HTMLElement && e.target.matches('input,select,textarea'))) return;
  if(e.key.toLowerCase()==='h' && !e.repeat) {cinematic(!atlas.scenic);return;}
  if(atlas.scenic && e.key==='Escape') {cinematic(false);return;}
  if (!atlas.scenic && tools.key(e.key)) { e.preventDefault(); return; }
  if (e.key==='Escape') {
    if (tools.targeting) tools.cancel(); else if (document.body.classList.contains('sheet')) hideMobile();
    else follow(null);
  } else if (e.code==='Space' && !e.repeat && !(e.target instanceof HTMLButtonElement)) {
    e.preventDefault();play.click();
  } else if (e.key==='+' || e.key==='=') nav.changeZoom(1);
  else if (e.key==='-') nav.changeZoom(-1);
  else if(e.key.toLowerCase()==='f') returnFocus();
  else if (e.key==='0') overview.click();
});
