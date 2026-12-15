import { ecosystems, PROJECT_COST, zones } from '../../packages/sim-core/ecosystems.ts';
import { continents, anchor } from '../../packages/sim-core/geography.ts';
import type { Geography, Landmass } from '../../packages/sim-core/geography.ts';
import { MASSIVE } from '../../packages/sim-core/model.ts';
import { tileDistance } from '../../packages/sim-core/spatial.ts';
import { accents, material } from './nature.ts';
import type { Snapshot } from './protocol.ts';

const get = (id:string) => document.getElementById(id)!;
const write = (id:string,value:string) => { if(get(id).textContent!==value) get(id).textContent=value; };

export class ResourceGuide {
  #geo?:Geography;
  #world?:Snapshot;
  #sites=new Map<number,Set<number>>();
  #reserves=new Map<number,Uint32Array>();
  #buttons=new Map<number,HTMLButtonElement>();
  #region?:Landmass;
  #focus?:number;
  #open=false;
  get active() {return this.#open && !get('geography').hidden;}
  get zone() {return this.#world?.biome?.[this.#region?.tile??-1];}
  changed?:()=>void;
  visit?:(tile:number)=>void;

  #setup() {
    get('region-view').onclick=()=>this.#toggle(false);
    get('resource-view').onclick=()=>this.#toggle(true);
    get('find-material').onclick=()=>this.#find();
    for(const z of zones) {
      const eco=ecosystems[z], button=document.createElement('button');
      const sample=document.createElement('canvas');
      sample.width=sample.height=92;
      sample.setAttribute('aria-hidden','true');
      material(sample.getContext('2d')!,z,46,51,79);
      button.title=continents[z-1].name+' · '+eco.material;
      button.setAttribute('aria-label',button.title);
      button.style.setProperty('--accent',accents[z]);
      button.dataset.sample=String(z);
      button.append(sample);
      button.onclick=()=>{
        this.#region=this.#home(z);
        this.#render();
        this.changed?.();
      };
      get('samples').append(button);
      this.#buttons.set(z,button);
    }
  }

  #home(z:number) {
    const geo=this.#geo;
    if(!geo) return;
    return geo.byId.get(geo.ids[anchor(continents[z-1])]) ??
      [...geo.byId.values()].find(region=>this.#world?.biome?.[region.tile]===z);
  }
  #toggle(value:boolean) {
    this.#open=value;
    get('region-view').setAttribute('aria-pressed',String(!value));
    get('resource-view').setAttribute('aria-pressed',String(value));
    get('atlas-continents').hidden=get('atlas-islands').hidden=value;
    get('field-guide').hidden=!value;
    document.querySelector('.pages')!.scrollTop=0;
    this.#render();
    this.changed?.();
  }

  update(world:Snapshot, geo?:Geography) {
    this.#world=world;
    get('atlas-switch').hidden=!world.biome;
    if (world.fresh) {
      this.#focus=undefined;
      this.#region=undefined;
      this.#toggle(false);
    }
    if (!geo || !world.biome || !world.deposit) {
      this.#sites.clear();
      this.#reserves.clear();
      this.#geo=undefined;
      return;
    }
    if(!this.#buttons.size) this.#setup();
    if (this.#geo!==geo) {
      this.#geo=geo;
      this.#sites.clear();
      this.#reserves.clear();
      for (const id of geo.byId.keys()) {
        this.#sites.set(id,new Set());
        this.#reserves.set(id,new Uint32Array(zones.length+1));
      }
      for(let t=0;t<world.deposit.length;t++) {
        if(!world.deposit[t]) continue;
        const id=geo.ids[t], totals=this.#reserves.get(id);
        if(!totals) continue;
        this.#sites.get(id)!.add(t);
        totals[world.biome[t]]+=world.deposit[t];
      }
      const previous = this.#region?.tile;
      this.#region = (previous!==undefined && geo.byId.get(geo.ids[previous])) || this.#home(1) || geo.byId.values().next().value;
    } else {
      for(const [t,delta] of world.depositChanges) {
        const id=geo.ids[t], totals=this.#reserves.get(id);
        if(!totals) continue;
        totals[world.biome[t]]+=delta;
        if(world.deposit[t]) this.#sites.get(id)!.add(t);
        else this.#sites.get(id)!.delete(t);
      }
    }
    this.#render();
  }

  highlight(tile:number|null) {
    if(!this.#geo || this.#focus===(tile??undefined)) return;
    this.#focus=tile??undefined;
    if(tile===null) return;
    const region=this.#geo.byId.get(this.#geo.ids[tile]);
    if(region && region!==this.#region) {
      this.#region=region;
      this.#render();
    }
  }

  #render() {
    const world=this.#world, region=this.#region, z=this.zone;
    if(!this.#open || !region || !world?.deposit || !world.biome || !z) return;
    for (const [key,b] of this.#buttons) {
      b.disabled=!this.#home(key);
      b.setAttribute('aria-pressed',String(z===key));
    }
    const eco=ecosystems[z];
    write('guide-name',region.name);
    write('guide-habitat',eco.name);
    write('guide-climate',eco.climate);
    write('guide-food',eco.food);
    write('guide-tree',eco.tree);
    write('guide-animal',eco.animal);
    write('guide-material',eco.material);
    const amount=this.#reserves.get(region.id)?.[z]??0;
    write('guide-stock',amount.toLocaleString('en-US')+' units left');
    (get('find-material') as HTMLButtonElement).disabled=!amount;
    write('guide-project',PROJECT_COST+' units · '+eco.project);
    write('guide-benefit',eco.benefit);
    const canvas=get('guide-art') as HTMLCanvasElement;
    if(canvas.dataset.zone!==String(z)) {
      const ctx=canvas.getContext('2d')!;
      ctx.clearRect(0,0,116,116);
      material(ctx,z,58,68,110);
      canvas.dataset.zone=String(z);
      get('field-guide').style.setProperty('--accent',accents[z]);
    }
  }

  #find() {
    const region=this.#region, world=this.#world, geo=this.#geo;
    if(!region || !world?.deposit || !geo) return;
    const ref=this.#focus!==undefined && geo.ids[this.#focus]===region.id ? this.#focus :
      world.people.find(p=>!p.death && geo.ids[p.tile]===region.id)?.tile ?? region.tile;
    let distance=Infinity, best:number|undefined;
    const zone=this.zone;
    for(const t of this.#sites.get(region.id)??[]) {
      if(!world.deposit[t] || world.biome?.[t]!==zone) continue;
      const d=t===ref ? Infinity : tileDistance(t,ref,MASSIVE);
      if(best===undefined || d<distance) {best=t; distance=d;}
    }
    if(best!==undefined) this.visit?.(best);
  }
}
