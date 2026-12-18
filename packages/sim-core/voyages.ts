import { woodStep, neighborhood } from './boatbuilding.ts';
import { ADULT_AGE, ageAt, MASSIVE } from './model.ts';
import type { Agent, EventFact, Intent, State } from './model.ts';
import { geography, landIndex } from './geography.ts';
import { neighbors } from './spatial.ts';
import type { Shipyard } from './boatbuilding.ts';

export const SAIL_SPEED=5, PREPARATION=12;
export interface Voyage {
  phase:'boarding'|'sailing'|'landing'|'arrived';
  origin:number; start:number; destination:number; region:string;
  course:string; step:number; tile:number;
  crew:number[]; landed:number[]; since:number;
}
export function sailStep(tile:number,dir:string,size:number) {
  return tile+(dir==='N'?-size:dir==='S'?size:dir==='W'?-1:1);
}

// Reuse the land labels between departures. Terrain edits and undo invalidate them.
const charts=new WeakMap<Uint8Array,ReturnType<typeof geography>>();
export function invalidateCharts(terrain:Uint8Array) {charts.delete(terrain);}
function chart(terrain:Uint8Array,size:number) {
  let map=charts.get(terrain);
  if(!map) {
    if(size===MASSIVE) map=geography(terrain);
    else {
      const {ids,areas}=landIndex(terrain,size);
      map={ids,byId:new Map(areas.slice(1).map((area,i)=>[i+1,{id:i+1,name:'Island '+(i+1),tile:ids.indexOf(i+1),area,continent:false}]))};
    }
    charts.set(terrain,map);
  }
  return map;
}

// Breadth-first through cardinal water edges only. Store one byte per visited
// cell, then retain just the directions, so live frames need no ocean grid.
export function plotCourse(terrain:Uint8Array,size:number,origin:number,start:number,target?:number,preferIsland=false) {
  const {ids,byId}=chart(terrain,size);
  if(!ids[origin] || ids[start] || !neighbors(origin,size).includes(start)) return;
  const home=ids[origin], wanted=target===undefined?0:ids[target];
  if(target!==undefined && (!wanted || wanted===home)) return;
  const back=new Uint8Array(terrain.length), queue=new Uint32Array(terrain.length);
  const offsets=[-size,-1,1,size];
  queue[0]=start;back[start]=5;
  let end=1, land=-1, water=-1;
  search: for(let i=0;i<end;i++) {
    const t=queue[i];
    for(let k=0;k<4;k++) {
      const n=t+offsets[k];
      if(n<0 || n>=terrain.length || (k===1 && t%size===0) || (k===2 && n%size===0) || back[n]) continue;
      const id=ids[n];
      if(id) {
        if(id===home || (wanted && id!==wanted)) continue;
        if(land===-1) {land=n;water=t;}
        if(wanted || byId.get(id)!.continent!==preferIsland) {land=n;water=t;break search;}
      } else {
        queue[end++]=n;
        back[n]=k+1;
      }
    }
  }
  if(land<0) return;
  const reverse=[];
  while(water!==start) {
    const d=back[water]-1;
    reverse.push('NWES'[d]);
    water-=offsets[d];
  }
  return {destination:land,region:byId.get(ids[land])!.name,course:reverse.reverse().join('')};
}

function prepare(state:State,yard:Shipyard,tick:number,target?:number):Voyage|undefined {
  const previous=yard.voyage;
  if(previous && previous.phase!=='arrived') return;
  const origin=previous?.destination??yard.shore, start=previous?.tile??yard.berth;
  const path=plotCourse(state.grid.terrain,state.config.size,origin,start,target,yard.shore%3===0);
  if(!path) return;
  return yard.voyage={...path,origin,start,step:0,tile:start,phase:'boarding',since:tick,crew:[],landed:[]};
}

export function commission(state:State,center:number,target:number) {
  const yard=state.villages?.find(v=>v.center===center)?.boat?.yard;
  if(!yard?.vessel || state.sailingAfter===undefined) throw new Error('Launch a boat first.');
  const trip=prepare(state,yard,state.tick,target);
  if(!trip) throw new Error('Choose a different landmass reachable by water from a moored boat.');
  return {tile:center,message:yard.vessel.name+' is gathering a crew for '+trip.region+'.'};
}

function recruit(live:Agent[],state:State,tick:number,shore:number,busy:Set<number>,manual?:number) {
  const {terrain}=state.grid, size=state.config.size;
  const path=new Map([[shore,shore]]), queue=[shore];
  const candidates=new Map<number,Agent>();
  for(const a of live) {
    if(a.death || a.sick || busy.has(a.id) || !terrain[a.tile] || ageAt(a,tick)<ADULT_AGE) continue;
    if(a.id===manual && a.tile===shore) return {a,next:shore};
    if(a.id===state.god?.controlled || a.health<700 || Math.max(a.hunger,a.thirst)>310 || a.fatigue>400) continue;
    if(!candidates.has(a.tile) || candidates.get(a.tile)!.curiosity<a.curiosity) candidates.set(a.tile,a);
  }
  for(let depth=0,i=0;depth<=6;depth++) {
    const end=queue.length;
    for(;i<end;i++) {
      const t=queue[i], a=candidates.get(t);
      if(a) return {a,next:path.get(t)!};
      for(const n of neighbors(t,size)) if(terrain[n] && !path.has(n)) {path.set(n,t);queue.push(n);}
    }
  }
}

