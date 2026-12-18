import { ADULT_AGE, HOURS_PER_DAY, ageAt } from './model.ts';
import type { Agent, EventFact, Intent, State } from './model.ts';
import { neighbors, tileDistance } from './spatial.ts';

export const STUDY_DAYS=3, TIMBER_COST=8, SHORE_RANGE=6;
export interface Boatbuilding {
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

export function boatJobs(state:State,live:Agent[],tick:number,jobs:Map<number,Intent>,emit:Emit) {
  const hour=tick%HOURS_PER_DAY;
  if(state.boatbuildingAfter===undefined || tick<=state.boatbuildingAfter || hour<6 || hour>=18) return;
  const size=state.config.size;
  const studying=new Set<number>();
  for(const v of state.villages??[]) {
    if(v.houses.length<2 || v.boat?.timber===TIMBER_COST || (!v.boat?.learned && hour!==12)) continue;
    const {back,shore}=neighborhood(state.grid.terrain,size,v.center);
    if(shore===undefined) continue;
    let worker:Agent|undefined, best=-Infinity;
    for(const a of live) {
      if(tileDistance(a.tile,v.center,size)>SHORE_RANGE || !back.has(a.tile) || a.sick || a.death ||
        a.id===state.god?.controlled || studying.has(a.id) || jobs.has(a.id) || ageAt(a,tick)<ADULT_AGE ||
        a.hunger>=320 || a.thirst>=320 || a.fatigue>=400) continue;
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
      const queue=[tile],first=new Map([[tile,tile]]);
      for(let i=0;i<queue.length && target===tile;i++) {
        const t=queue[i];
        for(const n of neighbors(t,size)) {
          if(!back.has(n) || first.has(n)) continue;
          const step=t===tile?n:first.get(t)!;
          if(state.grid.wood[n]) {target=step;break;}
          first.set(n,step);
          queue.push(n);
        }
      }
      if(target===tile) continue;
    }
    jobs.set(worker.id,{kind:target!==tile?'move':worker.wood?'build':'collect-wood',
      reason:'boatbuilding',tile:target,resource:null,score:86});
  }
}

export function deliverTimber(state:State,a:Agent,tick:number,emit:Emit) {
  const v=state.villages?.find(v=>v.center===a.tile);
  if(!v?.boat?.learned || !a.wood || ageAt(a,tick)<ADULT_AGE || v.boat.timber>=TIMBER_COST ||
    neighborhood(state.grid.terrain,state.config.size,v.center).shore===undefined) return false;
  a.wood--;
  if(++v.boat.timber===TIMBER_COST) emit({kind:'timber-ready',tile:v.center,agent:a.id,name:v.name});
  return true;
}
