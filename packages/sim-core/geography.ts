import { MASSIVE } from './model.ts';

// Coordinates in the Massive atlas. Each shape is a union of sloping ridges, with
// the edges cut by the seeded height field in worldgen.
type Ridge = [x:number,y:number,rx:number,ry:number,lean:number];
interface Region {name:string; ridges:Ridge[]}
export const continents:Region[]=[
  {name:'Avelor',ridges:[[412,408,284,265,-.28],[276,357,174,160,-.4],[542,545,192,223,.5],[572,227,186,114,-.7]]},
  {name:'Thalara',ridges:[[1500,427,361,243,.25],[1266,334,223,179,-.47],[1708,341,186,194,.14],[1629,642,146,212,-.28]]},
  {name:'Koru',ridges:[[363,1272,228,268,.23],[465,1504,159,336,.25],[236,1180,124,141,-.36]]},
  {name:'Serevan',ridges:[[1459,1518,327,224,-.6],[1704,1398,196,254,.3],[1335,1688,211,177,.2],[1648,1692,124,121,-.27]]},
  {name:'Meridia',ridges:[[1011,972,183,239,.2],[1124,920,170,103,-.2],[966,1138,124,148,.35]]},
];
export const islands:Region[]=[
  {name:'Driftwood',ridges:[[201,814,85,52,-.7]]},
  {name:'The Finch',ridges:[[342,892,53,34,-.4]]},
  {name:'Alva',ridges:[[453,850,38,47,.2]]},
  {name:'Nacre',ridges:[[930,292,49,107,.23]]},
  {name:'Luma',ridges:[[996,511,52,42,.2]]},
  {name:'Saffron',ridges:[[882,1590,86,130,-.35]]},
  {name:'Aster',ridges:[[778,1806,42,54,.5]]},
  {name:'Orris',ridges:[[686,1910,32,26,-.5]]},
  {name:'Tern',ridges:[[1826,816,73,60,.3]]},
  {name:'Vela',ridges:[[1730,958,47,52,-.34]]},
  {name:'Silva',ridges:[[1593,1016,36,44,.2]]},
  {name:'Far Haven',ridges:[[1852,1809,60,75,.1]]},
];
export const oceans=[
  {name:'Northwind Ocean',x:938,y:92},
  {name:'Azure Ocean',x:556,y:954},
  {name:'Dawn Ocean',x:1440,y:1097},
  {name:'Southern Ocean',x:990,y:1917}
];
export const regions=[...continents,...islands];
export const anchor=(region:Region)=>region.ridges[0][1]*MASSIVE+region.ridges[0][0];

export function oceanAt(tile:number) {
  const x=tile%MASSIVE,y=Math.floor(tile/MASSIVE);
  const d=(o:typeof oceans[number])=>(o.x-x)**2+(o.y-y)**2;
  return oceans.reduce((a,b)=>d(b)<d(a)?b:a);
}

// Label actual four-way connected terrain. Never equate a painted channel,
// diagonal contact, or a shared geographic name with a passable land route.
export function landIndex(terrain:Uint8Array,size:number) {
  const ids=new Uint32Array(terrain.length);
  const queue=new Uint32Array(terrain.length);
  const areas=[0];
  for(let i=0;i<terrain.length;i++) {
    if(!terrain[i] || ids[i]) continue;
    const id=areas.length;
    let tail=1;
    queue[0]=i;
    ids[i]=id;
    for(let head=0;head<tail;head++) {
      const t=queue[head];
      if(t>=size) visit(t-size);
      if(t%size) visit(t-1);
      if(t%size!==size-1) visit(t+1);
      if(t+size<terrain.length) visit(t+size);
    }
    function visit(t:number) {
      if(!ids[t] && terrain[t]) { ids[t]=id;queue[tail++]=t; }
    }
    areas.push(tail);
  }
  return {ids,areas};
}

// Planet geography is derived from terrain, so edits, undo and old snapshots
// all use the same coastline as the movement rules.
export interface Landmass {name:string;tile:number;continent:boolean;area:number;id:number}
export function geography(terrain:Uint8Array) {
  const {ids,areas}=landIndex(terrain,MASSIVE);
  const byId=new Map<number,Landmass>();
  for(const r of regions) {
    let tile=anchor(r);
    if(!ids[tile]) {
      // Retain the name when a brush removes a landmark's central tile.
      const [x,y,rx,ry]=r.ridges[0];
      for(let d=1;d<=Math.min(rx,ry) && !ids[tile];d++) {
        for(const delta of [d,-d,d*MASSIVE,-d*MASSIVE]) {
          const t=y*MASSIVE+x+delta;
          if(ids[t]) {tile=t;break;}
        }
      }
    }
    const id=ids[tile];
    if(id && !byId.has(id)) byId.set(id,{id,name:r.name,tile,continent:continents.includes(r),area:areas[id]});
  }
  // New islands and fragments get a stable name from the first tile.
  if(byId.size<areas.length-1) for(let tile=0;tile<ids.length;tile++) {
    const id=ids[tile];
    if(id && !byId.has(id)) byId.set(id,{id,name:'Isle '+tile,tile,continent:false,area:areas[id]});
  }
  return {ids,byId};
}
export type Geography=ReturnType<typeof geography>;
