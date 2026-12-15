import { ground } from './ground.ts';
import type { Snapshot } from './protocol.ts';
import type { Environment } from './landscape.ts';

const span=8, pad=1.5, extent=span+2*pad;
type Chunk={canvas:HTMLCanvasElement; cells:Uint8Array; light:number; season:string};

// Each landmark belongs to exactly one block. Transparent margins let trees
// overhang their block without clipping or stamping a shadow twice.
export class TerrainChunks {
  #blocks=new Map<string,Chunk>();
  #pixels=0;
  #terrain?:Uint8Array;
  readonly budget:number;
  constructor(budget=24*1024*1024) {this.budget=budget;}

  draw(ctx:CanvasRenderingContext2D, world:Snapshot, terrain:Uint8Array, built:ReadonlySet<number>,
    env:Environment, left:number, top:number, unit:number, resolution:number) {
    if(this.#terrain!==terrain) {
      this.#blocks.clear();
      this.#pixels=0;
      this.#terrain=terrain;
    }
    // Leave room for the complete viewport even on high-DPI displays. Use a
    // stable resolution for a zoom level so dragging cannot churn the cache.
    const size=world.size;
    const columns=Math.ceil((ctx.canvas.width/resolution+2*pad)/span)+1;
    const rows=Math.ceil((ctx.canvas.height/resolution+2*pad)/span)+1;
    const maxEdge=Math.max(1,Math.floor(Math.sqrt(this.budget/(columns*rows))));
    const edge=Math.min(maxEdge,Math.ceil(extent*resolution)), scale=edge/extent;
    const start=(v:number)=>Math.max(0,Math.floor((v-pad)/span)*span);
    const endX=Math.min(size,left+ctx.canvas.width/unit+pad);
    const endY=Math.min(size,top+ctx.canvas.height/unit+pad);
    const light=env.hour<12?env.warmth:-env.warmth;
    for(let y=start(top);y<endY;y+=span) for(let x=start(left);x<endX;x+=span) {
      const key=x+','+y+','+edge;
      let block=this.#blocks.get(key);
      if(block) this.#blocks.delete(key);
      else {
        let canvas:HTMLCanvasElement|undefined;
        while(this.#blocks.size && this.#pixels+edge*edge>this.budget) {
          const oldest=this.#blocks.keys().next().value!;
          const old=this.#blocks.get(oldest)!.canvas;
          this.#blocks.delete(oldest);
          this.#pixels-=old.width*old.height;
          if(old.width===edge) canvas=old;
        }
        if(!canvas) {
          canvas=document.createElement('canvas');
          canvas.width=canvas.height=edge;
        }
        this.#pixels+=edge*edge;
        block={canvas,cells:new Uint8Array(span*span*7),light:0,season:''};
      }
      this.#blocks.set(key,block);
      // Compare the actual visual inputs, including changes made while offscreen.
      // A skipped frame, undo or returning to an old area cannot leave stale art.
      let dirty=block.season!==env.season || block.light!==light;
      const cells=block.cells;
      let i=0;
      function record(value:number) {
        if(cells[i]!==value) {cells[i]=value;dirty=true;}
        i++;
      }
      for(let j=y;j<Math.min(y+span,size);j++) for(let k=x;k<Math.min(x+span,size);k++) {
        const t=j*size+k;
        record(built.has(t)?0:terrain[t]);
        record(world.biome?.[t]??0);
        record(world.deposit?.[t]?1:0);
        record(world.wood[t]);
        record(Math.min(6,world.food.stock[t]));
        record(world.water.stock[t]);
        record(world.water.capacity[t]);
      }
      if(dirty) {
        block.season=env.season;
        block.light=light;
        const c=block.canvas.getContext('2d')!;
        c.clearRect(0,0,edge,edge);
        for(let j=y;j<Math.min(y+span,size);j++) for(let k=x;k<Math.min(x+span,size);k++) {
          const t=j*size+k;
          if(terrain[t] && !built.has(t)) ground(c,world,terrain,t,(k-x+pad+.5)*scale,(j-y+pad+.5)*scale,scale,env);
        }
      }
      ctx.drawImage(block.canvas,(x-left-pad)*unit,(y-top-pad)*unit,extent*unit,extent*unit);
    }
  }
}
