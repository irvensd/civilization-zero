import type { Boatbuilding } from './boatbuilding.ts';
import { setTile } from './changes.ts';
import { PROJECT_COST, ZONE, dormant } from './ecosystems.ts';
import { hasProject } from './projects.ts';
import { ADULT_AGE, HOURS_PER_DAY, LAND, LOAD_LIMIT, PATH_LIMIT, SETTLEMENT_NAMES, ageAt, seasonAt, settlementName } from './model.ts';
import type { Agent, EventFact, State, Intent, Shelter } from './model.ts';
import { neighbors, tileDistance } from './spatial.ts';

export interface Farm { tile: number; planted: number; growth: number; harvests: number }
export interface Village {
  materials?: number;
  boat?:Boatbuilding;
  center: number; name: string; founded: number; houses: number[]; farms: Farm[];
  roads: [number,number][]; harvested: number; lastHarvest: number | null;
}
export const stage = (houses: number) => houses >= 10 ? 'Town' : houses >= 5 ? 'Village' : houses >= 2 ? 'Hamlet' : 'Homestead';
export const CROP_STAGES = ['Sown', 'Sprouting', 'Growing', 'Ripe'];
export const activeAfter = (state:State) => Math.max(24, state.config.villagesAfter ?? 0);

// Search outward on dry land, using a fixed order to break ties across browsers and replays.
function route(state: State, start: number, network: Set<number>, maxSteps: number) {
  const queue = [start], back = new Map([[start,start]]);
  let end = 1;
  for (let step = 0, i = 0; step <= maxSteps; step++, end = queue.length) {
    for (; i < end; i++) {
      const tile = queue[i];
      if (network.has(tile)) {
        const path = [tile];
        while (path.at(-1) !== start) path.push(back.get(path.at(-1)!)!);
        return path;
      }
      for (const next of neighbors(tile,state.config.size)) {
        if (!state.grid.terrain[next] || back.has(next)) continue;
        back.set(next,tile);
        queue.push(next);
      }
    }
  }
  return null;
}

function link(state:State, v:Village, tile:number) {
  const network = new Set([v.center,...v.roads.flat()]);
  const path = route(state,tile,network,18);
  if (!path) return;
  for (let i=1; i<path.length; i++) {
    const a=path[i-1], b=path[i];
    v.roads.push([a,b]);
    setTile(state.grid,'paths',a,PATH_LIMIT);
    setTile(state.grid,'paths',b,PATH_LIMIT);
  }
}

export function repairLand(state:State) {
  for (const v of state.villages ?? []) {
    const fields = v.farms.filter(f=>arable(state.grid.terrain[f.tile]));
    if (fields.length===v.farms.length && !v.roads.some(([a,b])=>!state.grid.terrain[a] || !state.grid.terrain[b])) continue;
    v.farms = fields;
    v.roads = [];
    for (const tile of [...v.houses.slice(1),...fields.map(f=>f.tile)]) link(state,v,tile);
  }
}

function arable(terrain:number) { return terrain===LAND.plains || terrain===LAND.coast; }
/** The planting overlay walks out from every house using the same land and distance limits as plantField. */
export function fieldOptions(terrain:Uint8Array,size:number,villages:Village[],shelters:Shelter[]) {
  const taken=new Set(shelters.map(s=>s.tile));
  const options=new Set<number>();
  for(const v of villages) for(const f of v.farms) taken.add(f.tile);
  for(const v of villages) {
    const seen=new Set(v.houses), queue=[...seen];
    for(let depth=1,i=0;depth<=6;depth++) {
      const end=queue.length;
      for(;i<end;i++) for(const tile of neighbors(queue[i],size)) {
        if(!terrain[tile] || seen.has(tile)) continue;
        seen.add(tile);queue.push(tile);
        if(!taken.has(tile) && arable(terrain[tile]) && tileDistance(tile,v.center,size)<=14) options.add(tile);
      }
    }
  }
  return options;
}

function available(state:State,tile:number) {
  return arable(state.grid.terrain[tile]) && !state.shelters.some(s=>s.tile===tile)
    && !state.villages?.some(v=>v.farms.some(f=>f.tile===tile));
}

function plant(state:State, v:Village, tile:number, tick:number) {
  v.farms.push({tile,planted:tick,growth:0,harvests:0});
  link(state,v,tile);
}

export function plantField(state:State,tile:number) {
  if (!available(state,tile)) throw new Error('Choose unused plains or coast for a field.');
  const v = closest(state,tile,6);
  if (!v) throw new Error('Choose land within six steps of a settled house.');
  plant(state,v,tile,state.tick);
  return {tile,message:v.name+' · Field planted'};
}

function closest(state:State,tile:number,radius:number) {
  const size = state.config.size;
  const candidates = (state.villages??[]).filter(v=>tileDistance(tile,v.center,size)<=14 &&
    v.houses.some(h=>tileDistance(tile,h,size)<=radius));
  candidates.sort((a,b)=>tileDistance(tile,a.center,size)-tileDistance(tile,b.center,size));
  return candidates.find(v=>route(state,tile,new Set(v.houses),radius));
}

function nameSite(state:State,tile:number,tick:number) {
  const preferred = state.governments.find(g=>g.tile===tile)?.name ?? settlementName(state.config.seed,tile,tick);
  const used = new Set(state.villages?.map(v=>v.name));
  if (!used.has(preferred)) return preferred;
  return SETTLEMENT_NAMES.find(name=>!used.has(name)) ?? preferred+' '+(used.size+1);
}

