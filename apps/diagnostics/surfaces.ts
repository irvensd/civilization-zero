import type { SurfaceRequest, SurfaceResult } from './terrain-worker.ts';
import { MASSIVE } from '../../packages/sim-core/model.ts';
import { landscape } from './terrain.ts';

// Coast, plains, forest and highland colors for each native ecosystem.
const palette=[
  [0xefcf8d,0x90b852,0x226743,0x8f846e],
  [0xf0d89c,0xa2c25b,0x3c742e,0x9b9271],
  [0xbac4b5,0x93b2ae,0x2e6568,0x657f95],
  [0xf6db94,0x53b466,0x127555,0x368463],
  [0xfadc93,0xecb45e,0x658f43,0xb25e34],
  [0x5b5065,0xb8867a,0x516559,0x5f4b70],
];

// Draw the actual grid at full tile resolution. Only decorative relief,
// waves and canopy wait for the background painter.
function baseMap(canvas:HTMLCanvasElement,{terrain,elevation,biome,size,season}:SurfaceRequest) {
  canvas.width=canvas.height=size;
  const ctx=canvas.getContext('2d')!;
  const image=ctx.createImageData(size,size), pixels=image.data;
  for(let t=0;t<terrain.length;t++) {
    const kind=terrain[t],h=elevation[t],i=t*4;
    if(!kind) {
      pixels[i]=9+h*.46;
      pixels[i+1]=48+h*1.9;
      pixels[i+2]=70+h*1.7;
    } else {
      const zone=biome?.[t]??0;
      let color=palette[zone][kind-1];
      if(zone<=2 && season==='winter') color=kind===3?0x608f96:0xcfe1d9;
      else if(zone<=1 && season==='autumn' && kind>1) color=kind===3?0xa35e26:0xd9a44a;
      const shade=Math.max(-36,Math.min(36,(elevation[t-1]-h)*5+(elevation[t-size]-h)*3));
      pixels[i]=(color>>>16)+shade;
      pixels[i+1]=((color>>>8)&255)+shade;
      pixels[i+2]=(color&255)+shade;
    }
    pixels[i+3]=255;
  }
  ctx.putImageData(image,0,0);
}

export class Surfaces {
  readonly #base=document.createElement('canvas');
  readonly #ground=document.createElement('canvas');
  #finished?:SurfaceResult;
  get land() {return this.#finished?.land ?? this.#base;}
  #job?:Worker;
  createWorker?:()=>Worker;
  get closeup() {return this.#finished?.ground ?? (this.#job?this.#base:this.#ground);}

  paint(input:SurfaceRequest,refresh:()=>void) {
    this.#finished?.land.close();
    this.#finished?.ground.close();
    this.#finished=undefined;
    this.#job?.terminate();
    this.#job=undefined;
    const {terrain,elevation,biome,size,season}=input;
    const sync=()=>landscape(this.#base,terrain,elevation,size,season,this.#ground,biome);
    if(size!==MASSIVE || !this.createWorker || typeof OffscreenCanvas==='undefined') return sync();
    baseMap(this.#base,input);
    try {
      const job=this.#job=this.createWorker();
      job.onmessage=({data}:MessageEvent<SurfaceResult>)=>{
        job.terminate();
        if(this.#job!==job) {
          data.land.close();
          data.ground.close();
          return;
        }
        // Draw transferred images directly until a new map replaces them.
        this.#job=undefined;
        this.#finished=data;
        this.#base.width=this.#ground.width=0;
        refresh();
      };
      job.onerror=event=>{
        if(this.#job!==job) return;
        event.preventDefault();
        job.terminate();
        this.#job=undefined;
        sync();
        refresh();
      };
      // Clone only these static layers. The interactive map keeps its buffers.
      job.postMessage(input);
    } catch {
      this.#job?.terminate();
      this.#job=undefined;
      sync();
    }
  }
}
