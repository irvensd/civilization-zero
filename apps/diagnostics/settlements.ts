import { DOCK_COST, TIMBER_COST } from '../../packages/sim-core/boatbuilding.ts';
import type { Shipyard } from '../../packages/sim-core/boatbuilding.ts';
import { ecosystems } from '../../packages/sim-core/ecosystems.ts';
import type { Environment } from './landscape.ts';
import type { Snapshot } from './protocol.ts';
import type { Village } from '../../packages/sim-core/villages.ts';

type Point = readonly [number,number];
type Context = CanvasRenderingContext2D;

export function villageAt(world:Snapshot,tile:number) {
  const villages=world.villages??[];
  return villages.find(v=>v.boat?.yard?.voyage?.tile===tile)
    ?? villages.find(v=>v.boat?.yard?.berth===tile)
    ?? villages.find(v=>v.houses.includes(tile) || v.farms.some(f=>f.tile===tile))
    ?? villages.find(v=>v.roads.some(edge=>edge.includes(tile)));
}

export function builtLand(world:Snapshot) {
  const tiles=new Set(world.shelters.map(s=>s.tile));
  for (const v of world.villages??[]) {
    if(v.boat?.yard) tiles.add(v.boat.yard.berth);
    if(v.boat?.yard?.voyage) tiles.add(v.boat.yard.voyage.tile);
    for (const field of v.farms) tiles.add(field.tile);
    for (const [a,b] of v.roads) { tiles.add(a); tiles.add(b); }
  }
  return tiles;
}

function brushes(c:Context) {
  function rect(color:string,x:number,y:number,w:number,h:number) {
    c.fillStyle=color; c.fillRect(x,y,w,h);
  }
  function dot(color:string,x:number,y:number,r:number,h=r) {
    c.fillStyle=color; c.beginPath(); c.ellipse(x,y,r,h,0,0,2*Math.PI); c.fill();
  }
  function path(color:string,weight:number,...points:number[]) {
    c.beginPath();c.moveTo(points[0],points[1]);
    for(let i=2;i<points.length;i+=2) c.lineTo(points[i],points[i+1]);
    if(weight) {c.lineWidth=weight;c.strokeStyle=color;c.stroke();}
    else {c.fillStyle=color;c.fill();}
  }
  return {rect,dot,path};
}

function field(c:Context,growth:number) {
  const {rect,dot,path}=brushes(c);
  rect('#513c29aa',-34,-28,70,62);
  rect('#c59355',-35,-31,69,62);
  for(let y=-21;y<30;y+=12) {
    path('#79412b',8,-29,y,28,y);
    path('#a5643c',4,-28,y-2,28,y-2);
    for(let x=-26;x<30;x+=9) {
      dot('#4d3323',x,y,3,2);
      if (!growth) {dot('#f3c076',x,y-1,1.4); continue;}
      const h=growth*4+(x+y)%3;
      path(growth===3?'#e5952d':'#4e7d29',2,x,y,x,y-h);
      path(growth===3?'#ffe079':'#b4dc50',2,x-3,y-h*.65,x,y-2,x+4,y-h*.8);
      dot(['','#bde971','#76b53d','#ffcd4d'][growth],x,y-h,2.5,growth+1);
      dot('#ffffa0',x-1,y-h-2,1);
    }
  }
  for (const x of [-32,32]) {
    for(let y=-25;y<=29;y+=18) {
      rect('#643a25',x-2,y-8,5,12);rect('#e0af68',x-2,y-8,3,10);rect('#ffe5a6',x-2,y-9,5,3);
    }
    rect('#8c4e29',x-2,-30,3,57);
  }
  for(const x of [-32,8]) {
    rect('#834223',x,25,25,6);rect('#efc37a',x,24,25,3);
    for(const dx of [0,21]) {rect('#7a4027',x+dx,21,4,12);rect('#ffe0a7',x+dx,20,4,4);}
  }
}

const roofs=[
  ['#732d24','#bc4525','#f57335','#ffaf5a'],
  ['#193840','#226061','#358d90','#70c3ae'],
  ['#79411d','#c1782b','#eca73d','#ffda72'],
  ['#422b43','#714052','#af5361','#ff9282']
];

