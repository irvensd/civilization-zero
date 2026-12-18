import { sailStep } from '../../packages/sim-core/voyages.ts';
import type { Voyage } from '../../packages/sim-core/voyages.ts';
import { ageAt, HOURS_PER_YEAR } from '../../packages/sim-core/model.ts';
import { mix32 } from '../../packages/sim-core/random.ts';
import type { PersonView } from './protocol.ts';

const coats = [
  ['#237487','#68d3ca'], ['#bc502c','#ff9a5b'], ['#654187','#c690dc'], ['#3463a6','#8cc8ff'],
  ['#b92c52','#ff8796'], ['#267050','#87d77b'], ['#b77821','#ffda64'], ['#423e6e','#918edc'],
];
const skin = ['#ffcd9c','#eaa06c','#af603e','#85432d','#f2b580','#cc8253'];
const hair = ['#30212a','#482b20','#773e26','#b74d26','#e4a446','#2b2321','#55332e','#643721'];
const ink = '#261b21';
const tau = Math.PI*2;

export function appearance(seed: number, a: Pick<PersonView,'id'|'born'|'initialAge'|'sex'>, tick: number) {
  const code = mix32(seed ^ Math.imul(a.id, 0x59055a3d));
  const years = Math.floor(ageAt(a,tick)/HOURS_PER_YEAR);
  return { skin: skin[code%skin.length], hair: years >= 60 ? '#c4bbb1' : hair[(code>>>8)%hair.length],
    coat: coats[(code>>>12)%coats.length], style: (code>>>17)%5, phase: (code>>>23)*.23,
    beard: a.sex === 'male' && years >= 20 && (code & 4) !== 0,
    height: years < 3 ? .52 : years < 10 ? .68 : years < 16 ? .84 : years >= 65 ? .94 : 1 };
}

export function activity(a: PersonView, controlled = false): string {
  if (a.death) return 'Deceased';
  const d = a.decision;
  if (!d || d.kind === 'wait') return controlled ? 'Awaiting orders' : a.sick ? 'Feeling ill' : 'Idle';
  if (d.outcome === 'unavailable') return 'Waiting';
  if(d.reason==='outpost') return 'Building an outpost';
  if(d.reason==='sailing') return 'Aboard';
  if(d.reason==='embark') return 'Heading to ship';
  if(d.reason==='landfall') return 'Stepping ashore';
  if(d.reason==='shipyard') return d.kind==='build'?'Shipbuilding':'Heading to dock';
  if(d.reason==='boatbuilding') return d.kind==='build'?'Delivered timber':a.wood?'Carrying boat timber':'Seeking timber';
  if (d.kind === 'consume') return d.resource === 'water' ? 'Drinking' : 'Eating';
  if (d.kind === 'gather') return d.resource === 'water' ? 'Fetching water' : 'Foraging';
  return { extract:'Gathering materials', 'collect-wood':'Gathering wood', build:'Building', rest:'Resting', move:'Walking', attack:'Fighting',
    trade:'Trading', share:'Sharing', steal:'Stealing', stock:'Stocking stall', withdraw:'Taking supplies' }[d.kind];
}

