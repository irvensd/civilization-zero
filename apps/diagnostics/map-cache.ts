import type { Grid } from '../../packages/sim-core/model.ts';
import type { Frame, Snapshot } from './protocol.ts';

// The UI owns its baseline. A historical view has its own baseline and never
// mutates the live map. Sparse drawing indexes also remove depleted entries.
export class MapCache {
  #grid?:Grid;
  #paths=new Map<number,number>();
  #soil=new Map<number,number>();
  #game=new Map<number,number>();

  apply(frame:Frame):Snapshot {
    const {map, foodCapacity, waterCapacity, ...info}=frame;
    if (map.grid) {
      this.#grid=map.grid;
      this.#paths.clear(); this.#soil.clear(); this.#game.clear();
      const g=map.grid;
      for(let t=0;t<g.paths.length;t++) {
        if(g.paths[t]) this.#paths.set(t,g.paths[t]);
        if(g.soil[t]>=2) this.#soil.set(t,g.soil[t]);
        if(!g.biome && g.game[t]>=3) this.#game.set(t,g.game[t]);
      }
    }
    const g=this.#grid;
    if(!g) throw new Error('Map update before baseline');
    const depositChanges:[number,number][]=[];
    if(map.patch) for(const key of Object.keys(map.patch) as (keyof Grid)[]) {
      const layer=g[key]!;
      const index=key==='paths'?this.#paths:key==='soil'?this.#soil:key==='game' && !g.biome?this.#game:null;
      const min=key==='soil'?2:key==='game'?3:1;
      for(const word of map.patch[key]!) {
        const t=word>>>8, value=word&255;
        if(key==='deposit') depositChanges.push([t,value-layer[t]]);
        layer[t]=value;
        if(index) {
          if(value>=min) index.set(t,value);
          else index.delete(t);
        }
      }
    }
    const terrainChanged=map.grid || map.patch?.terrain || map.patch?.elevation;
    return {...info,depositChanges,
      ...(terrainChanged ? {terrain:g.terrain,elevation:g.elevation} : {}),
      food:{stock:g.food,capacity:g.foodCap,totalCapacity:foodCapacity},
      water:{stock:g.water,capacity:g.waterCap,totalCapacity:waterCapacity},
      wood:g.wood,claims:g.claims,biome:g.biome,deposit:g.deposit,wildlife:g.biome?g.game:undefined,
      paths:[...this.#paths],soil:[...this.#soil],game:[...this.#game]};
  }
}
