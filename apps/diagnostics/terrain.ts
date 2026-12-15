import { ZONE } from '../../packages/sim-core/ecosystems.ts';
import { mix32 } from '../../packages/sim-core/random.ts';
import { MASSIVE } from '../../packages/sim-core/model.ts';
import type { Season } from '../../packages/sim-core/model.ts';

const mix = (a:number, b:number, t:number) => a + (b-a)*t;
const clamp = (t:number) => Math.max(0, Math.min(1, t));
const smooth = (x:number) => x*x*(3-2*x);
type Field = Uint8Array | Float32Array;
function sample(f:Field, w:number, x:number, y:number) {
  const l = Math.floor(x), t = Math.floor(y), i = t*w + l, u = x-l, v = y-t;
  return mix(mix(f[i],f[i+1],u),mix(f[i+w],f[i+w+1],u),v);
}

// Approximate signed distance in tiles, for bands of surf that follow the coastline.
function coastline(land:Uint8Array, size:number) {
  const d = new Float32Array(land.length).fill(size);
  for (const sign of [1,-1]) {
    const row = size*sign;
    for (let i = sign > 0 ? 0 : d.length-1; i>=0 && i<d.length; i+=sign) {
      const edge = (land[i]>0) !== (land[i-sign]>0) || (land[i]>0) !== (land[i-row]>0);
      d[i] = edge ? .5 : Math.min(d[i], (d[i-sign] ?? size)+1, (d[i-row] ?? size)+1,
        (d[i-row-sign] ?? size)+1.414, (d[i-row+sign] ?? size)+1.414);
    }
  }
  for (let i=0;i<d.length;i++) if (!land[i]) d[i] *= -1;
  return d;
}

const noise = Float32Array.from({length: 256*256}, (_,i) => mix32(i+920) / 2147483648 - 1);
function at(x:number,y:number) {
  const l = Math.floor(x), t = Math.floor(y), u = smooth(x-l), v = smooth(y-t);
  const i = (l + t*257) & 65535;
  return mix(mix(noise[i], noise[(i+1)&65535],u), mix(noise[(i+257)&65535],noise[(i+258)&65535],u),v);
}