// A little articulated figure. Coordinates are relative to the ground beneath the two boots.
export function human(ctx: CanvasRenderingContext2D, a: PersonView, look: ReturnType<typeof appearance>,
  x: number, y: number, height: number, face: number, clock: number, moving: boolean, portrait = false) {
  const { skin, hair, style, coat:[base,bright], phase, beard } = look;
  const d = !portrait && a.decision?.outcome === 'applied' ? a.decision : null;
  const kind = d?.kind;
  const rest = kind === 'rest', work = kind === 'extract' || kind === 'gather' || kind === 'collect-wood' || kind === 'build';
  const gesture = kind === 'trade' || kind === 'share' || kind === 'attack' || kind === 'withdraw' || kind === 'steal' || kind === 'stock';
  const t = clock + phase, swing = moving ? Math.sin(17*t) : 0;
  const reach = (1-Math.cos(t*10))/2;
  const bob = rest ? 5 : work ? 2.5*reach : -.45*Math.sin(3*t) - 1.6*Math.abs(swing);
  ctx.save();
  ctx.translate(x,y);
  ctx.scale(face*height/42,height/42);
  ctx.lineJoin='round'; ctx.lineCap='round';
  function oval(x:number,y:number,w:number,h:number,color:string,edge=false) {
    ctx.beginPath(); ctx.ellipse(x,y,w,h,0,0,tau); ctx.fillStyle=color; ctx.fill();
    if (edge) {ctx.strokeStyle=ink;ctx.lineWidth=1.35;ctx.stroke();}
  }
  function line(x:number,y:number,u:number,v:number,width:number,color:string) {
    ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(u,v);ctx.lineWidth=width;ctx.strokeStyle=color;ctx.stroke();
  }
  function shape(color:string, points:number[], edge=true) {
    ctx.beginPath();ctx.moveTo(points[0],points[1]);
    for (let i=2;i<points.length;i+=2) ctx.lineTo(points[i],points[i+1]);
    ctx.closePath();ctx.fillStyle=color;ctx.fill();
    if(edge){ctx.lineWidth=1.4;ctx.strokeStyle=ink;ctx.stroke();}
  }
  oval(0,-.5,13,3.6,'#18192552');
  oval(0,-1,9,2,'#17161a60');
  // Stride alternates a planted foot with a raised knee and counter-swinging arm.
  for (const side of [-1,1]) {
    const step = swing*side, knee = side*3.2+step*4, heel = rest ? side*4+4 : side*3.2+step*6;
    const lift = moving ? Math.max(0,side*Math.cos(17*t))*3.6 : 0;
    line(side*3,-11+bob,knee,-6-lift,5.4,ink);
    line(knee,-6-lift,heel,-2-lift,4.5,'#43303a');
    oval(heel+.7,-2-lift,3.4,1.95,'#70452d',true);
    line(heel-.5,-3-lift,heel+1,-3-lift,1,'#bc8650');
  }
  ctx.translate(work ? reach*2 : 0,bob);
  if (work) ctx.rotate(.14*reach);
  if (style === 0 || style === 3) oval(-2,-26,10.5,12,hair,true);
  if (a.wood && !portrait) {
    line(-12,-12,-9,-26,6,ink);line(-12,-12,-9,-26,4.1,'#a9673c');oval(-9,-26,2.2,1.5,'#ffce86');
  } else if (a.food || a.water) {
    oval(-7,-15,4,6,'#86512f',true);line(-10,-16,-7,-16,2,'#c58c51');
  }
  const handY = work ? -12+6*reach : gesture ? -17-4*reach : -10+Math.abs(swing);
  const handX = work || gesture ? 12 : 8-4*swing;
  line(4,-18,handX,handY,6,ink);line(4,-18,handX,handY,4,base);oval(handX,handY,2.3,2.4,skin,true);
  // A flared tunic, belt, sash and brass clasp.
  shape(base,[-6,-20,6,-20,8,-8,4,-6,-8,-7]);
  shape(bright,[-5,-19,4,-19,5,-9,-3,-9,-2,-14],false);
  line(-5,-19,5,-11,2.3,'#603f31');line(-6,-11,6,-11,2.6,'#52302a');
  oval(2,-11,1.5,1.3,'#ffda75');
  shape('#ffdb83',[-7,-21,7,-21,4,-17,0,-15,-6,-18]);
  // Face and hair are separate from the torso so the head can turn and nod.
  ctx.save();ctx.translate(0,rest ? 1 : .45*Math.sin(t*2));ctx.rotate(rest ? .22 : -.04+.04*swing);
  oval(-.6,-30.5,10.6,10.6,hair,true);
  if (style === 0) { oval(-6,-40,5.1,4.4,hair,true); line(-9,-37,-4,-39,2,bright); }
  if (style === 3) { oval(-10,-30,4,6,hair,true); oval(-10,-25,3.1,3.6,hair,true); }
  oval(1,-28,9.6,8.5,skin,true);
  oval(-8.4,-27,2.5,2.9,skin,true);
  if (beard) shape(hair,[-7,-27,-3,-23,6,-23,10,-26,8,-20,3,-18,-5,-20],false);
  if (style === 1) {
    for(let i=0;i<6;i++) oval(-8+i*3.3,-34-Math.sin(i*.6)*4,3.6,4,hair);
  } else {
    shape(hair,[-10,-31,-9,-36,-5,-40,3,-40,9,-36,11,-31,5,-33,3,-31,1,-34,-4,-30,-6,-28,-6,-32,-9,-28],false);
    line(-6,-36,-1,-38,1.9,'#fff4c83b');
  }
  if (style === 2) {
    line(-9,-34,9,-34,3.2,base); line(-6,-35,8,-35,1,bright);
    shape('#fbe6af',[-8,-33,-12,-41,-9,-40,-6,-34],false);
  }
  if (style === 4) {
    shape(base,[-10,-35,-9,-39,-4,-42,5,-42,10,-36,10,-33]);
    line(-10,-34,10,-34,3.2,bright);
  }
  for (const eye of [-1.3,6.4]) {
    if (rest || (t%3.9)<.11) line(eye-1,-27,eye+1,-27,1.25,ink);
    else { oval(eye,-27.7,1.25,1.95,ink);oval(eye+.32,-28.5,.44,.55,'#fff'); }
    oval(eye-1,-25,1.7,.78,'#f3605f70');
  }
  line(1.6,-23.5,3.4,-23.5,1,ink);
  ctx.restore();
  const eat = kind === 'consume';
  const px = eat ? 2 : work ? 5+reach*4 : -7+swing*5, py = eat ? -18-4*reach : work ? -9+4*reach : -10;
  line(-6,-17,px,py,6.2,ink);line(-6,-17,px,py,4,bright);oval(px,py,2.35,2.45,skin,true);
  if (kind === 'extract' || kind === 'collect-wood' || kind === 'build') {
    line(7,handY,16,handY-5,4.8,ink);line(7,handY,16,handY-5,3.4,'#ae6b37');oval(16,handY-5,1.6,2,'#ffce93');
  } else if (eat || kind === 'gather' || gesture && kind !== 'attack') {
    const water = d?.resource === 'water', u = eat ? px+2 : handX+2, v = eat ? py-1 : handY-2;
    oval(u,v,3,3.3,water ? '#55cffa' : '#ef593c',true);
    line(u-1,v-1,u,v-2,1,'#ffffffbb');
    if (!water) oval(u+1,v-3.6,1.8,1,'#92de68');
  }
  if (work || gesture) for(let i=0;i<3;i++) {
    const p = (t*1.8+i/3)%1;
    oval(11+i*3,handY-p*12,1.5*(1-p),1.5*(1-p),'#fff4ac');
  }
  if (a.sick || rest) {
    ctx.scale(face,1);ctx.font='bold 11px DM,sans-serif';ctx.textAlign='center';ctx.fillStyle=a.sick?'#dfff82':'#fff';
    ctx.strokeStyle=ink;ctx.lineWidth=2.2;
    const mark = a.sick ? '+' : 'z', h = -37+Math.sin(4*t)*2;
    ctx.strokeText(mark,15,h);ctx.fillText(mark,15,h);
  }
  ctx.restore();
}

