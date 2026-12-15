import { landscape } from './terrain.ts';
import type { Season } from '../../packages/sim-core/model.ts';

export type SurfaceRequest={
  terrain:Uint8Array; elevation:Uint8Array; biome?:Uint8Array; size:number; season:Season;
};
export type SurfaceResult={land:ImageBitmap; ground:ImageBitmap};

self.onmessage=({data}:MessageEvent<SurfaceRequest>)=>{
  const {terrain,elevation,biome,size,season}=data;
  const land=new OffscreenCanvas(size,size),ground=new OffscreenCanvas(size,size);
  // Finish rasterizing the grove paths here so the first visible draw
  // doesn't have to flush thousands of outstanding GPU commands.
  land.getContext('2d',{willReadFrequently:true});
  ground.getContext('2d',{willReadFrequently:true});
  landscape(land,terrain,elevation,size,season,ground,biome);
  const result:SurfaceResult={land:land.transferToImageBitmap(),ground:ground.transferToImageBitmap()};
  postMessage(result,{transfer:[result.land,result.ground]});
};
