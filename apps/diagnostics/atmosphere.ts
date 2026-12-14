import { DIVINE_RADIUS } from '../../packages/sim-core/model.ts';
import { mix32 } from '../../packages/sim-core/random.ts';
import type { Environment } from './landscape.ts';
import type { Snapshot } from './protocol.ts';

type Context=CanvasRenderingContext2D;
type Point=readonly [number,number];
type Glint=readonly [number,number,number];
type Project=(tile:number)=>Point;
const tau=Math.PI*2;
const wrap=(n:number,span:number)=>n-Math.floor(n/span)*span;
const particles=Array.from({length:480},(_,i)=>{
  const a=mix32(i+213),b=mix32(i+777);
  return {x:a/4294967296,y:b/4294967296,z:(a%103)/103,phase:(b%351)*tau/351};
});

function halo(c:Context,x:number,y:number,r:number,color:string) {
  const g=c.createRadialGradient(x,y,0,x,y,r);
  g.addColorStop(0,color);g.addColorStop(1,color.slice(0,7)+'00');
  c.fillStyle=g;c.fillRect(x-r,y-r,r*2,r*2);
}

// Grade the land and buildings once per map redraw. Labels and controls stay outside this pass.
export function lightMap(c:Context,env:Environment,world:Snapshot,at:Project,u:number) {
  const {width:w,height:h}=c.canvas;
  const {darkness,weather,warmth,hour}=env;
  const morning=hour<12;
  c.save();
  if(weather!=='Clear') {
    c.fillStyle=weather==='Rain'?'#19385c57':weather==='Snow'?'#c9dffc42':'#35475d27';
    c.fillRect(0,0,w,h);
  }
  if(darkness) {
    const shade=c.createLinearGradient(0,0,0,h);
    shade.addColorStop(0,'#16296288');shade.addColorStop(1,'#090f35ba');
    c.globalAlpha=darkness;c.fillStyle=shade;c.fillRect(0,0,w,h);
    halo(c,w*.7,0,h*.9,'#6699f03e');
  }
  if(warmth) {
    c.globalAlpha=warmth*.82;
    const glow=c.createLinearGradient(morning?0:w,0,morning?w:0,h);
    glow.addColorStop(0,morning?'#ffce8799':'#ff8f6499');
    glow.addColorStop(.52,morning?'#ffc36a30':'#fa725832');
    glow.addColorStop(1,'#7132673d');
    c.fillStyle=glow;c.fillRect(0,0,w,h);
    c.globalCompositeOperation='screen';
    halo(c,morning?w*.19:w*.81,-h*.06,h*.67,'#ffce8d93');
    if(weather==='Clear') {
      c.translate(morning?w*.12:w*.88,-h*.14);
      c.scale(morning?1:-1,1);
      const ray=c.createLinearGradient(0,0,0,h*.9);
      ray.addColorStop(0,'#fff3b237');ray.addColorStop(1,'#ffdb8600');
      c.fillStyle=ray;
      for(const slope of [-.36,-.18,.14,.23,.58,.98]) {
        c.beginPath();c.moveTo(0,0);c.lineTo(h*slope,h);c.lineTo(h*(slope+.07),h);c.fill();
      }
    }
  }
  c.restore();
  if(darkness<.2) return;
  c.save();
  c.globalAlpha=Math.min(1,darkness*1.5);
  c.globalCompositeOperation='screen';
  for(const site of world.shelters) {
    if(site.completed===null) continue;
    const [x,y]=at(site.tile);
    if(x < -u || y < -u || x>w+u || y>h+u) continue;
    halo(c,x,y+u*.13,Math.max(6,u*.68),'#ff9624ac');
    c.fillStyle='#ffdc79';
    if(u<12) c.fillRect(x-1,y-1,2,2);
    else {
      const k=u/76;
      for(const dx of [-23,-2,12,20]) {
        c.fillRect(x+dx*k,y+k,5*k,4*k);
        c.fillRect(x+dx*k,y+6*k,5*k,3*k);
      }
      halo(c,x-u*.14,y+u*.26,u*.3,'#ffb5257a');
    }
  }
  c.restore();
}

export function showers(world:Snapshot) {
  return world.divine.filter(a=>a.power==='rain' && a.tick<=world.summary.tick && world.summary.tick-a.tick<3);
}

