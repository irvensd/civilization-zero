import { ResourceGuide } from './resource-guide.ts';
import { ecosystems } from '../../packages/sim-core/ecosystems.ts';
import { accents, material } from './nature.ts';
import { geography, oceanAt, oceans } from '../../packages/sim-core/geography.ts';
import type { Geography, Landmass as Region } from '../../packages/sim-core/geography.ts';
import { MASSIVE } from '../../packages/sim-core/model.ts';
import { icon } from './art.ts';
import type { Point } from './camera.ts';
import type { Snapshot } from './protocol.ts';

type Target={left:number;right:number;top:number;bottom:number;tile:number};
const colors=['#9bdfad','#f5c484','#87d7da','#f29c7d','#c8afef'];
const get=(id:string)=>document.getElementById(id)!;

// Use the actual shoreline for each miniature, including player edits.
function silhouette(region:Region,geo:Geography,terrain:Uint8Array,color:string) {
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=100;
  canvas.setAttribute('aria-hidden','true');
  const c=canvas.getContext('2d')!;
  const step=Math.max(1,Math.ceil(Math.sqrt(region.area)/53));
  const cx=region.tile%MASSIVE,cy=Math.floor(region.tile/MASSIVE);
  for(let y=0;y<100;y++) for(let x=0;x<100;x++) {
    const col=cx+(x-50)*step, row=cy+(y-50)*step;
    if(col<0 || col>=MASSIVE) continue;
    const tile=row*MASSIVE+col;
    if(geo.ids[tile]!==region.id) continue;
    c.fillStyle=color;
    c.globalAlpha=terrain[tile]===3?.69:terrain[tile]===4?.84:1;
    c.fillRect(x,y,1,1);
  }
  return canvas;
}

export class WorldAtlas {
  readonly guide = new ResourceGuide();
  #geo?:Geography;
  #biomes?:Uint8Array;
  #rows=new Map<number,{button:HTMLButtonElement;count:HTMLElement}>();
  #residents=new Map<number,number[]>();
  #hits:Target[]=[];
  visit?:(tile:number)=>void;