function cottage(c:Context,wood:number,roof:string[],hall:number,night:boolean) {
  const {rect,dot,path}=brushes(c);
  const beam='#58311e';
  dot('#182c2988',3,22,35,11);
  rect('#493531',-29,16,57,11);
  for(let x=-27;x<26;x+=9) rect('#b9a486',x,17,8,7);
  if(wood<4) {
    rect('#986437',-27,5,55,13);
    for(let x=-26;x<28;x+=6) rect('#c39055',x,5,4,13);
    if(wood>=2) {
      for(const x of [-26,0,24]) {rect(beam,x,-10,5,31);rect('#da9a51',x,-10,3,30);}
      path('#a56230',4,-24,15,0,-7,25,14);
      rect(beam,-28,-9,58,5);rect('#e4ae65',-28,-10,58,3);
    }
    if(wood>=3) {
      path(beam,5,-31,-6,-10,-29,12,-6,30,-6,10,-29,-10,-29);
      path('#ecae60',3,-31,-7,-10,-30,12,-7);
      for(let i=0;i<3;i++) path(roof[2],5,-6+i*6,-27,3+i*6,-17);
    }
    for(let i=0;i<3;i++) {
      rect('#73371d',6,10+i*5,27,5);rect('#efa053',7,10+i*5,24,2);
      dot('#ffc987',6,12+i*5,2.5);
    }
    rect('#28312b',-23,28,46,7);
    for(let i=0;i<4;i++) rect(i<wood?'#ffce67':'#6a6856',-21+i*11,30,9,3);
    return;
  }
  if(night) {
    const glow=c.createRadialGradient(0,0,5,0,0,48);
    glow.addColorStop(0,'#ffb231b0');glow.addColorStop(1,'#ffba3600');
    c.fillStyle=glow;c.fillRect(-48,-48,96,96);
  }
  rect(beam,-29,-8,57,32); rect('#f9dea4',-26,-6,32,27); rect('#c48c57',8,-6,18,27);
  path('#f5ce89',0,-27,-6,-11,-28,7,-6);
  for(const x of [-27,5,25]) rect(beam,x,-7,3,30);
  rect(beam,-28,-8,55,4);rect('#795131',-12,-22,3,15);
  rect(beam,-16,4,12,19);dot(beam,-10,5,6);
  rect('#995020',-14,5,8,17);rect('#c37936',-13,5,3,16);dot('#ffe18c',-7,14,1.4);
  rect('#efc588',-18,22,16,3);rect('#896046',-20,25,20,2);
  for(const x of [-24,-3,11,19]) {
    rect(beam,x,0,7,11);rect(night?'#ffdd64':'#35626a',x+1,1,5,8);
    rect(night?'#fff8bb':'#96d2ca',x+1,1,2,4);rect('#604336',x,5,7,1);
    rect('#8e4a29',x-1,11,9,2);
  }
  rect('#64372b',15,-36,9,21);rect('#cc7652',16,-34,5,12);rect('#633026',13,-37,13,5);
  rect('#f8b17a',13,-37,13,2);
  path(roof[0],0,-12,-31,14,-31,35,-4,7,-4);
  for(let i=0;i<5;i++) {
    const x=-11+i*4,y=-30+i*5;
    path(roof[1],0,x,y,x+24,y,x+29,y+6,x+5,y+6);
    path(roof[2],3,x+2,y+1,x+24,y+1);
    for(let j=6;j<24;j+=8) path(roof[0],1,x+j,y+1,x+j+3,y+4);
  }
  path(roof[0],7,-33,-5,-11,-30,10,-5);
  path(roof[2],4,-33,-7,-11,-32,10,-7);
  path(roof[3],2,-33,-8,-11,-33,14,-33);
  if(hall>=2) {
    path(beam,2,-11,-30,-11,-48);
    path('#ffce4f',0,-10,-48,8,-45,3,-41,8,-38,-10,-39);
    dot('#fff6b0',-11,-49,2);
    if(hall>=5) {
      dot(beam,-11,-13,7);dot('#ffe6a5',-11,-13,5);
      path('#673320',1.6,-11,-17,-11,-13,-8,-12);
    }
  }
  for(const x of [-29,-23,20,26,30]) {
    dot('#235632',x,23,5);dot('#73aa39',x-1,20,4);
    dot(x%2?'#ff7460':'#fff6a3',x,19,1.8);
  }
}

