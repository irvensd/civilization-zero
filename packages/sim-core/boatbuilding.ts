import { ADULT_AGE, HOURS_PER_DAY, ageAt } from './model.ts';
import type { Agent, EventFact, Intent, State } from './model.ts';
import { neighbors, tileDistance } from './spatial.ts';

export const STUDY_DAYS=3, TIMBER_COST=8, SHORE_RANGE=6;
export const DOCK_COST=3, WORK_INTERVAL=3, PASSENGERS=4;
export const YARD_STAGES=['Staking out the dock','Setting pilings','Laying the deck','Laying the keel',
  'Fitting ribs','Planking the hull','Fitting benches','Rigging the sail','Ready to launch'] as const;
export interface Shipyard {
  voyage?:import('./voyages.ts').Voyage;
  shore:number;
  berth:number;
  used:number;
  lastWork:number|null;
  vessel?:{name:string;owner:number;capacity:number;builder:number;launched:number};
}
export interface Boatbuilding {
  yard?:Shipyard;
  studies:number;
  learned:number|null;
  inventor:number|null;
  timber:number;
}
type Emit=(event:EventFact)=>void;

// Recheck dry routes against the current map so a canal immediately cuts access.
// A coast brush alone cannot substitute for adjacent water.
export function neighborhood(terrain:Uint8Array,size:number,center:number) {
  const back=new Map([[center,center]]),queue=[center];
  let shore:number|undefined;
  for(let depth=0,i=0;depth<=SHORE_RANGE;depth++) {
    const end=queue.length;
    for(;i<end;i++) {
      const t=queue[i];
      for(const n of neighbors(t,size)) {
        if(!terrain[n]) {shore??=t;continue;}
        if(depth===SHORE_RANGE || back.has(n)) continue;
        back.set(n,t);
        queue.push(n);
      }
    }
  }
  return {back,shore};
}

// A berth occupies one water cell. Workers always stand on the adjacent land cell.
function reserveYard(state:State,back:Map<number,number>):Shipyard|undefined {
  const taken=new Set<number>();
  for(const v of state.villages??[]) {
    const yard=v.boat?.yard;
    if(yard) {taken.add(yard.shore);taken.add(yard.berth);}
  }
  for(const shore of back.keys()) {
    if(taken.has(shore)) continue;
    for(const berth of neighbors(shore,state.config.size)) {
      if(!state.grid.terrain[berth] && !taken.has(berth)) return {shore,berth,used:0,lastWork:null};
    }
  }
}

// Route from the work site through the village's reachable land only.
function yardJob(state:State,live:Agent[],tick:number,jobs:Map<number,Intent>,studying:Set<number>,
  yard:Shipyard,back:Map<number,number>) {
  if(!back.has(yard.shore) || !shiftReady(yard,tick)) return;
  const next=new Map([[yard.shore,yard.shore]]),rank=new Map([[yard.shore,0]]),queue=[yard.shore];
  for(let i=0;i<queue.length;i++) {
    for(const n of neighbors(queue[i],state.config.size)) {
      if(!back.has(n) || next.has(n)) continue;
      next.set(n,queue[i]);
      rank.set(n,queue.length);
      queue.push(n);
    }
  }
  let worker:Agent|undefined, best=Infinity;
  for(const a of live) {
    if(!next.has(a.tile) || !available(a,state,tick,jobs,studying)) continue;
    const priority=rank.get(a.tile)!;
    if(priority<best) {worker=a;best=priority;}
  }
  if(worker) jobs.set(worker.id,{kind:worker.tile===yard.shore?'build':'move',tile:next.get(worker.tile)!,
    reason:'shipyard',resource:null,score:86});
}

function available(a:Agent,state:State,tick:number,jobs:Map<number,Intent>,studying:Set<number>) {
  return !a.sick && !a.death && a.id!==state.god?.controlled && !studying.has(a.id) && !jobs.has(a.id) &&
    ageAt(a,tick)>=ADULT_AGE && a.hunger<320 && a.thirst<320 && a.fatigue<400;
}

export function shiftReady(yard:Shipyard,tick:number) {
  const hour=tick%HOURS_PER_DAY;
  return !yard.vessel && hour>=6 && hour<18 && (yard.lastWork===null || tick-yard.lastWork>=WORK_INTERVAL);
}

export function vesselName(center:number,port:string) {
  return ['Star','Dawn','Swift','Pearl','Wind','Rose'][center%6]+' of '+port;
}