// This surface is visual only. The coastline and biome at a tile's centre stay tied to the world grid.
export function landscape(canvas: HTMLCanvasElement | OffscreenCanvas, terrain: Uint8Array, elevation: Uint8Array,
  size: number, season: Season, closeup?: HTMLCanvasElement | OffscreenCanvas, biome?:Uint8Array) {
  // Massive needs one sample per tile so narrow channels survive at street zoom.
  const massive = size === MASSIVE;
  const width = massive ? size : 1536, scale = width / size;
  canvas.width = canvas.height = width;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(width, width), data = img.data;
  const coast = coastline(terrain, size);
  // Massive samples exactly one tile per pixel. Only classic maps interpolate.
  const woods=massive?undefined:Float32Array.from(terrain,b=>Number(b===3));
  const peaks=new Float32Array(width);
  let west=0;
  const winter = season === 'winter', fall = season === 'autumn';
  const pines = winter ? [96,143,150] : fall ? [163,94,38] : [34,103,67];
  const meadow = winter ? [207,225,217] : fall ? [217,164,74] : season === 'summer' ? [179,180,77] : [144,184,82];
  // Ground, canopy, bare rock and local beaches share a seasonal palette at every zoom.
  const colors = [
    [meadow,pines,[143,132,110],[239,207,141]],
    [winter?meadow:fall?[220,162,71]:[162,194,91], winter?pines:fall?[179,92,39]:[60,116,46],[155,146,113],[240,216,156]],
    [winter?[205,227,235]:[147,178,174],winter?[86,138,148]:[46,101,104],[101,127,149],[186,196,181]],
    [[83,180,102],[18,117,85],[54,132,99],[246,219,148]],
    [[236,180,94],[101,143,67],[178,94,52],[250,220,147]],
    [[184,134,122],[81,101,89],[95,75,112],[91,80,101]],
  ];
  const groveColors = [
    ['#438342','#6c9c40','#518d3d','#96ac45'], ['#74a33a','#659837','#87ba44','#a8bb56'],
    ['#337171','#559694','#8ab2b0','#589b91'], ['#23a362','#137451','#49ae5c','#64be57'],
    ['#84a046','#879642','#abc161','#669245'], ['#6b875c','#879654','#b88a6c','#899267'],
  ];
  for (let y=0, i=0;y<width;y++) for (let x=0;x<width;x++,i++) {
    const px = Math.max(0,Math.min(size-1.001,(x+.5)/scale-.5));
    const py = Math.max(0,Math.min(size-1.001,(y+.5)/scale-.5));
    const d = massive ? coast[i] : sample(coast, size, px, py);
    const grain = mix32(i ^ 422)/2147483648-1;
    let r,g,b;
    if (d < (massive ? 0 : -.6)) {
      west=peaks[x]=0;
      const wave = at(x/28,y/8)*.45 + at(x/13,y/3)*.26 + grain*.15;
      const depth = Math.max(0,(-d-(massive ? 0 : .6))*scale + wave*(massive ? .6 : 2));
      const shelf = 1/(1+depth*depth/620), shallows = 1/(1+depth*depth/45);
      const swell = 3*wave + 6*at(x/80,y/100);
      const foam = Math.max(0,1-depth/2)*105 + (Math.abs(depth-7)<.9 || Math.abs(depth-15)<.65 ? 32 : 0);
      r=9+8*shelf+61*shallows+swell+foam;
      g=48+84*shelf+67*shallows+swell+foam;
      b=70+77*shelf+46*shallows+swell+foam;
      data[i*4+3] = 255*clamp(Math.min(x,y,width-1-x,width-1-y)/55);
    } else {
      const zone = biome?.[i] ?? 0;
      const [grass,canopy,stoneColor,sandColor] = colors[zone];
      const h = massive ? elevation[i] : sample(elevation,size,px,py);
      const broad = at(x/65,y/65), detail = at(x/17,y/15), fine = at(x/4,y/4);
      const forest = clamp(.12 + (woods?sample(woods,size,px,py):Number(terrain[i]===3))*.8 + detail*.29 + broad*.15);
      const base = zone===ZONE.volcanic ? 99 : zone===ZONE.taiga ? 107 : zone===ZONE.rainforest ? 161 : 115;
      const mountain = smooth(clamp((h-base+17*broad+9*detail)/58));
      const ridge = 1-Math.abs(at(x/54 + detail*.29,y/61 + broad*.8) + .28*detail + .048*fine + .004*grain);
      const z = h*.9 + mountain*(ridge*67+detail*5+fine*1.2) + (1-mountain)*(detail*2 + fine*1.5);
      const slope=d>1?(z-west)*1.4+(z-peaks[x])*.75:0;
      west=peaks[x]=Math.fround(z);
      const light = Math.max(-.75,Math.min(.83,slope*(massive ? .047 : .095))) + grain*.046 + broad*.1 + detail*.105;
      const snowLine = zone===ZONE.taiga ? (winter?135:season==='summer'?194:170)
        : zone>=ZONE.rainforest ? 350 : winter ? 155 : 235;
      const snow = clamp((h+ridge*60+detail*15+fine*5-snowLine)/26);
      const beach = terrain[Math.round(py)*size+Math.round(px)] === 1 ? .72 + fine*.14 : 0;
      const sand = Math.max(beach, smooth(clamp(1-(d-.2)*scale/(massive ? 3 : 10) + fine*.24+grain*.11)));
      const stone = 1-snow;
      const dunes = zone===ZONE.desert ? .075*Math.sin(y*.71+x*.22+detail*6+broad*9)*(1-mountain) : 0;
      const value = 1 - light + dunes;
      r=mix(mix(grass[0],canopy[0],forest),stoneColor[0]*stone+239*snow,mountain)*value;
      g=mix(mix(grass[1],canopy[1],forest),stoneColor[1]*stone+239*snow,mountain)*value;
      b=mix(mix(grass[2],canopy[2],forest),stoneColor[2]*stone+223*snow,mountain)*(1-light*.52);
      r=mix(r,sandColor[0]+grain*12,sand); g=mix(g,sandColor[1]+grain*12,sand); b=mix(b,sandColor[2]+grain*15,sand);
      data[i*4+3]=255;
    }
    data[i*4]=r; data[i*4+1]=g; data[i*4+2]=b;
  }
  ctx.putImageData(img,0,0);
  // Keep the ground without baked-in canopy for close views that draw individual trees.
  if (closeup) {
    closeup.width = closeup.height = width;
    closeup.getContext('2d')!.putImageData(img,0,0);
  }
  // Paint small groves from back to front so tree silhouettes overlap naturally.
  for (let y=6;y<width-10;y+=4) for (let x=6;x<width-10;x+=5) {
    const n = mix32(y*width+x);
    const u=x+n%7, v=y+((n>>>3)%4), tile = Math.floor(v/scale)*size + Math.floor(u/scale);
    if (coast[tile]<1.25) continue;
    const trees = terrain[tile]===3;
    if (!trees && (terrain[tile]!==2 || n%41)) continue;
    if (at(u/38,v/38)+((n>>>9)%100)/105 < .05) continue;
    const h = (6+(n>>>16)%9)*(trees ? 1 : .72), w = h*.37;
    const hue = (n>>>8)%4;
    const zone = biome?.[tile] ?? 0;
    const leaf = winter && zone<=ZONE.taiga ? '#d8e3ce' : fall && zone<=ZONE.woodland ? ['#d4a237','#bf6728','#f4bf54','#c35529'][hue] : groveColors[zone][hue];
    ctx.fillStyle = '#132d32a8';
    ctx.beginPath(); ctx.ellipse(u+2,v,w+2,h*.22,.3,0,Math.PI*2); ctx.fill();
    if (zone===ZONE.rainforest || zone===ZONE.woodland || zone===ZONE.desert) {
      const a = zone===ZONE.desert;
      ctx.fillStyle='#244732';ctx.fillRect(u-1,v-h*.5,2,h*.5);
      ctx.beginPath();ctx.ellipse(u,v-h*.47,w*1.25,h*(a?.21:.46),.18,0,Math.PI*2);ctx.fill();
      ctx.fillStyle=leaf;ctx.beginPath();ctx.ellipse(u-1,v-h*.59,w*1.1,h*(a?.17:.37),.18,0,Math.PI*2);ctx.fill();
      continue;
    }
    ctx.fillStyle = winter ? '#345967' : '#154e3a';
    ctx.beginPath(); ctx.moveTo(u,v-h);ctx.lineTo(u+w,v);ctx.lineTo(u-w,v);ctx.fill();
    ctx.fillStyle=leaf;
    ctx.beginPath();ctx.moveTo(u,v-h);ctx.lineTo(u+.5,v-3);ctx.lineTo(u-w,v);ctx.fill();
  }
}