// Travellers spend their turn here, never also in the land AI. Each boarding
// and landing crosses exactly one shore edge and takes a separate hour.
export function voyages(state:State,live:Agent[],tick:number,emit:(fact:EventFact)=>void,manual?:number) {
  if(state.sailingAfter===undefined || tick<=state.sailingAfter) return live;
  const busy=new Set<number>();
  const act=(a:Agent,tile:number,reason:'embark'|'sailing'|'landfall')=>{
    busy.add(a.id);
    a.tile=tile;a.goal=null;a.plan=null;
    a.decision={kind:'move',reason,score:90,tile,resource:null,outcome:'applied',tick};
  };
  for(const v of state.villages??[]) {
    const yard=v.boat?.yard, ship=yard?.vessel;
    if(!yard || !ship) continue;
    let trip=yard.voyage;
    const age=tick-Math.max(state.sailingAfter,ship.launched);
    if(!trip && age>=PREPARATION && (age-PREPARATION)%48===0) trip=prepare(state,yard,tick);
    if(!trip || trip.phase==='arrived') continue;
    const info={name:v.name,vessel:ship.name,region:trip.region};
    if(trip.phase==='boarding') {
      const candidate=trip.crew.length<ship.capacity ? recruit(live,state,tick,trip.origin,busy,manual) : undefined;
      const leave=trip.crew.length && (!candidate || (tick-trip.since>=12 && candidate.a.id!==manual));
      if(leave) {
        trip.phase='sailing';
        emit({kind:'departed',...info,agent:trip.crew[0],tile:trip.tile});
      } else if(candidate) {
        const {a,next}=candidate;
        if(a.tile===trip.origin) {
          if(!trip.crew.length) trip.since=tick;
          trip.crew.push(a.id);
          emit({kind:'boarded',...info,agent:a.id,tile:trip.tile});
        } else act(a,next,'embark');
      }
    } else if(trip.phase==='sailing') {
      const limit=Math.min(trip.course.length,trip.step+SAIL_SPEED);
      while(trip.step<limit) trip.tile=sailStep(trip.tile,trip.course[trip.step++],state.config.size);
      if(trip.step===trip.course.length) trip.phase='landing';
    } else {
      const id=trip.crew.shift()!, a=state.agents[id-1];
      trip.landed.push(id);
      act(a,trip.destination,'landfall');
      a.home=null;a.memory=[];
      emit({kind:'landfall',...info,agent:id,tile:a.tile});
      if(!trip.crew.length) {trip.phase='arrived';trip.since=tick;}
    }
    for(const id of trip.crew) {
      const a=state.agents[id-1];
      act(a,trip.tile,'sailing');
      // On watch and off watch alternate. Use carried rations, never ocean tile stocks.
      if(!state.god?.needs && tick%48===0) for(const key of ['food','water'] as const) {
        if(a[key]) {a[key]--;state.ledger.consumed[key]++;}
      }
    }
  }
  return busy.size?live.filter(a=>!busy.has(a.id)):live;
}


// The first three days ashore give expedition members a common building site.
// Ordinary collection and shelter actions still enforce inventory and co-builders.
export function landingJobs(state:State,live:Agent[],tick:number,jobs:Map<number,Intent>) {
  const {terrain,wood}=state.grid, size=state.config.size;
  for(const v of state.villages??[]) {
    const trip=v.boat?.yard?.voyage;
    if(!trip || trip.phase!=='arrived' || tick-trip.since>72 || trip.landed.length<2) continue;
    const shore=trip.destination;
    if(state.shelters.some(s=>s.tile===shore && s.completed!==null) ||
      state.villages?.some(x=>x.farms.some(f=>f.tile===shore))) continue;
    const {back}=neighborhood(terrain,size,shore);
    for(const id of trip.landed) {
      const a=state.agents[id-1];
      if(!live.includes(a) || a.death || a.sick || a.id===state.god?.controlled || !back.has(a.tile) ||
        Math.max(a.hunger,a.thirst)>320 || a.fatigue>400 || jobs.has(id)) continue;
      const target=a.wood?back.get(a.tile)!:wood[a.tile]?a.tile:woodStep(a.tile,size,back,wood);
      if(target===a.tile && !a.wood && !wood[a.tile]) continue;
      jobs.set(id,{kind:target!==a.tile?'move':a.wood?'build':'collect-wood',tile:target,
        reason:'outpost',resource:null,score:86});
    }
  }
}