// Rotate the pier to face the water, keeping the vessel upright from every shore.
function shipyard(c:Context,yard:Shipyard,size:number,night:boolean,tick:number) {
  const {rect,dot,path}=brushes(c);
  const {shore,berth,used,vessel}=yard;
  const dx=berth%size-shore%size,dy=Math.floor(berth/size)-Math.floor(shore/size);
  c.save();
  c.rotate(Math.atan2(dy,dx));
  const beam='#553329',oak='#bd7540',sun='#ffda89';
  if(used>=2) {
    rect('#10293877',-49,-10,36,27);
    for(const y of [-10,8]) path(beam,4,-48,y,-15,y);
    for(let x=-49;x<(used>=DOCK_COST?-15:-32);x+=5) {
      rect(beam,x,-11,5,22);rect(oak,x,-11,4,20);rect(sun,x,-11,1.4,19);
    }
  }
  for(const x of [-43,-18]) for(const y of [-10,10]) {
    if(!used && x===-18) continue;
    dot('#24303c88',x+2,y+3,5,4);
    dot(beam,x,y,4);dot(sun,x,y-1,2.8);dot(oak,x,y-1,1.4);
  }
  if(used>=DOCK_COST) {
    path(beam,3,-18,-10,-18,-20);
    dot('#542d1b',-18,-21,5);dot(night?'#fffdb7':'#ff9a36',-18,-21,3.4);
    if(night) dot('#ffbd544d',-18,-21,11);
    if(!vessel) {
      for(const y of [-6,6]) {path(beam,4,-18,y,22,y);path(sun,1,-18,y-1,22,y-1);}
    } else if(!yard.voyage || yard.voyage.tile===berth) path('#ffe1a8',1.6,-18,10,-5,10,10,2);
  }
  c.restore();
  if(used<=DOCK_COST || yard.voyage) return;

  const age=vessel?tick-vessel.launched:0;
  const offset=vessel?8+Math.min(4,age*2):0;
  c.translate(dx*offset,dy*offset);
  if(vessel) {
    dot('#092f518c',1,16,25,7);
    const splash=age<3?'#f1ffff':'#9be9ee';
    path(splash,2,-22,17,-13,19,6,19,20,16);
    path(splash,1,-10,22,4,22);
    if(age<3) for(const x of [-24,-19,19,24]) dot(splash,x,15-Math.abs(x%5)*2,1.7);
  }
  path(beam,5,-22,6,-14,14,12,14,24,3);
  path(sun,2,-22,6,-14,14,12,14,24,3);
  if(used>=DOCK_COST+2) {
    for(const x of [-14,-7,0,7,14]) path(oak,3,x,12,x-3,2,x+2,-1);
  }
  if(used>=DOCK_COST+3) {
    path('#452324',0,-25,3,-10,6,11,6,26,0,17,13,10,17,-13,17,-21,12);
    path('#ab4925',0,-22,6,-5,9,12,8,22,4,15,12,9,14,-13,14);
    path('#ffb454',2,-23,4,-6,7,12,6,24,2);
    path('#ffd98f',1.4,-16,10,-6,12,10,11,17,9);
  }
  if(used>=DOCK_COST+4) {
    path(beam,3,-3,6,-3,-22);
    for(const x of [-14,7,14]) path(sun,2,x,5,x+2,0);
    path('#45302b',1,-20,3,-3,-21,19,2);
  }
  if(used===TIMBER_COST) {
    path('#fff0c9',5,-17,0,-2,1,14,0);
    path('#bb4228',0,-3,-23,12,-20,-3,-16);
    if(vessel) {
      path('#57322b',0,-4,-20,-18,-5,-20,2,-4,3);
      path('#ffedba',0,-5,-18,-17,-5,-18,0,-5,1);
      path('#fffdf2',0,-1,-17,14,-10,18,0,-1,2,2,-7);
      path('#1d998f',0,-1,-15,15,-7,16,-4,1,-10);
      path('#efba68',1,-16,0,-6,-12,-6,0);
      dot('#ffcc64',-3,-23,2);
    }
  }
}

