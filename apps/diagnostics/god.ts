import { shiftReady, TIMBER_COST } from '../../packages/sim-core/boatbuilding.ts';
import { ecosystems } from '../../packages/sim-core/ecosystems.ts';
import { MASSIVE } from '../../packages/sim-core/model.ts';
import { brushArea, TRAITS } from '../../packages/sim-core/authority.ts';
import type { Brush, GodCommand, Order, Trait } from '../../packages/sim-core/authority.ts';
import type { Divine } from '../../packages/sim-core/model.ts';
import type { Atlas, Layer } from './atlas.ts';
import type { Request, Snapshot } from './protocol.ts';

type Tab = 'powers' | 'terrain' | 'control' | 'world';
type Target = 'farm' | Divine | 'teleport' | 'create' | 'walk';
type Gift = Extract<GodCommand, {type:'person'}>['action'];
type Law = Extract<GodCommand, {type:'world'}>['action'];
type Host = {
  atlas: Atlas;
  world(): Snapshot | null;
  selected(): number | null;
  follow(id: number | null): void;
  visit(tile:number): void;
  focus(): void;
  fit(): void;
  layer(value: Layer): void;
  pause(): void;
  send(request: Request): void;
  redraw(): void;
  report(message: string, error?: boolean): void;
};
const tints = { plains:'#c8e777', forest:'#5ddd87', highland:'#e3caff', coast:'#ffe098',
  ocean:'#3394fa', spring:'#82f1ff', orchard:'#ffee80', herd:'#faa55a' };
const directions: Record<string,Order> = { arrowup:'north', arrowdown:'south', arrowleft:'west', arrowright:'east',
  w:'north', s:'south', a:'west', d:'east' };
const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const button = (id: string) => get<HTMLButtonElement>(id);
const group = (key: string) => [...document.querySelectorAll<HTMLButtonElement>('[data-' + key + ']')];
const press = (el: HTMLElement, on: boolean) => el.setAttribute('aria-pressed', String(on));