type Emit = (event:EventFact)=>void;
function settle(state:State,tick:number,emit:Emit) {
  const known = new Set(state.villages?.flatMap(v=>v.houses));
  for (const site of state.shelters) {
    const tile = site.tile;
    if (site.completed===null || known.has(tile)) continue;
    let v = closest(state,tile,10);
    const before = v && stage(v.houses.length);
    if (!v) {
      v={center:tile,name:nameSite(state,tile,tick),founded:tick,houses:[],farms:[],roads:[],harvested:0,lastHarvest:null};
      (state.villages ??= []).push(v);
    } else link(state,v,tile);
    v.houses.push(tile);
    if (stage(v.houses.length)!==before) emit({kind:'village-growth',tile:v.center,name:v.name,houses:v.houses.length});
  }
}

function sowNear(state:State, v:Village, tick:number) {
  const seen = new Set(v.houses), queue = [...seen];
  // Prefer nearby fields with a water source, then progressively drier ground.
  let candidate:number|undefined;
  for(let depth=1, start=0; depth<=3; depth++) {
    const end=queue.length;
    for (;start<end;start++) for (const cell of neighbors(queue[start],state.config.size)) {
      if (seen.has(cell) || !state.grid.terrain[cell]) continue;
      queue.push(cell); seen.add(cell);
      if (!available(state,cell)) continue;
      candidate ??= cell;
      if (state.grid.waterCap[cell]) { plant(state,v,cell,tick); return; }
    }
    if(candidate!==undefined) { plant(state,v,candidate,tick); return; }
  }
}

export function growVillages(state:State,live:Agent[],tick:number,emit:Emit, recharge:Set<number>) {
  if (tick<=activeAfter(state) || tick%6 || !state.shelters.length) return;
  settle(state,tick,emit);
  const {grid,config,ledger}=state;
  if (!config.replenishment) return;
  const season=seasonAt(tick);
  const workers = live.filter(a=>!a.death && !a.sick && a.id!==state.god?.controlled && ageAt(a,tick)>=ADULT_AGE);
  const assigned = new Set<number>();
  for(const v of state.villages??[]) {
    if (dormant(grid,v.center,season)) continue;
    const equipped = v.materials===PROJECT_COST;
    let total=0;
    for(const farm of v.farms) {
      const t=farm.tile;
      if (farm.growth<3) {
        if (grid.water[t] || tick%12===0 || (equipped && hasProject(state,t,ZONE.woodland))) farm.growth++;
        continue;
      }
      // Each nearby adult can gather at most one ripe plot in a six-hour shift.
      const worker=workers.find(a=>!assigned.has(a.id) && tileDistance(a.tile,t,config.size)<=4 &&
        route(state,a.tile,new Set([t]),4));
      if (!worker) continue;
      const yieldSize=(grid.water[t] ? 6 : 4) + (equipped && hasProject(state,t,ZONE.taiga) ? 2 : 0);
      const pack=Math.min(LOAD_LIMIT-worker.food,yieldSize);
      const stored=Math.min(14-grid.food[t],yieldSize-pack);
      if (!pack && !stored) continue;
      worker.food+=pack;
      setTile(grid,'food',t,grid.food[t]+stored);
      setTile(grid,'foodCap',t,Math.max(grid.foodCap[t],grid.food[t]));
      if (grid.food[t]===grid.foodCap[t]) recharge.delete(t);
      ledger.regrown.food+=pack+stored;
      setTile(grid,'soil',t,0);
      total+=pack+stored;
      assigned.add(worker.id);
      farm.growth=0;
      farm.harvests++;
    }
    if (total) {
      const first=v.lastHarvest===null;
      v.harvested+=total;
      v.lastHarvest=tick;
      if (first || tick%HOURS_PER_DAY===0) emit({kind:'harvest',tile:v.center,name:v.name,food:total});
    }
    if (v.farms.length<Math.ceil(v.houses.length/3) && workers.some(a=>tileDistance(a.tile,v.center,config.size)<=8)) {
      sowNear(state,v,tick);
    }
  }
}

// Builders remember their own hamlet. Ripe crops draw them back unless a more urgent need wins.
export function villageWork(state:State, sites:ReadonlyMap<number,Shelter>, tick:number) {
  const jobs = new Map<number,Intent>();
  if (!state.config.replenishment) return jobs;
  for (const v of state.villages??[]) {
    if (dormant(state.grid,v.center,seasonAt(tick))) continue;
    const farmers = v.houses.map(h=>state.agents[sites.get(h)!.builders[0]-1]);
    for (let i=0;i<farmers.length;i++) {
      const farm = v.farms[i];
      const t = farm?.tile ?? v.houses[i];
      const worker = farmers[i];
      if (!worker || worker.death || worker.sick || worker.home!==null || jobs.has(worker.id)
        || !worker.food || !worker.water || Math.max(worker.hunger,worker.thirst)>275 || worker.fatigue>410) continue;
      const distance = tileDistance(worker.tile,t,state.config.size);
      if (distance<2 || distance>18 || ((!farm || farm.growth<2) && distance<=4)) continue;
      jobs.set(worker.id,{ kind:'move',reason:'village',tile:t,resource:null,score:51 });
    }
  }
  return jobs;
}
