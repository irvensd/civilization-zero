import { drawCourse, fleet } from './fleet.ts';
import { ecosystems } from '../../packages/sim-core/ecosystems.ts';
import { accents, wildlife } from './nature.ts';
import { MASSIVE } from '../../packages/sim-core/model.ts';
import { WorldAtlas } from './world-atlas.ts';
import { Moments } from './moments.ts';
import { Camera, anchoredCenter, nearestStep, zoomSteps } from './camera.ts';
import type { Point } from './camera.ts';
import { atmosphere, lightMap, showers } from './atmosphere.ts';
import { environment } from './landscape.ts';
import type { Preview } from './landscape.ts';
import { Crowd } from './humans.ts';
import { TerrainChunks } from './terrain-chunks.ts';
import { neighbors } from '../../packages/sim-core/spatial.ts';
import { bondColor } from './relationships.ts';
import { Surfaces } from './surfaces.ts';
import { builtLand, drawSettlements, villageAt } from './settlements.ts';
import { CROP_STAGES, fieldOptions } from '../../packages/sim-core/villages.ts';
import type { Snapshot } from './protocol.ts';

export type Layer = 'people' | 'bonds' | 'lands' | 'generations' | 'faiths' | 'food' | 'water';
export type Zoom = 'whole' | 'near' | 'close' | 'closer' | 'detail' | 'street';
export const zooms: Zoom[] = ['whole','near','close','closer','detail','street'];
export const generationColors = ['#ffc65b', '#7efeff', '#fca3fc', '#e4fc7e', '#ff907e'];
const faithColors = ['#f4a3a3', '#a3c9f4', '#b7e6a1', '#e7c3f4', '#f4d9a3', '#9fe6d6', '#f49fc4', '#c9c9f4', '#e6b08a', '#a1d4f4'];

/** Shortest walk over the actual edited terrain. Orders still resolve one hour at a time. */
export function walkingRoute(land: Uint8Array, size: number, from: number, to: number) {
  if (!land[from] || !land[to]) return null;
  const previous = new Int32Array(land.length).fill(-1);
  previous[from] = from;
  const queue = [from];
  for (let i = 0; i < queue.length && previous[to] === -1; i++) {
    const cell = queue[i];
    for (const next of neighbors(cell, size)) {
      if (!land[next] || previous[next] !== -1) continue;
      previous[next] = cell;
      queue.push(next);
    }
  }
  if (previous[to] === -1) return null;
  const path = [];
  for (let t = to; t !== from; t = previous[t]) path.push(t);
  return path.reverse();
}