export function godTools(host: Host) {
  const { atlas } = host;
  const dock = document.querySelector<HTMLElement>('.authority')!;
  const subject = get<HTMLSelectElement>('subject'), mode = get<HTMLSelectElement>('mode');
  const status = get('divine-status'), radius = get<HTMLInputElement>('radius');
  const tabs = group('tool'), powers = group('power'), gifts = group('gift'), laws = group('law'), brushes = group('brush');
  const preview = get<HTMLCanvasElement>('brush-preview');
  const identity = get<HTMLDialogElement>('identity'), name = get<HTMLInputElement>('new-name'), faith = get<HTMLSelectElement>('new-faith');
  const controls = [...dock.querySelectorAll<HTMLButtonElement>('button')];
  let tab: Tab = 'powers', target: Target | null = null, brush: Brush | null = null;
  let locked = true, pendingSelection: number | null = null, editingId = 0;
  let walking: number | null = null, walkTimer: ReturnType<typeof setTimeout> | undefined;
  let stroke: { id:number; last:number; path: Set<number> } | null = null;
  const chosen = () => host.world()?.people[(host.selected() ?? 0) - 1];
  const god = () => mode.value === 'god';
  const send = (action: GodCommand) => {
    if (locked || !god()) return;
    if (walking !== null) stopWalk();
    host.pause();
    host.send({ command:'god', action });
  };
  const personal = (action: Gift) => {
    const id = host.selected();
    if (id) send({ type:'person', id, action });
  };
  function stopWalk() {
    if (walking === null) return;
    clearTimeout(walkTimer);
    walking = null;
    atlas.route = [];
    host.redraw();
  }
  function nextStep() {
    const a = chosen(), world = host.world();
    if (!a || a.id !== walking || !world || locked || document.hidden || document.querySelector('dialog[open]') ||
        world.god?.controlled !== a.id || !atlas.route.length) { stopWalk(); render(); return; }
    const delta = atlas.route[0] - a.tile;
    const action = delta === 1 ? 'east' : delta === -1 ? 'west' : delta === world.size ? 'south' : 'north';
    host.send({ command:'god', action:{ type:'order', id:a.id, action } });
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden && walking !== null) { stopWalk(); render(); } });
  function clear() {
    stopWalk();
    target = brush = stroke = null;
    if(atlas.planting) { atlas.planting=false; host.redraw(); }
    preview.getContext('2d')!.clearRect(0,0,preview.width,preview.height);
  }
  function render() {
    const world = host.world(), person = chosen(), controlled = world?.god?.controlled;
    const possessing = !!person && person.id === controlled;
    const observing = mode.value === 'observe';
    const wait = world ? Math.max(0, world.summary.nextSign - world.summary.tick) : 0;
    const godMode = god();
    for (const b of controls) b.disabled = locked;
    mode.disabled = locked;
    subject.disabled = locked;
    for (const b of tabs) {
      const active = !observing && tab === b.dataset.tool;
      press(b, active);
      b.hidden = !godMode && b.dataset.tool !== 'powers';
      get('tools-' + b.dataset.tool).hidden = !active;
    }
    get('observe-note').hidden = !observing;
    button('undo').hidden = !godMode;
    button('undo').disabled = locked || !world?.canUndo;
    button('create').hidden = button('restore').hidden = godMode === false;
    press(button('create'), target === 'create');
    get('cooldown').hidden = godMode;
    get('cooldown').textContent = wait ? 'Ready in ' + Math.ceil(wait / 24) + 'd' : 'Ready';
    for (const b of powers) {
      press(b, target === b.dataset.power);
      b.disabled = locked || (!godMode && wait > 0);
    }
    for (const b of brushes) press(b, brush === b.dataset.brush);
    press(button('pan-tool'), !brush && !target);
    press(button('plant-field'),target==='farm');
    button('village-plant').hidden=!godMode || world?.viewing!=null || !world?.villages.length;
    button('village-plant').disabled=locked;
    for (const b of laws) {
      if (b.dataset.law === 'protection') press(b, !!world?.god?.protection);
      if (b.dataset.law === 'needs') press(b, !!world?.god?.needs);
      if (b.dataset.law === 'knowledge') b.disabled = locked || world?.summary.technologies === 3;
    }
    button('control-person').hidden = !godMode || world?.viewing != null;
    button('control-person').disabled = locked;
    button('control-person').lastChild!.textContent = person?.death ? 'Revive person' : possessing ? 'Open controls' : 'Control person';
    subject.value = String(person?.id ?? '');
    get('vitals-mini').textContent = !person ? 'Or tap someone' : person.death ? 'Deceased'
      : '♥ ' + Math.ceil(person.health / 10) + '% · Food ' + person.food + ' · Water ' + person.water + ' · Wood ' + person.wood;
    button('possess').textContent = possessing ? 'Release' : 'Possess';
    button('possess').disabled = locked || !person;
    button('possess').hidden = !!person?.death;
    button('revive').hidden = !person?.death;
    get('gifts').hidden = !person || !!person.death;
    get('orders').hidden = !possessing;
    const trip=world?.villages.find(v=>v.boat?.yard?.voyage?.origin===person?.tile)?.boat?.yard?.voyage;
    button('board').hidden=!trip || trip.phase!=='boarding' || trip.crew.length>=4;
    get('orders').hidden=!possessing || person?.decision?.reason==='sailing';
    const zone = person && world?.biome?.[person.tile];
    const boat=world?.villages.find(v=>v.center===person?.tile)?.boat;
    button('deliver').hidden=!boat?.learned || !!boat.yard || boat.timber>=TIMBER_COST;
    const yard=world?.villages.find(v=>v.boat?.yard?.shore===person?.tile)?.boat?.yard;
    button('shipyard').hidden=!yard || !!yard.vessel;
    button('shipyard').disabled=locked || !yard || !world || !shiftReady(yard,world.summary.tick+1);
    if(yard && !yard.vessel && world) {
      let next=world.summary.tick+1;
      while(!shiftReady(yard,next)) next++;
      button('shipyard').textContent=next>world.summary.tick+1?'Next shift '+String(next%24).padStart(2,'0')+':00':
        yard.used===TIMBER_COST?'Launch boat':'Work at shipyard';
    }
    button('deliver').disabled=locked || !person?.wood;
    button('extract').hidden = !zone;
    button('extract').textContent = 'Gather ' + (zone ? ecosystems[zone].material.toLowerCase() : 'material');
    button('extract').disabled = locked || !person || !world?.deposit?.[person.tile];
    for (const b of gifts) if (b.dataset.gift === 'immortal') press(b, !!person && !!world?.god?.immortal.includes(person.id));
    press(button('teleport'), target === 'teleport');
    press(button('walk'), target === 'walk' || walking !== null);
    if (walking !== null) button('walk').disabled = false;
    button('walk').textContent = walking !== null ? 'Stop' : 'Walk to';
    let hint = '';
    if (walking !== null) hint = 'Walking · ' + atlas.route.length + ' hours left · Esc to stop';
    else if (target === 'farm') hint=world?.villages.length?'Tap a green + to plant a field · Esc to stop':'Fields need a settlement first';
    else if (target === 'walk') hint = 'Tap a destination on connected land';
    else if (target) hint = target === 'create' ? 'Tap land to create a person' : target === 'teleport' ? (world?.size===MASSIVE?'Tap the same landmass to teleport ':'Tap land to teleport ') + person?.name
      : 'Tap land to cast ' + target + (godMode ? ' · Tap again to repeat' : '');
    else if (brush) hint = 'Drag to paint · ' + brush + ' · Esc to stop';
    else if (controlled && (tab !== 'control' || !possessing)) hint = world!.people[controlled-1].name + ' is waiting · Return to Control to release';
    status.hidden = !hint || world?.viewing != null;
    status.textContent = hint;
  }
  function openTab(next: Tab, selectDefault = true) {
    host.pause();
    clear();
    tab = next;
    atlas.editing = tab === 'terrain';
    if (tab === 'terrain') {
      brush = 'forest';
      host.fit();
      host.follow(null);
      host.layer('people');
    } else if (tab === 'control') {
      const id = (selectDefault ? host.world()?.god?.controlled : null) ?? host.selected()
        ?? host.world()?.people.find(a => !a.death)?.id ?? 1;
      host.follow(id);
      host.layer('people');
      host.focus();
    } else host.layer('people');
    render();
  }
  function toggle(tool: Target) {
    host.pause();
    const active = target !== tool;
    clear();
    if (active) target = tool;
    atlas.planting=target==='farm';
    if (tool !== 'teleport' && tool !== 'walk') host.layer(target === 'bounty' || target === 'blight' ? 'food' : 'people');
    render();
  }
  mode.onchange = () => {
    const id = host.world()?.god?.controlled;
    openTab('powers');
    if (id && !god()) host.send({ command:'god', action:{type:'person', id, action:'release'} });
    mode.blur();
  };
  for (const b of tabs) b.onclick = () => openTab(b.dataset.tool as Tab);
  for (const b of powers) b.onclick = () => toggle(b.dataset.power as Divine);
  button('undo').onclick = () => { clear(); host.pause(); host.send({ command:'undo' }); };
  button('plant-field').onclick = () => toggle('farm');
  button('village-plant').onclick = () => {
    host.visit(Number((get('village-list') as HTMLSelectElement).value));
    tab='terrain'; atlas.editing=true; toggle('farm');
    document.body.classList.remove('sheet');
  };
  button('create').onclick = () => toggle('create');
  button('restore').onclick = () => send({type:'world',action:'heal'});
  for (const b of laws) b.onclick = () => send({type:'world',action:b.dataset.law as Law});
  for (const b of brushes) b.onclick = () => {
    host.pause(); clear();
    brush = b.dataset.brush as Brush;
    host.layer(brush === 'spring' ? 'water' : brush === 'orchard' ? 'food' : 'people');
    render();
  };
  radius.oninput = () => { get('diameter').textContent = String(radius.valueAsNumber * 2 + 1); };
  button('pan-tool').onclick = () => { clear(); render(); };
  button('control-person').onclick = () => {
    openTab('control', false);
    if (chosen()?.death) personal('revive');
  };
  subject.onchange = () => {
    clear(); host.pause();
    host.follow(Number(subject.value) || null);
    if (chosen()) host.focus();
    subject.blur(); render();
  };
  button('possess').onclick = () => {
    clear();
    const held = chosen()?.id === host.world()?.god?.controlled;
    if (!held) host.focus();
    personal(held ? 'release' : 'possess');
  };
  button('smite').onclick = () => { clear(); if (chosen()) send({type:'smite',id:chosen()!.id}); };
  button('revive').onclick = () => personal('revive');
  button('walk').onclick = () => {
    if (walking !== null) { stopWalk(); render(); }
    else toggle('walk');
  };
  button('teleport').onclick = () => toggle('teleport');
  for (const b of gifts) b.onclick = () => personal(b.dataset.gift as Gift);
  function order(action: Order) {
    const id = host.world()?.god?.controlled;
    if (!id || id !== host.selected() || tab !== 'control' || !god()) return false;
    clear(); send({type:'order',id,action}); return true;
  }
  for (const b of group('order')) b.onclick = () => order(b.dataset.order as Order);

  const sliders = new Map<Trait, HTMLInputElement>();
  for (const key of TRAITS) {
    const label = document.createElement('label'), slider = document.createElement('input'), out = document.createElement('output');
    slider.type = 'range'; slider.min = '0'; slider.max = '100'; slider.name = key;
    slider.oninput = () => { out.value = slider.value; };
    label.append(key, slider, out);
    get('trait-list').append(label);
    sliders.set(key, slider);
  }
  button('edit-person').onclick = () => {
    const a = chosen();
    if (!a) return;
    host.pause(); clear(); render();
    editingId = a.id; name.value = a.name;
    faith.replaceChildren(new Option('No faith',''));
    for (const r of host.world()!.religions) faith.add(new Option(r.name, String(r.id)));
    faith.value = String(a.religion ?? '');
    for (const [key, slider] of sliders) {
      slider.value = String(key === 'ambition' || key === 'loyalty' || key === 'generosity' || key === 'forgiveness' ? a.social[key] : a[key]);
      slider.dispatchEvent(new Event('input'));
    }
    identity.showModal();
  };
  get<HTMLFormElement>('edit-form').onsubmit = e => {
    e.preventDefault();
    if (!name.value.trim()) { name.focus(); return; }
    const traits = {} as Record<Trait,number>;
    for (const [key, slider] of sliders) traits[key] = slider.valueAsNumber;
    identity.close();
    send({type:'edit', id:editingId, traits, name:name.value.trim(), religion:Number(faith.value) || null});
  };

  function paintAt(e: PointerEvent) {
    const size = host.world()!.size, tile = atlas.findTile(e, true);
    if (!brush) return;
    if (tile === null && !stroke) { atlas.preview(preview, new Set(), ''); return; }
    if (tile !== null && stroke) {
      const left = stroke.last % size, top = Math.floor(stroke.last / size);
      const dx = tile % size - left, dy = Math.floor(tile / size) - top;
      const steps = Math.max(Math.abs(dx), Math.abs(dy));
      for (let i = 1; i <= steps; i++) stroke.path.add(Math.round(top + dy * i / steps) * size + Math.round(left + dx * i / steps));
      stroke.last = tile;
    }
    atlas.preview(preview, brushArea(stroke ? [...stroke.path] : [tile!], radius.valueAsNumber, size), tints[brush]);
  }
  atlas.canvas.onpointerup = e => {
    if (!stroke || e.pointerId !== stroke.id || !brush) return;
    paintAt(e);
    const tiles = [...stroke.path];
    stroke = null;
    send({type:'paint', tiles, brush, radius:radius.valueAsNumber});
  };
  const wipe = () => { stroke = null; atlas.preview(preview, new Set(), ''); };
  atlas.canvas.onpointercancel = wipe;
  return {
    get choosingDestination() { return target === 'walk' || target === 'teleport'; },
    get targeting() { return !!(brush || target || walking !== null); },
    get painting() { return !!brush; },
    get stroking() { return !!stroke; },
    abortStroke:wipe,
    controls(disabled: boolean) { locked = disabled; render(); },
    refresh: render,
    cancel() { clear(); render(); },
    failed() { pendingSelection = null; stopWalk(); wipe(); },
    selection() { stopWalk(); if (target === 'teleport' || target === 'walk') target = null; render(); },
    activatePerson() { if (!god() || host.world()?.viewing != null) return false; openTab('control', false); return true; },
    key(key: string) {
      const direction = directions[key.toLowerCase()];
      return !!direction && order(direction);
    },
    start(e: PointerEvent) {
      if (!brush || e.button !== 0 || e.pointerType === 'mouse' && e.shiftKey) return false;
      const tile = atlas.findTile(e, true);
      if (tile === null || locked || stroke) return true;
      stroke = { id:e.pointerId, last:tile, path:new Set([tile]) };
      atlas.canvas.setPointerCapture(e.pointerId);
      paintAt(e);
      return true;
    },
    move(e: PointerEvent) { if (brush && !locked && (!stroke || stroke.id === e.pointerId)) paintAt(e); },
    leave() { if (!stroke && !locked) wipe(); },
    click(e: MouseEvent) {
      if (brush) return true;
      if (!target) return false;
      if (locked) return true;
      const tile = atlas.findTile(e);
      if (tile === null) { host.report('Choose a spot on land.',true); return true; }
      const action = target;
      if (action==='farm') send({type:'farm',tile});
      else if (action === 'walk') {
        const a = chosen();
        if (!a || host.world()?.god?.controlled !== a.id) { clear(); render(); return true; }
        const path = atlas.walk(a.tile, tile);
        if (!path) { host.report(host.world()?.size===MASSIVE?'No land route. Crossing the sea requires a boat.':'No land route. Use Teleport to cross the water.', true); return true; }
        target = null;
        if (!path.length) { render(); return true; }
        walking = a.id;
        atlas.route = path;
        host.redraw(); render();
        nextStep();
      } else if (action === 'create') {
        const id = host.world()!.people.length + 1;
        pendingSelection = id;
        send({type:'create', id, tile, sex:id % 2 ? 'female' : 'male'});
      } else if (action === 'teleport') {
        const person=chosen();
        if(person && !atlas.planet.connected(person.tile,tile)) host.report('A boat is needed to cross the sea. Choose the same landmass.',true);
        else if(person) { target = null; send({type:'teleport', id:person.id, tile}); }
      } else if (god()) send({type:'sign', power:action, tile});
      else { target = null; host.send({command:'divine',power:action,tile}); }
      return true;
    },
    update(world: Snapshot) {
      wipe();
      if (walking !== null) {
        if (world.god?.controlled !== walking || world.people[walking-1]?.tile !== atlas.route[0]) stopWalk();
        else {
          atlas.route.shift();
          if (atlas.route.length) walkTimer = setTimeout(nextStep, 120);
          else { stopWalk(); world.feedback = 'Destination reached'; }
        }
      }
      if (world.fresh || world.viewing !== null) {
        clear();
        atlas.editing = false;
        tab = 'powers';
        if (world.fresh && world.god?.controlled) { mode.value = 'god'; tab = 'control'; }
      }
      if (subject.length > world.people.length + 1) subject.length = world.people.length + 1;
      for (const a of world.people) {
        const text = (a.death ? '† ' : '') + a.name;
        if (!subject.options[a.id]) subject.add(new Option(text,String(a.id)));
        else if (subject.options[a.id].text !== text) subject.options[a.id].text = text;
      }
      const id = pendingSelection ?? (world.fresh ? world.god?.controlled : null);
      pendingSelection = null;
      if (id) host.follow(id);
      if (world.fresh && id) host.focus();
      render();
    },
  };
}
