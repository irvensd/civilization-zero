import { ZONE } from '../../packages/sim-core/ecosystems.ts';

export const accents=['','#ffae79','#a2d2eb','#8adf93','#ffe8ac','#d1a6fa'];
type Context=CanvasRenderingContext2D;

function oval(c:Context,x:number,y:number,w:number,h:number,fill:string,tilt=0) {
  c.beginPath(); c.ellipse(x,y,w,h,tilt,0,Math.PI*2); c.fillStyle=fill; c.fill();
}
function shape(c:Context,fill:string,...points:number[]) {
  c.beginPath(); c.moveTo(points[0],points[1]);
  for(let i=2;i<points.length;i+=2) c.lineTo(points[i],points[i+1]);
  c.closePath();c.fillStyle=fill;c.fill();
}

// A shared set of small illustrations for the Atlas, the landscape and village projects.
export function material(c:Context, zone:number, x:number, y:number, size:number) {
  c.save(); c.translate(x,y); c.scale(size/40,size/40);
  oval(c,0,10,18,5,'#13182c68');
  if(zone===ZONE.rainforest) {
    shape(c,'#255637',-1,12,0,-14,2,12);
    for (const [u,v,r] of [[-7,3,.9],[7,4,-.7],[-6,-5,.6],[6,-3,-.8],[1,-10,.05]]) {
      oval(c,u,v,5,9,'#175239',-r);
      oval(c,u-1,v-2,4,8,'#45ab60',-r);
      oval(c,u-2,v-2,1.7,7,'#baf573',-r);
    }
    for(const u of [-5,0,5]) {oval(c,u,5,3.5,3.5,'#b03e68');oval(c,u-1,4,2.3,2.4,'#ff91a4');}
  } else if(zone===ZONE.woodland) {
    for (const [u,v] of [[0,-6],[-8,3],[7,5]]) {
      shape(c,'#8d412f',u-10,v-4,u+3,v-8,u+10,v-5,u+10,v+3,u-4,v+7,u-10,v+4);
      shape(c,'#c46039',u-4,v-1,u+10,v-5,u+10,v+2,u-4,v+5);
      shape(c,'#f09e6e',u-10,v-4,u+3,v-8,u+10,v-5,u-4,v-1);
      shape(c,'#ffd3a0',u-10,v-4,u+3,v-8,u+1,v-6,u-6,v-3);
    }
  } else {
    const [dark,mid,light,glint]=zone===ZONE.volcanic?['#241b3b','#514073','#967ac9','#e5c9ff']:
      zone===ZONE.desert?['#958587','#ded1b7','#fff3df','#fff']:['#38394b','#65768a','#a8beca','#f5d996'];
    for (const [u,v,tilt,h] of [[-9,8,-.47,19],[8,8,.48,22],[0,11,.03,30]]) {
      c.save();c.translate(u,v);c.rotate(tilt);
      const t=zone===ZONE.taiga?-h*.68:-h;
      shape(c,dark,-7,-1,-8,t*.6,0,t,7,t*.68,7,0,0,3);
      shape(c,mid,-6,-1,-7,t*.58,0,t,2,t*.56,0,1);
      shape(c,light,-7,t*.58,0,t,2,t*.56,-4,t*.4);
      shape(c,glint,-7,t*.58,0,t,-3,t*.63,-5,t*.42);
      if(zone===ZONE.taiga) shape(c,'#d87e47',-6,-5,-4,-9,-2,-6,5,-8,0,-4);
      c.restore();
    }
  }
  c.restore();
}