export function drawSettlements(c:Context,world:Snapshot,at:(tile:number)=>Point,u:number,env:Environment) {
  const night=env.darkness>.2, winter=env.season==='winter';
  const frosty=(t:number)=>winter && ecosystems[world.biome?.[t]??0]?.frost!==false;
  const visible=([x,y]:Point)=>x>=-u && y>=-u && x<c.canvas.width+u && y<c.canvas.height+u;
  const villages=world.villages??[];
  const halls=new Map<number,Village>(villages.map(v=>[v.center,v]));
  const capitals=new Set(world.governments.map(g=>g.tile));
  const smoke:{point:Point;tile:number}[]=[];
  c.save();
  c.lineCap='round';c.lineJoin='round';
  const roads=villages.flatMap(v=>v.roads).filter(([a])=>visible(at(a)));
  if (roads.length && u>3) {
    c.beginPath();
    for(const [a,b] of roads) { c.moveTo(...at(a));c.lineTo(...at(b)); }
    for(const [width,color] of [[.36,'#6f4d32'],[.32,'#bf8a51'],[.25,'#e9c382']] as const) {
      c.strokeStyle=color;c.lineWidth=u*width;c.stroke();
    }
    if(u>18) {
      c.setLineDash([u*.04,u*.14]); c.lineWidth=u*.053;
      c.strokeStyle='#ffdf9d';c.stroke();c.setLineDash([]);
    }
  }
  function stamp(tile:number,paint:()=>void) {
    c.save();c.translate(...at(tile));c.scale(u/76,u/76);paint();c.restore();
  }
  for(const v of villages) for(const f of v.farms) if(visible(at(f.tile)) && u>5)
    stamp(f.tile,()=>{
      field(c,f.growth);
      if(frosty(f.tile)) {c.fillStyle='#e0f1fcca';c.fillRect(-30,-28,60,52);}
    });
  const {dot,rect}=brushes(c);
  for(const site of world.shelters) {
    const point=at(site.tile);
    if(!visible(point)) continue;
    const hall=halls.get(site.tile)?.houses.length ?? (capitals.has(site.tile)?2:0);
    if(u<12) {
      if(site.completed!==null) dot(night?'#ffcf54':'#993a28',...point,hall?3:1.8);
      continue;
    }
    const roof=roofs[hall>=2?0:site.tile%roofs.length];
    stamp(site.tile,()=>{
      cottage(c,site.completed===null?site.wood:4,roof,hall,night);
      const logs=halls.get(site.tile)?.boat?.timber??0;
      if(u>=18) for(let i=0;i<logs;i++) {
        const x=-35+(i%3)*6+Math.floor(i/3)*2,y=30-Math.floor(i/3)*5;
        rect('#522f23',x,y-3,11,6);
        rect('#bf773c',x,y-2,10,2);
        dot('#46291e',x,y,3.4);
        dot('#f9ce82',x,y,2.4);
        dot('#ad6534',x,y,1);
      }
      if(frosty(site.tile) && site.completed!==null) {
        const {path,dot}=brushes(c);
        path('#b6d4e5',0,-10,-33,15,-33,32,-10,8,-10);
        path('#f6ffff',0,-10,-33,14,-33,28,-16,5,-16);
        path('#f6ffff',4,-33,-9,-11,-34,9,-10);
        path('#f6ffff',3,14,-38,25,-38);
        for(let i=0;i<4;i++) dot('#b6d4e5',10+6*i,-10,3.3,2+i%2);
      }
    });
    if(site.completed!==null && u>36) smoke.push({point,tile:site.tile});
  }
  for(const v of villages) {
    const yard=v.boat?.yard;
    if(!yard || u<4 || !visible(at(yard.berth))) continue;
    if(u<14) dot(yard.vessel && !yard.voyage?'#fff4af':'#6de9df',...at(yard.berth),2.4);
    else stamp(yard.berth,()=>shipyard(c,yard,world.size,night,world.summary.tick));
  }
  for(const shop of world.businesses) if(shop.closed===null && visible(at(shop.tile))) {
    const color=shop.good==='food'?'#e45832':'#2d8aa5';
    if(u<12) { dot(color,...at(shop.tile),3); continue; }
    stamp(shop.tile,()=>{
      rect('#7d471e',4,17,29,16);rect('#ffca71',3,23,31,4);
      for(let i=0;i<6;i++) {
        rect(i%2?'#fff1ce':color,3+5*i,8,5,10);
        dot(i%2?'#fff1ce':color,5+5*i,18,2.6);
      }
    });
  }
  c.restore();
  return (ctx:Context,time:number)=>{
    const {dot}=brushes(ctx);
    const count=winter?10:7;
    for(const {point:[x,y],tile} of smoke) {
      const offset=tile%37;
      for(let i=0;i<count;i++) {
        const age=(time*.32+i/count+offset*.043)%1;
        const drift=env.wind*age*age*.52+Math.sin(time*1.8+age*6+offset)*age*.073;
        const px=x+u*(.25+drift), py=y-u*(.5+age*(winter?.86:.63));
        const r=u*(.025+.105*age);
        ctx.globalAlpha=(winter?.59:.43)*(1-age);
        dot(night?'#bacbe8':'#e2e4df',px,py,r*1.2,r);
        dot('#fff5df',px-r*.36,py-r*.48,r*.7);
      }
    }
    ctx.globalAlpha=1;
  };
}