export class Atlas {
  readonly #chunks=new TerrainChunks();
  readonly #surfaces=new Surfaces();
  onSurfaceReady?:()=>void;
  readonly #ctx: CanvasRenderingContext2D;
  #terrain: Uint8Array | null = null;
  #elevation?: Uint8Array;
  #season = '';
  #left = 0;
  #top = 0;
  #visible = 0; // viewport width in world tiles, including the ocean margin
  #size = 0;
  #center: Point | null = null;
  readonly planet=new WorldAtlas();
  findRegion(e:MouseEvent) {
    const box=this.canvas.getBoundingClientRect();
    return this.planet.pick((e.clientX-box.left)*this.#ratio,(e.clientY-box.top)*this.#ratio);
  }
  readonly camera=new Camera();
  readonly moments=new Moments();
  #steps:number[]=[];
  #pinchScale?:number;
  get detached() {return this.#center!==null;}
  get scale() {return this.camera.view?.scale??1;}
  watchPort:number|null=null;
  get watched() {return this.watchPort===null?undefined:this.#world?.villages?.find(v=>v.center===this.watchPort)?.boat?.yard;}
  get tracking() {
    const trip=this.watched?.voyage;
    return this.showingPeople && !this.detached && (this.crowd.moving(this.#subject) || (!!trip && this.crowd.sailing(trip)));
  }
  #subject:number|null=null;
  anchor(point:Point,x:number,y:number,zoom:Zoom,scale?:number) {
    const box=this.canvas.getBoundingClientRect();
    const unit=scale??this.#steps[zooms.indexOf(zoom)];
    this.center(...anchoredCenter(point,x-box.left-box.width/2,y-box.top-box.height/2,unit));
  }
  pinch(point:Point,x:number,y:number,scale:number) {
    this.camera.stop();
    this.#pinchScale=Math.min(this.#steps.at(-1)!,Math.max(this.#steps[0],scale));
    const target=zooms[nearestStep(this.#steps,this.#pinchScale)];
    this.anchor(point,x,y,target,this.#pinchScale);
    return target;
  }
  finishPinch() {this.#pinchScale=undefined;}
  #built=new Set<number>();
  #world?:Snapshot;
  #landMini=document.createElement('canvas');
  #miniDirty=true;
  #miniView?:string;
  #bounds = [0,0,0,0];

  route: number[] = [];
  walk(from: number, to: number) {
    if(!this.planet.connected(from,to)) return null;
    return this.#terrain && walkingRoute(this.#terrain, this.#size, from, to);
  }
  planting = false;
  #labels:{left:number;right:number;y:number;tile:number}[]=[];
  findSettlement(e:MouseEvent) {
    const box=this.canvas.getBoundingClientRect();
    const x=(e.clientX-box.left)*this.#ratio,y=(e.clientY-box.top)*this.#ratio;
    return this.#labels.find(l=>x>=l.left && x<=l.right && Math.abs(l.y-y)<13*this.#ratio)?.tile;
  }
  editing = false;
  dockHeight = 0;
  preview(canvas: HTMLCanvasElement, tiles: Set<number>, tint: string) {
    const ctx = canvas.getContext('2d')!;
    if (canvas.width !== this.canvas.width || canvas.height !== this.canvas.height) {
      canvas.width = this.canvas.width;
      canvas.height = this.canvas.height;
    } else ctx.clearRect(0, 0, canvas.width, canvas.height);
    const unit = canvas.width / this.#visible;
    ctx.fillStyle = tint;
    ctx.globalAlpha = .58;
    for (const tile of tiles) {
      const x = (tile % this.#size - this.#left) * unit, y = (Math.floor(tile / this.#size) - this.#top) * unit;
      ctx.fillRect(x, y, unit + .4, unit + .4);
    }
    ctx.globalAlpha = 1;
  }
  reset() { this.#center = null; this.finishPinch(); }
  point(x:number, y:number): [number,number] {
    const box = this.canvas.getBoundingClientRect(), unit = box.width / this.#visible;
    return [(x-box.left)/unit + this.#left, (y-box.top)/unit + this.#top];
  }
  centerFraction(x:number,y:number) { this.center(x*this.#size,y*this.#size); }
  center(x:number, y:number) {
    this.#center = [Math.max(0, Math.min(this.#size, x)), Math.max(0, Math.min(this.#size, y))];
  }
  pan(dx:number, dy:number) {
    const box = this.canvas.getBoundingClientRect();
    const [x,y] = this.point(box.left + box.width/2-dx, box.top + box.height/2-dy);
    this.center(x,y);
  }

  readonly crowd = new Crowd();
  names = true;
  scenic=false;
  effects = true;
  climate:Preview={};
  localZone=0;
  onClimateChange?:()=>void;
  showingPeople=false;
  reduced = false;
  #figures?: HTMLCanvasElement;
  #paint?: (time:number)=>void;
  #ratio = 1;
  get animated() { return !!this.#paint; }
  animate(time:number) { this.#paint?.(time); }
  readonly canvas: HTMLCanvasElement;
  constructor(canvas: HTMLCanvasElement, figures?:HTMLCanvasElement, createWorker?:()=>Worker) {
    this.#surfaces.createWorker=createWorker;
    this.#figures = figures;
    this.canvas = canvas;
    this.#ctx = canvas.getContext('2d')!;
  }

  locator(canvas: HTMLCanvasElement) {
    if (!this.#visible) return;
    const ctx = canvas.getContext('2d')!;
    const focus=this.#subject;
    const trip=this.watched?.voyage;
    const tile=focus?this.#world?.people[focus-1]?.tile:trip?.tile;
    const view=[this.#left,this.#top,this.#visible,this.canvas.width,this.canvas.height,canvas.width,canvas.height,tile].join(',');
    if(!this.#miniDirty && this.#miniView===view) return;
    this.#miniView=view;
    const k = canvas.width / this.#size;
    ctx.clearRect(0,0,canvas.width,canvas.height);
    if(this.#miniDirty || this.#landMini.width!==canvas.width || this.#landMini.height!==canvas.height) {
      this.#landMini.width=canvas.width;this.#landMini.height=canvas.height;
      this.#landMini.getContext('2d')!.drawImage(this.#surfaces.land,0,0,canvas.width,canvas.height);
      this.#miniDirty=false;
    }
    ctx.drawImage(this.#landMini,0,0);
    ctx.beginPath();
    ctx.rect(this.#left*k, this.#top*k, this.#visible*k, this.#visible*k*this.canvas.height/this.canvas.width);
    ctx.strokeStyle = '#fff1ae';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.rect(0,0,canvas.width,canvas.height);
    ctx.fillStyle = '#03132569';
    ctx.fill('evenodd');
    if(trip) drawCourse(ctx,trip,this.#size,t=>[(t%this.#size+.5)*k,(Math.floor(t/this.#size)+.5)*k],.85);
    if(tile!==undefined) {
      ctx.beginPath();ctx.arc((tile%this.#size+.5)*k,(Math.floor(tile/this.#size)+.5)*k,5,0,2*Math.PI);
      ctx.fillStyle='#ffc758';ctx.fill();ctx.strokeStyle='#472605';ctx.lineWidth=2;ctx.stroke();
    }
  }

  draw(world: Snapshot, layer: Layer, following: number | null, place: number | null, trails: ReadonlyMap<number, number[]> = new Map(), zoom: Zoom = 'close') {
    const size = world.size;
    const watch=this.watchPort===null?undefined:world.villages?.find(v=>v.center===this.watchPort)?.boat?.yard;
    const focusTile = following ? world.people[following-1]?.tile : watch?.voyage?.tile??watch?.berth??place;
    const center = this.#center;
    const location = center ? Math.min(size-1,Math.floor(center[0])) + Math.floor(center[1])*size : focusTile;
    const zone = zoom==='whole' || location==null ? 0 : world.biome?.[location]??0;
    if (this.localZone!==zone) { this.localZone=zone; this.onClimateChange?.(); }
    const env=environment(world.seed,world.summary,this.effects?this.climate:{hour:12},zone);
    const natural=layer==='people' || layer==='lands';
    if (world.terrain && world !== this.#world) {
      this.#terrain = world.terrain;
      if (world.fresh) { this.reset();this.camera.stop(); }
      let left=size, top=size, right=0, bottom=0;
      if(size!==MASSIVE) for (let i=0;i<world.terrain.length;i++) {
        if (!world.terrain[i]) continue;
        const x=i%size, y=Math.floor(i/size);
        left=Math.min(left,x);right=Math.max(right,x+1);top=Math.min(top,y);bottom=Math.max(bottom,y+1);
      }
      this.#bounds = size===MASSIVE?[0,0,size,size]:[left,top,right,bottom];
      this.#elevation = world.elevation;
      this.#season = '';
    }
    if (this.#terrain && this.#elevation && this.#season !== env.season) {
      this.#season = env.season;
      this.#miniDirty=true;
      this.#surfaces.paint({terrain:this.#terrain,elevation:this.#elevation,size,season:env.season,biome:world.biome},()=>{
        this.#miniDirty=true;
        this.onSurfaceReady?.();
      });
    }
    if(following!==null && following!==this.#subject) this.reset();
    this.#subject=following;
    if(this.#world!==world) {
      this.#world=world;
      this.#built=builtLand(world);
    }
    const subject = following === null ? undefined : world.people[following - 1];
    const focus = focusTile;
    const box = this.canvas.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const ratio = Math.min(2,Math.max(1.35,devicePixelRatio));
    const width = Math.round(box.width*ratio), height = Math.round(box.height*ratio);
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width; this.canvas.height = height;
    }
    const [left,top,right,bottom] = this.editing || size===MASSIVE ? [0,0,size,size] : this.#bounds;
    const mobile = innerWidth < 700;
    const inset = mobile || this.scenic ? 0 : 56*ratio;
    const bottomPad = this.scenic ? 55*ratio : Math.max(this.dockHeight + 33, mobile ? 125 : innerHeight <= 625 ? 78 : innerHeight <= 800 ? 122 : 145)*ratio;
    const topPad = this.scenic ? 0 : (innerWidth < 700 ? 125 : innerHeight <= 625 ? 14 : 35)*ratio;
    const fit = Math.min((width-inset-34*ratio)/(right-left), Math.max(height*.38,height-bottomPad-topPad)/(bottom-top));
    this.#steps=zoomSteps(fit/ratio,mobile,size===MASSIVE);
    const now=performance.now();
    this.crowd.sync(world,now,this.reduced);
    const whole=zoom==='whole' && this.#pinchScale===undefined;
    const target=this.#pinchScale??this.#steps[zooms.indexOf(zoom)];
    const anchor=whole || this.detached ? null : focus;
    const [cx,cy] = subject && anchor!==null && layer==='people'
      ? this.crowd.position(subject,t=>[t%size+.5, Math.floor(t/size)+.5])
      : anchor!==null && watch?.voyage ? this.crowd.shipPoint(watch.voyage,t=>[t%size+.5,Math.floor(t/size)+.5])
      : anchor!==null ? [anchor%size+.5,Math.floor(anchor/size)+.5]
      : !whole && this.#center ? this.#center : [(left+right)/2,(top+bottom)/2];
    const pad=whole ? topPad-bottomPad : anchor===null ? 0 : Math.min(0,topPad-bottomPad);
    const view=this.camera.resolve({
      x:cx-(whole?inset:0)/(2*ratio*target),y:cy-pad/(2*ratio*target),scale:target
    },now,this.reduced || world.viewing!==null);
    const unit=view.scale*ratio;
    const figures = this.#figures;
    const show = figures && layer === 'people' && (!whole || this.camera.moving) && unit >= 10*ratio;
    const storms=this.effects?showers(world):[];
    this.moments.sync(world,now,!this.reduced && this.effects && !!figures);
    const animateWeather=this.effects && ((natural && (show || env.weather!=='Clear')) || storms.length>0);
    const water:(readonly [number,number,number])[]=[];
    this.showingPeople=!!show;
    this.#ratio = ratio;
    this.#paint = undefined;
    if (figures) {
      figures.hidden = !show && !animateWeather && !this.moments.active;
      if (figures.width !== width || figures.height !== height) { figures.width=width; figures.height=height; }
    }
    this.#left=view.x-width/2/unit;
    this.#top=view.y-height/2/unit;
    this.#size=size;
    this.#visible=width/unit;
    const x0 = Math.max(0,Math.floor(this.#left)), y0 = Math.max(0,Math.floor(this.#top));
    const x1 = Math.min(size,Math.ceil(this.#left+width/unit)), y1 = Math.min(size,Math.ceil(this.#top+height/unit));
    const ctx = this.#ctx;
    ctx.clearRect(0,0,width,height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'medium';
    const detailed=show && unit>=18*ratio;
    const surface=detailed?this.#surfaces.closeup:this.#surfaces.land;
    const texel=surface.width/size;
    // Include one neighboring tile for bilinear filtering at the viewport edges.
    const sx=Math.max(0,x0-1),sy=Math.max(0,y0-1);
    const sw=Math.min(size,x1+1)-sx,sh=Math.min(size,y1+1)-sy;
    if(sw>0 && sh>0) ctx.drawImage(surface,sx*texel,sy*texel,sw*texel,sh*texel,
      (sx-this.#left)*unit,(sy-this.#top)*unit,sw*unit,sh*unit);
    const at = (tile: number) => [(tile % size - this.#left + .5) * unit, (Math.floor(tile / size) - this.#top + .5) * unit] as const;
    if (this.editing) {
      ctx.save();
      ctx.strokeStyle = '#a9e3f88c'; ctx.lineWidth = 1.4; ctx.setLineDash([6,7]);
      ctx.strokeRect((1-this.#left)*unit,(1-this.#top)*unit,(size-2)*unit,(size-2)*unit);
      ctx.restore();
    }
    const planetary=size===MASSIVE && unit<ratio*.6;
    const field = layer === 'food' ? world.food : world.water;
    const stride=Math.max(1,Math.floor(2/unit));
    if (layer === 'food' || layer === 'water') for (let y = y0; y < y1; y+=stride) for (let x = x0; x < x1; x+=stride) {
      const tile = y * size + x, cap = field.capacity[tile];
      if (!cap) continue;
      const stock = field.stock[tile], left = (x - this.#left) * unit, top = (y - this.#top) * unit;
      ctx.fillStyle = stock === 0 ? '#ff674d' : stock * 3 <= cap ? '#ffaf6a' : layer === 'food' ? '#9ddd7f' : '#64deee';
      const inset = Math.min(1, unit / 5);
      ctx.fillRect(left + inset, top + inset, unit*stride-inset*2,unit*stride-inset*2);
    }
    if (layer === 'lands' && world.governments.length) {
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const tile = y * size + x, id = world.claims[tile];
        if (!id) continue;
        const color = 'hsl(' + (id * 137 % 360) + ' 85% 70%)';
        const l = (x - this.#left) * unit, t = (y - this.#top) * unit;
        ctx.fillStyle = color; ctx.globalAlpha = .46; ctx.fillRect(l, t, unit, unit); ctx.globalAlpha = 1;
        if (world.claims[tile - size] !== id) ctx.fillRect(l, t, unit, 2);
        if (world.claims[tile + size] !== id) ctx.fillRect(l, t + unit - 2, unit, 2);
        if (world.claims[tile - 1] !== id) ctx.fillRect(l, t, 2, unit);
        if (world.claims[tile + 1] !== id) ctx.fillRect(l + unit - 2, t, 2, unit);
      }
    }
    for (const act of world.divine) {
      const [x, y] = at(act.tile);
      const margin=12+unit/2;
      if(x < -margin || y < -margin || x > width+margin || y > height+margin) continue;
      const color = act.power === 'rain' ? '#6fd6ff' : act.power === 'bounty' ? '#ffe08a' : act.power === 'blight' ? '#ff8a6f' : '#ffe9a8';
      ctx.strokeStyle = color; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, y, 7 + (unit > 6 ? unit / 2 : 4), 0, Math.PI * 2); ctx.stroke();
    }
    for (const sign of world.signs.slice(-24)) {
      const [x, y] = at(sign.tile);
      if(x < -6 || y < -6 || x > width+6 || y > height+6) continue;
      ctx.strokeStyle = '#ffe9a8'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(x - 4, y - 4); ctx.lineTo(x + 4, y + 4); ctx.moveTo(x + 4, y - 4); ctx.lineTo(x - 4, y + 4); ctx.stroke();
    }
    for (const [tile] of world.soil) {
      if (tile < y0 * size || tile >= y1 * size || tile%size<x0 || tile%size>=x1) continue;
      const [x, y] = at(tile);
      ctx.fillStyle = '#9a7b4226'; ctx.fillRect(x - unit / 2, y - unit / 2, unit, unit);
    }
    const built=this.#built;
    for (const [tile, wear] of world.paths) {
      if(tile < y0*size || tile >= y1*size || tile%size<x0 || tile%size>=x1 || built.has(tile)) continue;
      const [x, y] = at(tile);
      // Roads wear in three steps; a well-worn path is drawn wider and brighter than a faint trail.
      const spread = wear >= 3 ? unit * .8 : wear === 2 ? unit * .6 : unit * .42;
      ctx.fillStyle = wear >= 3 ? '#d8b47866' : wear === 2 ? '#c8a56a4a' : '#c8a56a2a';
      if (show) {
        if (x < -unit || x > width+unit || y < -unit || y > height+unit) continue;
        ctx.beginPath(); ctx.ellipse(x,y,spread*.54,spread*.36,(tile%9-4)*.12,0,Math.PI*2);ctx.fill();
        if (unit>=28*ratio) for (const side of [-1,1]) {
          ctx.fillStyle = '#64432659';
          ctx.beginPath();ctx.ellipse(x+side*unit*.049,y+side*unit*.04,unit*.025,unit*.048,side*.25,0,Math.PI*2);ctx.fill();
        }
      } else ctx.fillRect(x - spread / 2, y - spread / 2, spread, spread);
    }
    if (detailed && this.#terrain) {
      // Reuse detailed zoom levels throughout wheel and pinch motion.
      const levels=this.#steps.filter(step=>step>=18 && step<=view.scale+1e-6);
      const resolution=(levels.at(-1)??18)*ratio;
      this.#chunks.draw(ctx,world,this.#terrain,built,env,this.#left,this.#top,unit,resolution);
      for(let y=y0;y<Math.min(size,y1+1);y++) for(let x=x0;x<x1;x++) {
        const tile=y*size+x;
        if(built.has(tile)) continue;
        if(this.#terrain[tile]) {
          if(world.wildlife?.[tile] && world.biome) {
            const [x,y]=at(tile);
            wildlife(ctx,world.biome[tile],x-unit*.18,y+unit*.07,unit*.86,tile);
          }
        }
        // Classic maps blend the beach into the first ocean cell.
        else if(size===MASSIVE || !neighbors(tile,size).some(n=>this.#terrain![n])) water.push([...at(tile),tile]);
      }
    }
    if (show && unit>=18*ratio) for (const [tile] of world.game) {
      if(built.has(tile)) continue;
      if (tile < y0*size || tile >= y1*size || tile%size < x0 || tile%size >= x1) continue;
      const [x, y] = at(tile);
      if (tile%5===0) {
        ctx.save();ctx.translate(x-unit*.27,y-unit*.21);ctx.scale(unit/65,unit/65);
        ctx.fillStyle='#584331';ctx.beginPath();ctx.ellipse(0,0,7,4,0,0,Math.PI*2);ctx.fill();
        circle(5,-4,3.6,'#99613b');circle(6,-5,.9,'#251e1c');circle(-6,-1,2.2,'#f6e4cb');
        ctx.fillStyle='#75492f';ctx.fillRect(3,-11,2,6);ctx.fillRect(6,-12,2,6);ctx.restore();
      }
    }
    const smoke=drawSettlements(ctx,world,at,unit,env);
    if (natural && this.effects && figures) {
      // Keep coastlines legible on the atlas, fading into local lighting as we approach.
      const light = size === MASSIVE && !this.scenic ? Math.min(1, .18 + view.scale / 6) : 1;
      lightMap(ctx, light === 1 ? env : { ...env, darkness: env.darkness * light, warmth: env.warmth * light }, world, at, unit);
    }
    function circle(x: number, y: number, radius: number, fill: string) {
      ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(x, y, radius, 0, 2 * Math.PI); ctx.fill();
    }
    if (!show && !planetary) for (const path of trails.values()) {
      for (const [index, tile] of path.entries()) {
        const [x, y] = at(tile);
        if(x < -2 || y < -2 || x > width+2 || y > height+2) continue;
        circle(x, y, 1.3, index === path.length - 1 ? '#ffc67a44' : '#ffc67a1e');
      }
    }
    if (!show && !(planetary && layer==='people' && !this.scenic)) for (const person of world.people) {
      if (person.death) continue;
      const [x, y] = at(person.tile);
      if(x < -7 || y < -7 || x > width+7 || y > height+7) continue;
      const fill = layer === 'generations' ? generationColors[(person.generation - 1) % generationColors.length] : layer === 'faiths'
        ? (person.religion === null ? '#8f9a92' : faithColors[(person.religion - 1) % faithColors.length])
        : person.sick ? '#c9f27f' : layer === 'people' ? '#ffda73' : '#fff0d2';
      const r = layer === 'lands' ? 1.5 : zoom === 'whole' ? Math.max(2.6, Math.min(4.5,unit*.73)) : 5;
      circle(x, y, r + 1.4, '#192125'); circle(x, y, r, fill);
    }
    if (layer === 'bonds' && subject) {
      ctx.save();
      ctx.fillStyle = '#0b192993'; ctx.fillRect(0, 0, width, height);
      const [x, y] = at(subject.tile);
      for (const bond of subject.social.bonds) {
        const other = world.people[bond.id - 1];
        if (other.death) continue;
        const [tx, ty] = at(other.tile);
        ctx.strokeStyle = bondColor(bond.trust);
        ctx.lineWidth = Math.abs(bond.trust) >= 25 ? 3 : 1.5;
        ctx.setLineDash(bond.trust <= -25 ? [6, 4] : []);
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(tx, ty); ctx.stroke();
        circle(tx, ty, 7, '#132429'); circle(tx, ty, 5, ctx.strokeStyle);
      }
      circle(x, y, 6, '#ffca64'); ctx.restore();
    }
    if(this.planting && this.#terrain) {
      for(const tile of fieldOptions(this.#terrain,size,world.villages,world.shelters)) {
        const [x,y]=at(tile);
        if(x < -unit || x>width+unit || y < -unit || y>height+unit) continue;
        if(unit<12) { circle(x,y,unit*.58,'#96ff93');continue; }
        ctx.fillStyle='#58a63e66';ctx.strokeStyle='#e1ff9e';ctx.lineWidth=ratio*1.5;
        const d=unit*.43;
        ctx.fillRect(x-d,y-d,d*2,d*2);ctx.strokeRect(x-d,y-d,d*2,d*2);
        circle(x,y,unit*.14,'#154c34');
        ctx.fillStyle='#f0ffd6';ctx.fillRect(x-unit*.08,y-unit*.015,unit*.16,unit*.03);
        ctx.fillRect(x-unit*.015,y-unit*.08,unit*.03,unit*.16);
      }
    }
    if (this.planet.guide.active && world.deposit && world.biome && layer==='people' && !this.scenic && unit>=ratio*2) {
      ctx.save();
      for(let y=y0;y<y1;y++) for(let x=x0;x<x1;x++) {
        const tile=y*size+x;
        if(!world.deposit[tile]) continue;
        const [u,v]=at(tile);
        const color=accents[world.biome[tile]];
        if(unit<ratio*18) {
          circle(u,v,ratio*2.9,'#172533');
          circle(u,v,ratio*1.8,color);
        } else {
          const r=unit*.36;
          ctx.strokeStyle=color;ctx.lineWidth=ratio*1.35;ctx.fillStyle=color+'24';
          ctx.beginPath();ctx.roundRect(u-r,v-r,2*r,2*r,r*.4);ctx.fill();ctx.stroke();
        }
      }
      ctx.restore();
    }
    if(natural && !show) {
      for(const v of world.villages??[]) {
        const trip=v.boat?.yard?.voyage;
        if(trip && (watch?.voyage===trip || (!watch && trip.phase!=='arrived'))) drawCourse(ctx,trip,size,at,ratio);
      }
    }
    this.planet.draw(ctx,at,unit,ratio,layer==='people' && !this.scenic);
    if(!show && natural) fleet(ctx,world,at,unit,ratio,this.crowd,0,false);
    const labels = this.#labels;
    labels.length=0;
    const settlements=(world.villages??[]).map(v=>({tile:v.center,name:v.name,law:''}));
    if (layer === 'lands' || (layer==='people' && zoom==='whole' && size!==MASSIVE)) for (const government of
      [...settlements,...world.governments.filter(g=>!settlements.some(s=>s.tile===g.tile))]) {
      const [x, y] = at(government.tile);
      ctx.strokeStyle = government.law === 'provision' ? '#a8e6a1' : '#f0d48a'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, y - .5, 9, 0, Math.PI * 2); ctx.stroke();
      // The settlement's name sits beside its ring, so a glance at the map says who lives where.
      if (x < 0 || y < 0 || x > width || y > height) continue;
      ctx.font = '700 '+13*ratio+'px DM, sans-serif';
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      const length = ctx.measureText(government.name).width;
      const left = x + length + 16 < width ? x + 13 : x - length - 13;
      const right = left + length;
      if (labels.some(box => Math.abs(box.y - y) < 18*ratio && box.left < right + 6 && box.right > left - 6)) continue;
      labels.push({ left:Math.min(x-10,left), right:Math.max(x+10,right), y, tile:government.tile });
      ctx.lineWidth = 4*ratio; ctx.strokeStyle = '#0b1618ee'; ctx.strokeText(government.name, left, y - .5);
      ctx.fillStyle = '#f4e7c9'; ctx.fillText(government.name, left, y - .5);
    }
    const controlled = world.god?.controlled;
    if (controlled) {
      const [x,y] = at(world.people[controlled-1].tile);
      ctx.save();
      if (this.route.length) {
        ctx.strokeStyle = '#ffdc75'; ctx.lineWidth = 2.5; ctx.setLineDash([5,4]);
        ctx.beginPath(); ctx.moveTo(x,y);
        for (const step of this.route) ctx.lineTo(...at(step));
        ctx.stroke(); ctx.setLineDash([]);
        circle(...at(this.route[this.route.length-1]), 5, '#ffe196');
      }
      if (!show) {
      ctx.strokeStyle = '#fff1ae';
      ctx.fillStyle = '#f6c161';
      ctx.shadowColor = '#261600'; ctx.shadowBlur = 5;
      ctx.beginPath();
      ctx.moveTo(x-10,y-27); ctx.lineTo(x-5,y-22); ctx.lineTo(x,y-30);
      ctx.lineTo(x+5,y-22); ctx.lineTo(x+10,y-27); ctx.lineTo(x+7,y-16); ctx.lineTo(x-7,y-16);
      ctx.closePath(); ctx.fill(); ctx.stroke(); } ctx.restore();
    }
    if (figures && (show || animateWeather || this.moments.active)) {
      const rainCenters=storms.map(s=>at(s.tile));
      const paint = figures.getContext('2d')!;
      this.#paint = time => {
        this.crowd.sync(world,time,this.reduced);
        paint.clearRect(0,0,width,height);
        const clock=this.reduced || world.viewing!==null ? 0 : time/1000;
        if(show && this.effects) smoke(paint,clock);
        if(animateWeather) atmosphere(paint,clock,env,ratio,unit,water,rainCenters,natural);
        if(show) fleet(paint,world,at,unit,ratio,this.crowd,clock,!this.scenic);
        this.moments.draw(paint,time,at,unit,ratio);
        if(!show && !animateWeather && !this.moments.active) {this.#paint=undefined;figures.hidden=true;}
        if(show) this.crowd.paint(paint,world,at,unit,ratio,following,clock,this.names,this.scenic);
      };
      this.#paint(now);
    }
    if (focus !== null && (subject || !built.has(focus)) && (!show || !subject || subject.death)) {
      const [x, y] = at(focus);
      ctx.strokeStyle = subject ? '#fff5c9' : '#ffffff'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(x, y, 10, 0, Math.PI * 2); ctx.stroke();
      if (subject?.death) circle(x, y, 3.5, '#c0ada9');
    }
    // Looking back through the log dims the whole map, so a past day never reads as today.
    if (world.viewing !== null) { ctx.fillStyle = '#2a1a3a55'; ctx.fillRect(0, 0, width, height); }
  }

  describe(tile: number, world: Snapshot) {
    const zone=ecosystems[world.biome?.[tile]??0];
    const kind=this.#terrain?.[tile]??0;
    const terrain = zone?.habitats[kind-1] ?? ['Ocean', 'Coast', 'Plains', 'Forest', 'Highland'][kind];
    const town = world.governments[world.claims[tile] - 1];
    const v=villageAt(world,tile);
    const yard=v?.boat?.yard;
    if(yard?.voyage?.tile===tile) return yard.vessel!.name+' · '+yard.voyage.crew.length+' aboard · '+yard.voyage.region;
    if(yard && tile===yard.berth) return yard.vessel && !yard.voyage ? yard.vessel.name+' · Moored · '+yard.vessel.capacity+' seats' : v!.name+' · Shipyard';
    const farm=v?.farms.find(f=>f.tile===tile);
    const site=world.shelters.find(s=>s.tile===tile);
    const detail=farm ? 'Field · '+CROP_STAGES[farm.growth] : site ? site.completed===null ?
      ['Site','Foundation','Timber frame','Rafters'][site.wood]+' · '+site.wood+'/4 wood' :
      v?.center===tile?'Founding house':'Cottage' : v?'Road':town?.name;
    const region=this.planet.name(tile);
    if(region && !this.#terrain?.[tile]) return region+' · Open water';
    if(zone) {
      const goods = world.deposit?.[tile] ? zone.material+' '+world.deposit[tile] : '';
      const herd = world.wildlife?.[tile];
      return [region,detail,terrain,goods,herd?zone.animal+' '+herd:'',
        zone.food+' '+world.food.stock[tile], 'Water '+world.water.stock[tile],
        world.wood[tile]?zone.tree+' '+world.wood[tile]:''].filter(Boolean).join(' · ');
    }
    return [region,detail, terrain, (tile % world.size) + ', ' + Math.floor(tile / world.size),
      'Food ' + world.food.stock[tile], 'Water ' + world.water.stock[tile]].filter(Boolean).join(' · ');
  }

  findTile(event: MouseEvent, includeOcean = false): number | null {
    const bounds = this.canvas.getBoundingClientRect(), scale = bounds.width / this.#visible;
    if (!scale) return null;
    const x = Math.floor((event.clientX - bounds.left) / scale + this.#left);
    const y = Math.floor((event.clientY - bounds.top) / scale + this.#top);
    if (x < 0 || y < 0 || x >= this.#size || y >= this.#size) return null;
    const tile = y * this.#size + x;
    return !includeOcean && this.#terrain && !this.#terrain[tile] ? null : tile;
  }

  findPerson(event: MouseEvent, world: Snapshot): number | null {
    const bounds = this.canvas.getBoundingClientRect(), scale = bounds.width / this.#visible;
    if (!scale) return null;
    if (this.showingPeople) return this.crowd.pick((event.clientX-bounds.left)*this.#ratio,(event.clientY-bounds.top)*this.#ratio);
    let id: number | null = null, distance = 14 * 14;
    for (const person of world.people) {
      if (person.death) continue;
      const x = (person.tile % this.#size - this.#left + .5) * scale;
      const y = (Math.floor(person.tile / this.#size) - this.#top + .5) * scale;
      if (x < 0 || y < 0 || x > bounds.width || y > bounds.height) continue;
      const sq = (event.clientX - bounds.left - x) ** 2 + (event.clientY - bounds.top - y) ** 2;
      if (sq < distance) { id = person.id; distance = sq; }
    }
    return id;
  }
}