export function nativeTree(c:Context,zone:number,seed:number,fruit:boolean,winter:boolean,fall:boolean) {
  const dry=zone===ZONE.desert, wet=zone===ZONE.rainforest, ash=zone===ZONE.volcanic;
  const [base,mid,leaf,tip]=dry?['#474f26','#7e8b30','#aeb648','#e2d374']:
    wet?['#0b412d','#147b4c','#40a954','#94d959']:
    ash?['#203b3c','#426258','#659374','#a8b780']:
    fall?['#763a28','#c66127','#eb952c','#ffcf60']:['#294a27','#487c36','#79ac38','#badb64'];
  const h=wet?57:dry?36:ash?33:42;
  shape(c,'#482c28',-6,2,-2,-12,-4,-h,2,-h,3,-11,7,1);
  shape(c,'#97613c',-3,0,-2,-h,0,-h,1,-10);
  for (const side of [-1,1]) {
    shape(c,'#603a28',0,-h*.42,side*19,-h,side*16,-h,-1,-h*.61);
    if (wet) shape(c,'#512f25',0,-22,side*6,-4,side*14,2,side*3,0);
  }
  if(wet) {
    c.strokeStyle='#1c5e32';c.lineWidth=1.6;
    for(const u of [-18,13,18]) {
      c.beginPath();c.moveTo(u,-h);c.bezierCurveTo(u-3,-31,u+6,-28,u,-17);c.stroke();
      oval(c,u-1,-23,2,5,leaf,-.4);
    }
  }
  const lobes = dry ? [[-15,-h+6,18,7],[14,-h+4,18,7],[2,-h-2,23,9]]
    : ash ? [[-6,-15,14,9],[8,-22,13,10],[1,-h,10,13]]
    : [[-14,-h+9,14,15],[14,-h+8,15,15],[0,-h-4,19,17],[1,-h+12,14,12]];
  for (const [x,y,w,b] of lobes) {
    oval(c,x,y,w,b,base);oval(c,x-1,y-2,w*.97,b*.88,mid);
    oval(c,x-3,y-b*.36,w*.79,b*.64,winter?'#c4d9db':leaf);
    for(let i=0;i<4;i++) {
      const u=x-w*.73+i*w*.38,v=y-b*(.68+Math.sin(i)*.24);
      oval(c,u,v,w*.24,b*.27,winter?'#f8ffff':tip);
    }
    if (fruit && (seed+x)%3) {
      for (const side of [-1,1]) {
        oval(c,x+side*4,y+1,2.8,wet?4:2.7,wet?'#ffc341':dry?'#c06335':ash?'#ad75da':'#ec5240');
        oval(c,x+side*4-1,y,1,1.3,'#fff0ac');
      }
    }
  }
}

export function wildlife(c:Context,zone:number,x:number,y:number,size:number,seed:number) {
  const tapir=zone===ZONE.rainforest, moose=zone===ZONE.taiga;
  const fur=['','#ac623e','#593932','#454350','#da974a','#82624c'][zone];
  c.save();c.translate(x,y);c.scale((seed%2?1:-1)*size/35,size/35);
  oval(c,0,5,12,3,'#1421235e');
  for (const u of [-7,-4,3,6]) {
    c.fillStyle='#3f2a26';c.fillRect(u,-2,2,8);
  }
  oval(c,-1,-3,10,moose?7:5,fur);
  oval(c,-10,-3,2,3,'#f8d9a8');
  if(tapir) {
    oval(c,-3,-3,4.5,5,'#e3ddd8');
    oval(c,7,-4,5,4,fur);
    shape(c,fur,10,-6,15,1,11,0,7,-4);
    oval(c,6,-8,2,2.5,'#282439');
  } else {
    oval(c,6,-8,3.5,7,fur,.4);oval(c,10,-13,5,3.6,fur);
    oval(c,13,-12,3,2,'#f7d6a2');
    oval(c,6,-16,1.5,3,fur,-.8);
    if(zone===ZONE.woodland) for(const u of [-6,-2,1]) oval(c,u,-5,1,.8,'#fff5cf');
    const curl=zone===ZONE.volcanic?10:4;
    c.strokeStyle=moose?'#e7bd80':'#473428';c.lineWidth=moose?3:1.6;c.lineCap='round';
    for (const u of [7,11]) {
      c.beginPath();c.moveTo(u,-15);c.quadraticCurveTo(u-1,-22,u-curl,-22);c.stroke();
      if(moose||zone===ZONE.woodland){c.beginPath();c.moveTo(u-2,-20);c.lineTo(u,-24);c.stroke();}
    }
  }
  oval(c,10,tapir?-5:-14,1.1,1.25,'#211923');
  c.restore();
}
