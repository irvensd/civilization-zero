import type { Snapshot } from './protocol.ts';
import type { Point } from './camera.ts';

type Moment={tile:number;start:number;color:string;label:string;cast:boolean};
const colors={rain:'#95eaff',bounty:'#ffe785',blight:'#ff8766',omen:'#f5c2ff'};

// Only animate newly committed events. Loading, seeking, and undo establish a new baseline.
export class Moments {
  #last?:Snapshot;
  #items:Moment[]=[];
  get active() {return this.#items.length>0;}
  sync(world:Snapshot,time:number,enabled:boolean) {
    const old=this.#last;
    this.#last=world;
    if(!enabled || world.viewing!==null || !old || old.viewing!==null ||
      (old!==world && (world.fresh || world.summary.tick<old.summary.tick ||
       world.summary.tick>old.summary.tick+1 || (world.latest.at(-1)?.seq??0)<(old.latest.at(-1)?.seq??0)))) {
      this.#items=[];
      return;
    }
    if(old===world) return;
    const last=old.latest.at(-1)?.seq??0;
    for(const event of world.latest) {
      if(event.seq<=last || event.tick<old.summary.tick) continue;
      const base={tile:event.tile,start:time};
      if(event.kind==='sign') this.#items.push({...base,color:colors[event.power],label:'',cast:true});
      if(event.kind==='shelter-built') this.#items.push({...base,color:'#ffd587',label:'Home built',cast:false});
      if(event.kind==='boatbuilding' || event.kind==='timber-ready') this.#items.push({...base,color:'#8bf2ed',label:event.kind==='boatbuilding'?'Boatbuilding discovered':'Timber ready',cast:false});
      if(event.kind==='yard-started' || event.kind==='dock-built' || event.kind==='boat-launched')
        this.#items.push({...base,color:'#ffe2a1',cast:true,label:event.kind==='yard-started'?'Shipyard started':
          event.kind==='dock-built'?'Dock complete':event.vessel+' launched'});
      if(event.kind==='departed' || (event.kind==='landfall' && !this.#items.some(m=>m.tile===event.tile && m.label.startsWith('Landfall'))))
        this.#items.push({...base,color:'#a4fff1',cast:false,label:event.kind==='departed'?'Bound for '+event.region:'Landfall · '+event.region});
      if(event.kind==='harvest') this.#items.push({...base,color:'#d6ff8d',label:'+'+event.food+' food',cast:false});
    }
    this.#items=this.#items.slice(-12);
  }
  draw(c:CanvasRenderingContext2D,time:number,at:(tile:number)=>Point,unit:number,ratio:number) {
    if(!this.active) return;
    this.#items=this.#items.filter(m=>time-m.start<1200);
    for(const m of this.#items) {
      const [x,y]=at(m.tile);
      const p=Math.max(0,(time-m.start)/1200);
      const r=Math.max(24*ratio,unit*.82)*(1-(1-p)**3);
      if(x< -r || x>c.canvas.width+r || y< -r || y>c.canvas.height+r) continue;
      c.save();
      c.translate(x,y);
      c.globalAlpha=Math.min(1,2*(1-p));
      c.fillStyle=m.color;c.strokeStyle=m.color;c.lineWidth=ratio*1.7;
      if(m.cast) {
        c.beginPath();c.arc(0,0,r,0,Math.PI*2);c.stroke();
        c.beginPath();c.arc(0,0,r*.86,0,Math.PI*2);c.lineWidth=ratio*.8;c.stroke();
      }
      for(let i=0;i<12;i++) {
        const angle=i*Math.PI/6+p*.75;
        const d=r*(i%2?1.15:.85),a=Math.cos(angle)*d,b=Math.sin(angle)*d;
        const w=(i%3?1.7:3)*ratio;
        c.beginPath();c.moveTo(a-w,b);c.lineTo(a,b-w*2);c.lineTo(a+w,b);c.lineTo(a,b+w*2);c.fill();
      }
      if(m.label && unit>18*ratio) {
        c.font='700 '+13*ratio+'px DM,sans-serif';
        c.textAlign='center';c.strokeStyle='#122028';c.lineWidth=3*ratio;
        const top=m.label.startsWith('Landfall') ? unit*.78+18*p*ratio : -unit*.6-30*p*ratio;
        c.strokeText(m.label,0,top);c.fillText(m.label,0,top);
      }
      c.restore();
    }
  }
}