function rain(c:Context,t:number,wind:number,w:number,h:number,density:number) {
  c.lineCap='round';
  const count=Math.min(particles.length,Math.ceil(w*h*density));
  for(let i=0;i<count;i++) {
    const p=particles[i], speed=320+350*p.z;
    const x=wrap(p.x*w+t*speed*.19*wind,w+12)-6;
    const y=wrap(p.y*h+t*speed,h+24)-12;
    const length=7+12*p.z;
    c.strokeStyle='#d5f7ff';c.globalAlpha=.25+p.z*.42;c.lineWidth=.7+p.z*.8;
    c.beginPath();c.moveTo(x,y);c.lineTo(x+wind*.19*length,y+length);c.stroke();
    if(i%5) continue;
    const splash=wrap(t*1.7+p.phase,1);
    c.globalAlpha=(1-splash)*.65;
    c.beginPath();c.ellipse(p.x*w,p.y*h,1+splash*8,.5+splash*2.8,0,0,tau);c.stroke();
  }
  c.globalAlpha=1;
}

function air(c:Context,t:number,env:Environment,w:number,h:number,close:boolean) {
  const {season,weather,wind,darkness}=env;
  const snow=weather==='Snow', fireflies=season==='summer' && darkness>.25;
  const autumn=season==='autumn', petals=season==='spring';
  if(!snow && (!close || season==='winter')) return;
  const count=Math.min(snow?390:64,Math.ceil(w*h/(snow?2750:17500)));
  for(let i=0;i<count;i++) {
    const p=particles[i],s=p.z+.45;
    const flutter=Math.sin(t*1.6+p.phase);
    const x=wrap(w*p.x+t*wind*s*(fireflies?6:24)+flutter*14,w+22)-11;
    const y=wrap(h*p.y+(fireflies?20*Math.sin(p.phase+t*.7):t*(snow?46:17)*s),h+22)-11;
    c.globalAlpha=.35+.55*p.z;
    if(fireflies && !snow) {
      c.globalAlpha=(1+flutter)*.48;
      halo(c,x,y,12*s,'#e6ff5099');
      c.fillStyle='#ffff95';c.fillRect(x,y,2.4*s,2.4*s);
    } else {
      c.fillStyle=snow?'#faffff':autumn?(i%2?'#ff962e':'#ffc658'):petals?(i%2?'#ffc6d7':'#fff2e9'):'#fff6aa';
      const length=s*(snow?2.15:autumn?5:petals?3.4:1.4);
      c.beginPath();c.ellipse(x,y,length,length*(snow?1:.22+.38*Math.abs(flutter)),p.phase+t*.9,0,tau);c.fill();
    }
  }
  c.globalAlpha=1;
}

// Project surface glints from ocean tiles, so dragging the map keeps reflections on the water.
function glints(c:Context,t:number,env:Environment,water:Glint[],u:number) {
  c.fillStyle=env.darkness>.6?'#bedfff':env.warmth>.5?'#fff6c8':'#cdffff';
  for(let i=0;i<water.length;i++) {
    const [x,y,tile]=water[i];
    for(let j=0;j<4;j++) {
      const p=particles[(mix32(tile)+j)%particles.length];
      const flash=Math.max(0,Math.sin(t*1.7+p.phase));
      c.globalAlpha=flash*.78;
      const a=x+(p.x-.5)*u*.62-u*.1,b=y+(p.y-.5)*u*.77+Math.cos(t+p.phase)*2;
      c.fillRect(a,b,u*(.06+.24*flash),1.4);
      if(flash>.88) c.fillRect(a+3,b+3,u*.09,1);
    }
  }
  c.globalAlpha=1;
}

export function atmosphere(c:Context,t:number,env:Environment,ratio:number,unit:number,water:Glint[],storms:Point[],natural:boolean) {
  const w=c.canvas.width/ratio,h=c.canvas.height/ratio,u=unit/ratio;
  c.save();c.scale(ratio,ratio);
  if(natural) {
    if(env.weather!=='Rain') glints(c,t,env,water,u);
    if(env.weather!=='Clear') {
      for(let i=0;i<7;i++) {
        const p=particles[i],r=100+125*p.z;
        c.save();c.translate(wrap(p.x*w+t*env.wind*15,w+r*2)-r,h*p.y);
        c.scale(1,.55);
        halo(c,0,0,r,'#172f5b42');halo(c,-r*.25,-r*.47,r*.83,'#ffffff25');
        c.restore();
      }
    }
    if(env.weather==='Rain') rain(c,t,env.wind,w,h,.00049);
    else air(c,t,env,w,h,u>15);
  }
  for(const [x,y] of storms) {
    const r=(DIVINE_RADIUS+.5)*u;
    const left=Math.max(0,x/ratio-r),top=Math.max(0,y/ratio-r);
    const width=Math.min(w,x/ratio+r)-left,height=Math.min(h,y/ratio+r)-top;
    if(width<=0 || height<=0) continue;
    c.save();c.translate(left,top);
    c.beginPath();c.rect(0,0,width,height);c.clip();
    halo(c,x/ratio-left,y/ratio-top,r,'#4fafff63');
    rain(c,t,env.wind,width,height,.00095);
    c.restore();
  }
  c.restore();
}
