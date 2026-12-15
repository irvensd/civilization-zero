import type { Grid } from './model.ts';

export type Patch = Partial<Record<keyof Grid, Uint32Array>>;
export type Stocks = Record<'food'|'water'|'foodCap'|'waterCap'|'game',number>;
type Journal = Map<keyof Grid, Map<number,number>>;
interface Stream { totals:Stocks; pending:Journal; undo?:Journal }
// Derived state lives outside checkpoints and never affects simulation decisions.
const streams = new WeakMap<Grid,Stream>();

// Checkpoints share immutable 16 KiB pages. A write invalidates only the
// corresponding page in the live grid's cache, never a retained checkpoint.
const pageSize=16*1024;
type Pages=Partial<Record<keyof Grid,(Uint8Array|undefined)[]>>;
const pages=new WeakMap<Grid,Pages>();

export function captureGrid(grid:Grid) {
  let cache=pages.get(grid);
  if(!cache) pages.set(grid,cache={});
  const saved=new Map<keyof Grid,Uint8Array[]>();
  for(const key of Object.keys(grid) as (keyof Grid)[]) {
    const layer=grid[key]!;
    const blocks=cache[key]??=[];
    const snapshot:Uint8Array[]=[];
    for(let start=0,index=0;start<layer.length;start+=pageSize,index++) {
      snapshot.push(blocks[index]??=layer.slice(start,start+pageSize));
    }
    saved.set(key,snapshot);
  }
  const length=grid.terrain.length;
  return function restoreGrid():Grid {
    const copy={} as Grid;
    for(const [key,blocks] of saved) {
      const layer=new Uint8Array(length);
      for(let i=0;i<blocks.length;i++) layer.set(blocks[i],i*pageSize);
      copy[key]=layer;
    }
    return copy;
  };
}

export function startStream(grid:Grid) {
  const totals:Stocks = {food:0,water:0,foodCap:0,waterCap:0,game:0};
  for (const key of Object.keys(totals) as (keyof Stocks)[]) {
    const layer=grid[key];
    let sum=0;
    for(let i=0;i<layer.length;i++) sum+=layer[i];
    totals[key]=sum;
  }
  streams.set(grid,{totals,pending:new Map()});
}

function remember(log:Journal, key:keyof Grid, tile:number, old:number) {
  let cells=log.get(key);
  if (!cells) log.set(key,cells=new Map());
  if (!cells.has(tile)) cells.set(tile,old);
}

// All live grid writes go through here. Initial generation and decoding fill raw arrays.
export function setTile(grid:Grid,key:keyof Grid,tile:number,value:number) {
  const layer=grid[key]!, old=layer[tile];
  if (value===old) return;
  layer[tile]=value;
  const blocks=pages.get(grid)?.[key];
  if(blocks) blocks[Math.floor(tile/pageSize)]=undefined;
  const stream=streams.get(grid);
  if (!stream) return;
  if (key in stream.totals) stream.totals[key as keyof Stocks]+=layer[tile]-old;
  remember(stream.pending,key,tile,old);
  if (stream.undo) remember(stream.undo,key,tile,old);
}

export function beginEdit(grid:Grid) {
  const stream=streams.get(grid);
  if (!stream) return;
  const undo:Journal=new Map();
  stream.undo=undo;
  return {
    finish() { stream.undo=undefined; },
    revert(visit:(tile:number)=>void) {
      const changed=new Set<number>();
      for(const [key,cells] of undo) for(const [tile,value] of cells) {
        setTile(grid,key,tile,value);
        changed.add(tile);
      }
      changed.forEach(visit);
    }
  };
}

export function stocks(grid:Grid) { return streams.get(grid)?.totals; }

// Each index fits in 24 bits, even on Massive. Pack the final byte in the low bits.
export function drain(grid:Grid) {
  const stream=streams.get(grid);
  if (!stream) throw new Error('Missing initial map');
  const patch:Patch={};
  for (const [key,cells] of stream.pending) {
    const values:number[]=[];
    for (const [tile,old] of cells) {
      const value=grid[key]![tile];
      if (value!==old) values.push(tile*256+value);
    }
    if (values.length) patch[key]=Uint32Array.from(values);
  }
  stream.pending.clear();
  return patch;
}