export function workAtYard(state:State,a:Agent,tick:number,emit:Emit) {
  const v=state.villages?.find(v=>v.boat?.yard?.shore===a.tile);
  const boat=v?.boat, yard=boat?.yard;
  if(!v || !boat?.learned || !yard || !shiftReady(yard,tick) || a.death || a.sick || ageAt(a,tick)<ADULT_AGE ||
    state.shipyardsAfter===undefined || tick<=state.shipyardsAfter || state.grid.terrain[yard.berth] ||
    !neighborhood(state.grid.terrain,state.config.size,v.center).back.has(yard.shore)) return false;
  const fact={tile:yard.berth,agent:a.id,name:v.name,vessel:vesselName(v.center,v.name)};
  if(boat.timber+yard.used!==TIMBER_COST) return false;
  yard.lastWork=tick;
  if(yard.used<TIMBER_COST) {
    boat.timber--;
    yard.used++;
    if(yard.used===1) emit({kind:'yard-started',...fact});
    if(yard.used===DOCK_COST) emit({kind:'dock-built',...fact});
  } else {
    yard.vessel={name:fact.vessel,owner:v.center,capacity:PASSENGERS,builder:a.id,launched:tick};
    emit({kind:'boat-launched',...fact});
  }
  return true;
}

// Find the next connected step to timber without leaving the work area.
export function woodStep(tile:number,size:number,back:Map<number,number>,wood:Uint8Array) {
  const queue=[tile], first=new Map([[tile,tile]]);
  for(let i=0;i<queue.length;i++) {
    const t=queue[i];
    for(const n of neighbors(t,size)) {
      if(!back.has(n) || first.has(n)) continue;
      const step=t===tile?n:first.get(t)!;
      if(wood[n]) return step;
      first.set(n,step);
      queue.push(n);
    }
  }
  return tile;
}

export function boatJobs(state:State,live:Agent[],tick:number,jobs:Map<number,Intent>,emit:Emit,manualShore?:number) {
  const hour=tick%HOURS_PER_DAY;
  if(state.boatbuildingAfter===undefined || tick<=state.boatbuildingAfter || hour<6 || hour>=18) return;
  const size=state.config.size;
  const studying=new Set<number>();
  for(const v of state.villages??[]) {
    if(v.houses.length<2 || v.boat?.yard?.vessel || (!v.boat?.learned && hour!==12)) continue;
    const stocked=v.boat?.timber===TIMBER_COST || !!v.boat?.yard;
    if(stocked && (state.shipyardsAfter===undefined || tick<=state.shipyardsAfter)) continue;
    const {back,shore}=neighborhood(state.grid.terrain,size,v.center);
    if(shore===undefined) continue;
    if(stocked && v.boat) {
      const yard=v.boat.yard??=reserveYard(state,back);
      if(yard && manualShore!==yard.shore) yardJob(state,live,tick,jobs,studying,yard,back);
      continue;
    }
    let worker:Agent|undefined, best=-Infinity;
    for(const a of live) {
      if(tileDistance(a.tile,v.center,size)>SHORE_RANGE || !back.has(a.tile) || !available(a,state,tick,jobs,studying)) continue;
      const score=!v.boat?.learned ? a.genius+a.curiosity :
        (a.wood?100:state.grid.wood[a.tile]?50:0)-tileDistance(a.tile,v.center,size);
      if(score>best) {worker=a;best=score;}
    }
    if(!worker) continue;
    const boat=v.boat??={studies:0,learned:null,inventor:null,timber:0};
    if(boat.learned===null) {
      studying.add(worker.id);
      if(++boat.studies===STUDY_DAYS) {
        boat.learned=tick;
        boat.inventor=worker.id;
        emit({kind:'boatbuilding',tile:v.center,agent:worker.id,name:v.name});
      }
      continue;
    }
    const tile=worker.tile;
    // Carriers follow the dry path home. Empty-handed workers walk to a
    // reachable tree, then use the same harvest action as house builders.
    let target=tile;
    if(worker.wood) target=back.get(tile)!;
    else if(!state.grid.wood[tile]) {
      target=woodStep(tile,size,back,state.grid.wood);
      if(target===tile) continue;
    }
    jobs.set(worker.id,{kind:target!==tile?'move':worker.wood?'build':'collect-wood',
      reason:'boatbuilding',tile:target,resource:null,score:86});
  }
}

export function deliverTimber(state:State,a:Agent,tick:number,emit:Emit) {
  const v=state.villages?.find(v=>v.center===a.tile);
  if(!v?.boat?.learned || v.boat.yard || !a.wood || ageAt(a,tick)<ADULT_AGE || v.boat.timber>=TIMBER_COST ||
    neighborhood(state.grid.terrain,state.config.size,v.center).shore===undefined) return false;
  a.wood--;
  if(++v.boat.timber===TIMBER_COST) emit({kind:'timber-ready',tile:v.center,agent:a.id,name:v.name});
  return true;
}
