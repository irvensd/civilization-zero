import { setTile } from './changes.ts';
import { ADULT_AGE, HOURS_PER_DAY, ageAt } from './model.ts';
import type { Agent, EventFact, Intent, State } from './model.ts';
import type { Village } from './villages.ts';
import { PROJECT_COST, PROJECT_RADIUS } from './ecosystems.ts';
import { neighbors, tileDistance } from './spatial.ts';

// A village can only work a deposit or help a resident along a short dry route.
// Resolve from the live grid so severing a bridge takes effect on the next order.
function findLocal(state:State, start:number, matches:(t:number)=>boolean) {
  const { terrain } = state.grid;
  const queue = [start], seen = new Set(queue);
  for (let depth=0, i=0; depth<=PROJECT_RADIUS; depth++) {
    const end=queue.length;
    for (; i<end; i++) {
      const t=queue[i];
      if (matches(t)) return t;
      if (depth===PROJECT_RADIUS) continue;
      for (const n of neighbors(t,state.config.size)) {
        if (terrain[n] && !seen.has(n)) { seen.add(n); queue.push(n); }
      }
    }
  }
  return null;
}

function localVillage(state:State, tile:number, complete:boolean) {
  const zone = state.grid.biome?.[tile];
  if (!zone) return;
  return state.villages?.find(v =>
    state.grid.biome![v.center] === zone && ((v.materials ?? 0) === PROJECT_COST) === complete &&
    tileDistance(v.center,tile,state.config.size) <= PROJECT_RADIUS &&
    findLocal(state,tile,t => t === v.center) !== null);
}

export function hasProject(state:State, tile:number, zone:number) {
  return state.grid.biome?.[tile] === zone && !!localVillage(state,tile,true);
}

export function collectMaterial(state:State, worker:Agent, tick:number, emit:(event:EventFact)=>void) {
  const tile = worker.tile, { biome, deposit } = state.grid;
  if (!biome || !deposit?.[tile] || ageAt(worker,tick)<ADULT_AGE) return false;
  const village = localVillage(state,tile,false);
  if (!village) return false;
  setTile(state.grid,'deposit',tile,deposit[tile]-1);
  village.materials = (village.materials ?? 0) + 1;
  if (village.materials === PROJECT_COST) {
    emit({ kind:'project', tile:village.center, name:village.name, zone:biome[tile], agent:worker.id });
  }
  return true;
}

function worksite(state:State, village:Village) {
  const { biome, deposit } = state.grid;
  if (!deposit || !biome || village.materials === PROJECT_COST) return null;
  const zone = biome[village.center];
  return findLocal(state,village.center,t => biome[t] === zone && !!deposit[t]);
}

// Offer one job per unfinished settlement in daylight. A worker must actually
// reach the site, then spend a separate turn gathering one unit.
export function projectJobs(state:State, live:Agent[], tick:number, jobs:Map<number,Intent>) {
  const hour=tick % HOURS_PER_DAY;
  if (!state.grid.deposit || hour < 6 || hour >= 18) return;
  for (const village of state.villages ?? []) {
    const tile = worksite(state,village);
    if (tile === null) continue;
    let selected:Agent|undefined, best=PROJECT_RADIUS+1;
    for (const a of live) {
      if (a.death || a.sick || a.id===state.god?.controlled || jobs.has(a.id) || ageAt(a,tick)<ADULT_AGE ||
          !a.food || !a.water || a.hunger>280 || a.thirst>280 || a.fatigue>360) continue;
      const distance = tileDistance(a.tile,tile,state.config.size);
      if (distance >= best || findLocal(state,a.tile,t=>t===tile) === null) continue;
      best=distance;
      selected=a;
    }
    if (selected) jobs.set(selected.id,{ kind:best ? 'move' : 'extract', reason:'village', tile, resource:null, score:68 });
  }
}