type Point = readonly [number, number];
type PickTarget = {id:number; x:number; y:number; radius:number; halfWidth?:number};
type World = import('./protocol.ts').Snapshot;
export class Crowd {
  #last?: World;
  #since = 0;
  #legs=new Map<Voyage,number[]>();
  #aboard=new Map<number,Voyage>();
  #from = new Map<number,number>();
  #faces = new Map<number,number>();
  #hits: PickTarget[] = [];
  #layout=new Map<number,{offset:number;scale:number;door:number}>();
  #previous=new Map<number,{offset:number;scale:number;door:number}>();
  #people:PersonView[]=[];
  #looks=new Map<number,ReturnType<typeof appearance>>();
  moving(id:number|null) {return id!==null && this.travelling && (this.#from.has(id) || this.#aboard.has(id));}
  sailing(trip:Voyage) {return this.travelling && this.#legs.has(trip);}
  shipPoint(trip:Voyage,at:(t:number)=>Point):Point {
    const leg=this.#legs.get(trip);
    if(!leg || !this.travelling) return at(trip.tile);
    const phase=this.#progress*(leg.length-1), i=Math.floor(phase);
    const a=at(leg[i]),b=at(leg[i+1]);
    return [a[0]+(b[0]-a[0])*(phase-i),a[1]+(b[1]-a[1])*(phase-i)];
  }
  duration = 400;
  #progress = 1;
  get travelling() { return this.#progress < 1; }
  sync(world: World, time: number, reduced: boolean) {
    if (this.#last !== world) {
      const old = this.#last;
      this.#last = world;
      this.#since = time;
      this.#previous=this.#layout;
      this.#layout=new Map();
      this.#people=world.people.filter(a=>!a.death);
      this.#looks.clear();
      const buildings=new Set(world.shelters?.map(s=>s.tile));
      const groups=new Map<number,number>(), seen=new Map<number,number>();
      for(const a of this.#people) groups.set(a.tile,(groups.get(a.tile)??0)+1);
      for(const a of this.#people) {
        const n=groups.get(a.tile)!,index=seen.get(a.tile)??0;
        seen.set(a.tile,index+1);
        const door=buildings.has(a.tile);
        this.#layout.set(a.id,{offset:n>1?(index/(n-1)-.5)*.78:0,
          scale:(door?.76:1)*(n>1?.79:1),door:door?.29:0});
      }
      this.#from.clear();
      this.#legs.clear();
      this.#aboard.clear();
      for(const v of world.villages??[]) {
        const trip=v.boat?.yard?.voyage;
        if(!trip) continue;
        for(const [i,id] of trip.crew.entries()) {
          this.#aboard.set(id,trip);
          this.#layout.set(id,{offset:[-.50,.50,-.19,.19][i],scale:.40,door:.045});
        }
        if(!old || reduced || world.fresh || world.viewing!==null || old.viewing!==null || world.summary.tick!==old.summary.tick+1) continue;
        const prev=old.villages?.find(x=>x.center===v.center)?.boat?.yard?.voyage;
        if(!prev || prev.step>=trip.step) continue;
        const leg=[prev.tile];
        for(let j=prev.step;j<trip.step;j++) leg.push(sailStep(leg.at(-1)!,trip.course[j],world.size));
        this.#legs.set(trip,leg);
      }
      if (world.fresh) this.#faces.clear();
      if (old && !reduced && !world.fresh && world.viewing === null && old.viewing === null && world.summary.tick === old.summary.tick+1) {
        for (const a of world.people) {
          const prev = old.people[a.id-1];
          if (!prev || a.death || prev.tile === a.tile) continue;
          const dx = a.tile%world.size - prev.tile%world.size;
          const dy=Math.floor(a.tile/world.size)-Math.floor(prev.tile/world.size);
          if(Math.abs(dx)+Math.abs(dy)!==1 || prev.death) continue;
          if (dx) this.#faces.set(a.id, Math.sign(dx));
          this.#from.set(a.id,prev.tile);
        }
      }
    }
    const p = reduced || (!this.#from.size && !this.#legs.size) ? 1 : Math.max(0, Math.min(1, (time-this.#since)/this.duration));
    this.#progress = p*p*(3-2*p);
  }

  position(a: PersonView, at: (tile:number)=>Point): Point {
    const ship=this.#aboard.get(a.id);
    if(ship && this.#legs.has(ship)) return this.shipPoint(ship,at);
    const old = this.#from.get(a.id);
    const target = at(a.tile);
    if (old === undefined || !this.travelling) return target;
    const start = at(old);
    return [start[0]+(target[0]-start[0])*this.#progress, start[1]+(target[1]-start[1])*this.#progress];
  }

  pick(x: number,y: number) {
    let id: number|null = null, best = 1;
    for (const hit of this.#hits) {
      if (hit.halfWidth && Math.abs(x-hit.x)<=hit.halfWidth && Math.abs(y-hit.y)<=hit.radius) return hit.id;
      const d = ((x-hit.x)**2+(y-hit.y)**2)/(hit.radius**2);
      if (d<=best) { best=d; id=hit.id; }
    }
    return id;
  }

  paint(ctx: CanvasRenderingContext2D, world: World, at:(tile:number)=>Point, unit:number, ratio:number,
    selected:number|null, clock:number, names:boolean, scenic=false) {
    this.#hits = [];
    const size = Math.min(62*ratio, Math.max(14*ratio,unit*.84));
    const actors = [];
    for (const a of this.#people) {
      const [cx,cy] = this.position(a,at);
      if (cx < -size || cy < -size || cx > ctx.canvas.width+size || cy > ctx.canvas.height+size) continue;
      const focus = a.id === selected, crown = a.id === world.god?.controlled;
      let look=this.#looks.get(a.id);
      if(!look) {
        look=appearance(world.seed,a,world.summary.tick);
        this.#looks.set(a.id,look);
      }
      const layout=this.#layout.get(a.id)!;
      const last=this.#previous.get(a.id)??layout;
      const p=this.#progress;
      const h=size*look.height*(focus && !this.#aboard.has(a.id)?1:last.scale+(layout.scale-last.scale)*p);
      const x=cx+(last.offset+(layout.offset-last.offset)*p)*size;
      const y=cy+h*.43+(last.door+(layout.door-last.door)*p)*unit;
      actors.push({a,x,y,h,look,focus,crown,priority:focus?2:crown?1:0});
    }
    actors.sort((a,b)=>a.priority-b.priority || a.y-b.y);
    for (const {a,x,y,h,look,focus,crown} of actors) {
      if (focus || crown) {
        const pulse=1+.065*Math.sin(clock*4);
        ctx.beginPath();ctx.ellipse(x,y,h*.45*pulse,h*.15*pulse,0,0,tau);
        ctx.fillStyle='#ffcd5755';ctx.fill();ctx.strokeStyle='#fff2ad';ctx.lineWidth=2*ratio;ctx.stroke();
      }
      const face = this.#faces.get(a.id) ?? (a.id%2?1:-1);
      human(ctx,a,look,x,y,h,face,clock,this.travelling && this.#from.has(a.id));
      this.#hits.push({id:a.id,x,y:y-h*.48,radius:Math.max(h*.57,10*ratio)});
      if (crown) {
        ctx.save();ctx.translate(x,y-h-7*ratio);ctx.scale(ratio,ratio);
        ctx.beginPath();ctx.moveTo(-8,-7);ctx.lineTo(-4,-3);ctx.lineTo(0,-10);ctx.lineTo(4,-3);
        ctx.lineTo(8,-7);ctx.lineTo(6,0);ctx.lineTo(-6,0);ctx.closePath();
        ctx.fillStyle='#ffd36b';ctx.fill();ctx.lineWidth=1.3;ctx.strokeStyle='#603912';ctx.stroke();ctx.restore();
      }
    }

    if(scenic) return;
    const labels: {left:number;right:number;y:number}[] = [];
    for (const {a,x,y,h,priority,crown} of actors.reverse()) {
      if (!priority && (this.#aboard.has(a.id) || !names || unit<43*ratio)) continue;
      const active = activity(a,crown);
      const label = (priority ? a.name : a.name.split(' ')[0]).slice(0,26)
        + (priority || (active !== 'Idle' && active !== 'Walking' && unit>62*ratio) ? '  ·  '+active : '');
      ctx.font = (priority?'700 ':'600 ')+(priority?12:11)*ratio+'px DM, sans-serif';
      const w = ctx.measureText(label).width+16*ratio, left=x-w/2, right=x+w/2;
      const top = y-h-(crown?43:27)*ratio;
      if (!priority && (left<0 || right>ctx.canvas.width || top<0 ||
          labels.some(b=>left<b.right+3*ratio && right>b.left-3*ratio && Math.abs(top-b.y)<25*ratio) ||
          actors.some(b=>a!==b.a && b.x+b.h*.3>left && b.x-b.h*.3<right && b.y>top && b.y-b.h<top+21*ratio))) continue;
      labels.push({left,right,y:top});
      ctx.beginPath();ctx.roundRect(left,top,w,20*ratio,7*ratio);ctx.fillStyle=priority?'#081b2af5':'#0a1c23cf';ctx.fill();
      if(priority){ctx.strokeStyle='#ffce7a';ctx.lineWidth=ratio;ctx.stroke();}
      ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle=priority?'#ffdf9e':'#fff7df';
      ctx.fillText(label,x,top+10.6*ratio);
      this.#hits.push({id:a.id,x,y:top+10*ratio,radius:10*ratio,halfWidth:w/2});
    }
  }
}
