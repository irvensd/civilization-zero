import test from 'node:test';
import assert from 'node:assert/strict';
import { captureGrid, setTile, startStream, drain, beginEdit } from '../packages/sim-core/changes.ts';

test('checkpoint pages survive edits across boundaries, undo and independent restores',()=>{
  const n=32769;
  const grid={terrain:new Uint8Array(n).fill(1),deposit:new Uint8Array(n)};
  const first=captureGrid(grid);
  for(const t of [0,16383,16384,n-1]) setTile(grid,'terrain',t,3);
  setTile(grid,'deposit',16384,10);
  const second=captureGrid(grid);
  const copy=second();
  copy.terrain.fill(0);
  copy.deposit.fill(0);
  assert.deepEqual(second(),grid);
  assert.ok(first().terrain.every(v=>v===1));
  assert.equal(first().deposit[16384],0);
  setTile(grid,'terrain',16384,4);
  const third=captureGrid(grid);
  assert.equal(second().terrain[16384],3);
  assert.equal(third().terrain[16384],4);
});

test('grid history is independent of streaming, reset and same-hour undo',()=>{
  const field=()=>new Uint8Array(32768);
  const grid={terrain:field(),food:field(),water:field(),game:field(),foodCap:field(),waterCap:field()};
  startStream(grid);
  const initial=captureGrid(grid);
  const edit=beginEdit(grid);
  setTile(grid,'food',19000,8);
  edit.finish();
  const painted=captureGrid(grid);
  assert.equal(drain(grid).food.length,1);
  edit.revert(()=>{});
  startStream(grid);
  const undone=captureGrid(grid);
  assert.equal(painted().food[19000],8);
  assert.deepEqual(undone(),initial());
  assert.deepEqual(drain(grid),{});
});