  update(world:Snapshot) {
    this.#biomes=world.biome;
    if(world.size!==MASSIVE) {
      this.guide.update(world);
      this.#geo=undefined;
      this.#rows.clear();
      this.#hits=[];
      return;
    }
    if(world.terrain) {
      this.#geo=geography(world.terrain);
      this.#rows.clear();
      const main=get('continents'),isles=get('islands');
      main.replaceChildren();isles.replaceChildren();
      const entries=[...this.#geo.byId.values()];
      const n=entries.filter(r=>r.continent).length;
      get('continent-count').textContent='Continents · '+n;
      get('island-count').textContent='Islands · '+(entries.length-n);
      entries.forEach((region,i)=>{
        const button=document.createElement('button'),title=document.createElement('strong'),count=document.createElement('span');
        button.type='button';
        button.dataset.region=region.name;
        title.textContent=region.name;
        const zone=world.biome?.[region.tile];
        const caption=document.createElement('div');
        caption.append(title);
        if (zone) {
          const text=document.createElement('small');
          text.textContent=ecosystems[zone].name;
          caption.append(text);
        }
        button.append(silhouette(region,this.#geo!,world.terrain!,zone ? accents[zone] : colors[i%colors.length]),caption,count,icon('ChevronRight'));
        button.onclick=()=>this.visit?.(this.#destination(region));
        this.#rows.set(region.id,{button,count});
        (region.continent?main:isles).append(button);
      });
    }
    if(!this.#geo) return;
    this.guide.update(world,this.#geo);
    this.#residents.clear();
    for(const person of world.people) {
      if(person.death) continue;
      const id=this.#geo.ids[person.tile];
      if(!this.#residents.has(id)) this.#residents.set(id,[]);
      this.#residents.get(id)!.push(person.tile);
    }
    for(const [id,{count}] of this.#rows) {
      const n=this.#residents.get(id)?.length??0;
      const value=n?n+(n===1?' person':' people'):'Uninhabited';
      if(count.textContent!==value) count.textContent=value;
    }
    get('atlas-living').textContent=world.summary.living+' alive';
  }

  destinations(origin:number) {
    const geo=this.#geo;
    return geo?[...geo.byId.values()].filter(r=>r.id!==geo.ids[origin]):[];
  }
  #destination(r:Region) {return this.#residents.get(r.id)?.[0]??r.tile;}
  name(tile:number) {
    if(!this.#geo) return;
    return this.#geo.byId.get(this.#geo.ids[tile])?.name??oceanAt(tile).name;
  }
  connected(a:number,b:number) {
    const ids=this.#geo?.ids;
    return !ids || !!ids[a] && ids[a]===ids[b];
  }
  highlight(tile:number|null) {
    this.guide.highlight(tile);
    if(!this.#geo) return;
    const id=tile===null?0:this.#geo.ids[tile];
    for(const [key,{button}] of this.#rows) {
      if((key===id)!==button.classList.contains('active')) button.classList.toggle('active',key===id);
    }
  }
  pick(x:number,y:number) {
    return this.#hits.find(b=>x>=b.left && x<=b.right && y>=b.top && y<=b.bottom)?.tile;
  }
  draw(c:CanvasRenderingContext2D,at:(tile:number)=>Point,unit:number,ratio:number,show:boolean) {
    this.#hits=[];
    if(!show || !this.#geo || unit>ratio*1.55) return;
    const small=c.canvas.width/ratio<620;
    const scale=unit/ratio;
    c.save();
    c.textBaseline='middle';c.textAlign='center';c.lineJoin='round';
    const used:Target[]=[];
    function label(name:string,tile:number,kind:'continent'|'island'|'ocean',target:number) {
      const [x,y]=at(tile);
      if(y<0 || y>c.canvas.height) return;
      const ocean=kind==='ocean',large=kind==='continent';
      const font=large?(small?12:17):small?10:12;
      c.font=(ocean?'italic 500 ':large?'700 ':'600 ')+font*ratio+(ocean?'px Georgia,serif':large?'px Atlas,Georgia,serif':'px DM,sans-serif');
      const half=c.measureText(name).width/2+ratio*5;
      const box={left:x-half,right:x+half,top:y-12*ratio,bottom:y+12*ratio,tile:target};
      if(box.left<0 || box.right>c.canvas.width || used.some(b=>b.left<box.right && b.right>box.left && b.top<box.bottom && b.bottom>box.top)) return;
      c.strokeStyle=ocean?'#062237a6':'#102419e6';c.lineWidth=(large?4:3)*ratio;
      c.strokeText(name,x,y);
      c.fillStyle=ocean?'#abdae9':large?'#fff2c5':'#fff9e6';c.fillText(name,x,y);
      used.push(box);
      if(!ocean) return box;
    }
    for(const region of this.#geo.byId.values()) {
      if(!region.continent && scale<.47) continue;
      const hit=label(region.name,region.tile,region.continent?'continent':'island',this.#destination(region));
      if(hit) {
        if (this.guide.active && region.continent && this.#biomes) {
          const [x,y]=at(region.tile), r=(small?10:14)*ratio;
          const zone=this.#biomes[region.tile];
          c.fillStyle='#102535'; c.strokeStyle=accents[zone];c.lineWidth=ratio;
          c.beginPath();c.arc(x,y-2*r,r,0,2*Math.PI);c.fill();c.stroke();
          material(c,zone,x,y-1.86*r,r*1.55);
          hit.top=y-3*r;
        }
        this.#hits.push(hit);
      }
    }
    for(const o of oceans) {
      const tile=o.y*MASSIVE+o.x;
      if(!this.#geo.ids[tile]) label(o.name,tile,'ocean',tile);
    }
    // Combine nearby people, keeping faraway settlements on the same landmass visible.
    const pins:Target[]=[];
    if(scale<.6) for(const tiles of this.#residents.values()) for(const tile of tiles) {
      const [x,y]=at(tile);
      if(pins.some(b=>x>=b.left && x<=b.right && y>=b.top && y<=b.bottom)) continue;
      const r=ratio*(small?4:5);
      c.fillStyle='#142531';c.strokeStyle='#ffdc80';c.lineWidth=ratio*1.4;
      c.beginPath();c.arc(x,y,r+ratio,0,2*Math.PI);c.fill();c.stroke();
      c.fillStyle='#ffcf69';c.beginPath();c.arc(x,y,r*.62,0,2*Math.PI);c.fill();
      const h=11*ratio;
      pins.push({left:x-h,right:x+h,top:y-h,bottom:y+h,tile});
    }
    this.#hits.unshift(...pins);
    c.restore();
  }
}
