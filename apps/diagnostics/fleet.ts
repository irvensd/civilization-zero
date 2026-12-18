import type { Snapshot } from './protocol.ts';
import type { Crowd } from './humans.ts';
import type { Point } from './camera.ts';
import { sailStep } from '../../packages/sim-core/voyages.ts';
import type { Voyage } from '../../packages/sim-core/voyages.ts';

type Context=CanvasRenderingContext2D;
type Project=(tile:number)=>Point;

export function drawCourse(c:Context,trip:Voyage,size:number,at:Project,ratio:number) {
  c.save();
  c.beginPath();
  let tile=trip.start;
  c.moveTo(...at(tile));
  for(let i=0;i<trip.course.length;i++) {
    tile=sailStep(tile,trip.course[i],size);
    if(trip.course[i]!==trip.course[i+1]) c.lineTo(...at(tile));
  }
  c.strokeStyle='#123146b5';c.lineWidth=4*ratio;c.stroke();
  c.strokeStyle='#ffe29b';c.lineWidth=2*ratio;c.setLineDash([5*ratio,4*ratio]);c.stroke();
  c.setLineDash([]);
  c.beginPath();c.arc(...at(trip.destination),4*ratio,0,2*Math.PI);
  c.fillStyle='#ffcc65';c.fill();c.strokeStyle='#593422';c.stroke();
  c.restore();
}

export function fleet(c:Context,world:Snapshot,at:Project,unit:number,ratio:number,crowd:Crowd,clock:number,labels:boolean) {
  for(const v of world.villages??[]) {
    const yard=v.boat?.yard, trip=yard?.voyage;
    if(!trip || !yard?.vessel) continue;
    const [x,y]=crowd.shipPoint(trip,at);
    if(x< -200 || x>c.canvas.width+200 || y< -200 || y>c.canvas.height+200) continue;
    c.save();c.translate(x,y);
    if(unit<16*ratio) {
      c.scale(ratio,ratio);
      c.fillStyle='#063c52';c.strokeStyle='#8df7e9';c.lineWidth=1.5;
      c.beginPath();c.arc(0,0,9,0,2*Math.PI);c.fill();c.stroke();
      c.fillStyle='#ffda8b';c.fillRect(-5,3,10,2);
      c.fillStyle='#fff7da';c.beginPath();c.moveTo(-1,-6);c.lineTo(5,1);c.lineTo(-1,1);c.fill();
      c.restore();continue;
    }
    const scale=Math.min(76*ratio,unit)/76;
    const dir=trip.course[Math.max(0,trip.step-1)];
    const face=dir==='W'?-1:1;
    c.save();c.scale(scale,scale);
    const moving=trip.phase==='sailing';
    const path=(color:string,width:number,...p:number[])=>{
      c.beginPath();c.moveTo(p[0],p[1]);
      for(let i=2;i<p.length;i+=2)c.lineTo(p[i],p[i+1]);
      if(width) {c.strokeStyle=color;c.lineWidth=width;c.stroke();}
      else {c.fillStyle=color;c.fill();}
    };
    c.lineCap='round';c.lineJoin='round';
    // Spray and ripples trail the current heading, including north and south.
    if(moving) {
      c.save();c.rotate(dir==='N'?-Math.PI/2:dir==='S'?Math.PI/2:dir==='W'?Math.PI:0);
      for(let i=0;i<24;i++) {
        const t=(i/24+clock*1.4)%1;
        c.globalAlpha=.80*(1-t);
        const u=-26-t*89,w=(i%2?1:-1)*(10+t*27+Math.sin(i*17)*5);
        path('#e1fffa',1+i%3,u,w,u-7,w+1);
      }
      c.restore();
    }
    c.scale(face,1);
    c.translate(0,Math.sin(clock*3+v.center)*1.3);
    const ink='#351f26';
    path('#133c50aa',0,-49,13,-34,29,27,29,53,10,27,21,-31,21);
    path('#a3ffff',2,-51,16,-34,24,22,25,48,15);
    path(ink,3,0,8,0,-59);
    path('#ff7253',0,1,-60,23,-56+Math.sin(clock*5)*2,1,-51);
    path('#704124',1.6,-42,4,-1,-52,47,5);
    path('#75492b',0,-3,-52,-32,-29,-38,-10,-3,-14);
    path('#ffecb7',0,-4,-49,-30,-28,-35,-13,-4,-16);
    path('#fff9dc',0,2,-50,29,-35,39,-14,1,-12,6,-30);
    path('#24998e',0,3,-46,31,-31,34,-25,5,-38);
    path('#e7ab54',2,-36,-12,0,-15,38,-13);
    path(ink,0,-52,0,-30,6,23,6,53,-3,43,12,27,24,-31,24,-47,15);
    path('#973c23',0,-47,5,-29,10,24,9,46,2,34,16,25,21,-29,21,-43,13);
    path('#f7b556',3,-48,3,-32,8,24,8,49,0);
    path('#da7934',2,-39,14,-28,17,25,17,39,11);
    for(let i=-26;i<=28;i+=13)path('#ffe293',3,i,12,i+1,12);
    c.restore();
    if(labels && unit>=34*ratio && !trip.crew.includes(world.god?.controlled??-1)) {
      const text=yard.vessel.name+'  ·  '+trip.crew.length+'/'+yard.vessel.capacity;
      c.font='700 '+12*ratio+'px DM,sans-serif';
      const w=c.measureText(text).width+20*ratio;
      const top=trip.phase==='sailing'?-63*scale-25*ratio:35*scale;
      c.fillStyle='#072335ed';c.strokeStyle='#89e2d6';c.lineWidth=ratio;
      c.beginPath();c.roundRect(-w/2,top,w,21*ratio,8*ratio);c.fill();c.stroke();
      c.textAlign='center';c.textBaseline='middle';c.fillStyle='#e8fff8';c.fillText(text,0,top+11*ratio);
    }
    c.restore();
  }
}
