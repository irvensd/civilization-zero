import { mix32 } from '../../packages/sim-core/random.ts';
import {
  createElement, Users, Network, Trees, Castle, Sun, Wheat, Droplet, Plus, Minus, Crosshair, CircleHelp,
  BookOpen, FolderOpen, Maximize, Minimize, FastForward, Pause, Play, Clock3, X, CloudSun, CloudRain, Cloud, Sunrise, Sunset,
  ChartNoAxesCombined, Save, FolderInput, Download, History, Map, ChevronRight, ChevronDown, Sprout, Skull,
  House, HeartPulse, Waves, Sailboat, Anchor, Compass, ScrollText, TriangleAlert, Bird, Leaf, Snowflake, Moon, ArrowUpRight,
  Crown, Infinity, Undo2, UserRound, WandSparkles, Shield, Sparkles, TentTree, UserPlus, PersonStanding, Hourglass, Hand, Pencil, Fish, PanelRightClose, PanelRightOpen, Telescope, Mountain, Heart, Footprints, Globe, Church, GitFork, Dices,
} from 'lucide';

const icons = {Users, Network, Trees, Castle, Sun, Wheat, Droplet, Plus, Minus, Crosshair, CircleHelp,
  BookOpen, FolderOpen, Maximize, Minimize, FastForward, Pause, Play, Clock3, X, CloudSun, CloudRain, Cloud, Sunrise, Sunset,
  ChartNoAxesCombined, Save, FolderInput, Download, History, Map, ChevronRight, ChevronDown, Sprout, Skull,
  House, HeartPulse, Waves, Sailboat, Anchor, Compass, ScrollText, TriangleAlert, Bird, Leaf, Snowflake, Moon, ArrowUpRight,
  Crown, Infinity, Undo2, UserRound, WandSparkles, Shield, Sparkles, TentTree, UserPlus, PersonStanding, Hourglass, Hand, Pencil, Fish, PanelRightClose, PanelRightOpen, Telescope, Mountain, Heart, Footprints, Globe, Church, GitFork, Dices};
export function icon(key: keyof typeof icons) {
  const node = createElement(icons[key]);
  node.setAttribute('aria-hidden','true');
  return node;
}
export function decorate() {
  for (const el of document.querySelectorAll<HTMLElement>('[data-icon]')) {
    el.prepend(icon(el.dataset.icon as keyof typeof icons));
  }
}

// A miniature landscape for the journal cover. Draw in layers from the sky to the near bank.
export function cover(canvas: HTMLCanvasElement, seed: number) {
  const c = canvas.getContext('2d')!;
  canvas.width=800; canvas.height=360;
  const random = () => mix32(seed++)/4294967296;
  function gradient(start:number,end:number,...colors:string[]) {
    const g=c.createLinearGradient(0,start,0,end);
    colors.forEach((color,i)=>g.addColorStop(i/(colors.length-1),color));
    return g;
  }
  function shape(fill:string, points:number[]) {
    c.fillStyle=fill;c.beginPath();
    for(let i=0;i<points.length;i+=2)c.lineTo(points[i],points[i+1]);
    c.closePath();c.fill();
  }
  c.fillStyle=gradient(0,215,'#426985','#eaac78','#ffda83'); c.fillRect(0,0,800,360);
  const halo=c.createRadialGradient(480,130,22,480,130,210);
  halo.addColorStop(0,'#fff2ac');halo.addColorStop(1,'#ffcc6800');
  c.fillStyle=halo; c.fillRect(0,0,800,280);
  c.fillStyle='#fff9cd'; c.beginPath(); c.arc(480,132,48,0,Math.PI*2); c.fill();
  for (let i=0;i<26;i++) {
    const x=random()*800,y=random()*144;
    for(let k=0;k<13;k++){
      c.fillStyle='rgba(255,223,162,.19)'; c.beginPath();
      c.ellipse(x+random()*110,y+random()*10,random()*85,random()*3,0,0,Math.PI*2); c.fill();
    }
  }
  function ridge(base:number,amp:number,fill:string,offset:number) {
    const points=[0,250];
    for (let i=0;i<=810;i+=3) {
      const y=base+Math.sin(i/74+offset)*amp+9*Math.sin(i/23)+random()*9;
      points.push(i,y);
    }
    shape(fill,[...points,800,250]);
  }
  ridge(157,24,'#cc8864',1);
  ridge(174,35,'#aa6d5b',2);
  shape('#665566',[0,215,80,145,118,161,198,80,240,113,256,108,294,150,331,147,400,216]);
  shape('#ffc88c',[119,161,198,80,240,113,259,119,229,120,218,109,208,140,188,115,169,140,166,129]);
  shape('#3a485c',[125,225,232,123,244,125,309,54,327,71,353,81,400,146,466,202,578,101,595,111,677,28,695,51,720,59,790,146,800,223]);
  shape('#cf8051',[309,54,327,71,353,81,400,146,466,202,372,162,349,123,344,145,323,111]);
  shape('#ffda9e',[238,127,309,54,327,71,353,81,379,117,338,93,342,106,315,78,307,109,303,90,285,110,281,100,264,119,262,111]);
  shape('#fbc590',[595,111,677,28,695,51,720,59,748,98,702,72,710,86,679,57,667,99,657,77,638,103,633,93]);
  ridge(198,31,'#36485a',1);
  ridge(202,20,'#233c4a',1.6);
  c.fillStyle=gradient(210,345,'#e0ab7a','#4d7a84','#182e3e'); c.fillRect(0,210,800,150);
  for(let i=0;i<280;i++) {
    c.fillStyle=i%2?'#ffd78988':'#fdebcf66';
    c.fillRect(488+(random()-.5)*(120+i*.6),210+random()*110,random()*24,1+random());
  }
  function pine(x:number,y:number,h:number,color:string) {
    for(let k=0;k<6;k++) {
      const r=h*(.06+k*.024), t=y-h+k*h*.13;
      shape(color,[x,t,x-r,t+h*.33,x,t+h*.30,x+r,t+h*.33]);
    }
  }
  for (const side of [0,1]) {
    const w=side?273:405;
    for(let i=0;i<w;i+=2) {
      const x=side ? 800-i : i, y=162+i/w*64+6*Math.sin(i/18);
      c.fillStyle='#162d3c'; c.fillRect(x,y,3,238-y);
      pine(x,y+6,(1-i/w)*random()*97+12,'#162d3c');
    }
    for(let i=0;i<37;i++) {
      const dx=random()*(side?180:300),x=side?800-dx:dx;
      pine(x,335,(1-dx/320)*(random()*200+130),'#0a1b27');
    }
  }
  c.strokeStyle='#202c39'; c.lineWidth=3;
  for (const [x,y,k] of [[377,52,1],[410,70,.65],[434,41,.55],[554,78,.7]]) {
    c.beginPath(); c.moveTo(x-14*k,y-4*k); c.lineTo(x,y+3*k); c.lineTo(x+10*k,y-7*k); c.stroke();
  }
  c.fillStyle=gradient(140,360,'#0c1a2400','#0c1a2480','#0c1a24'); c.fillRect(0,140,800,220);
}
