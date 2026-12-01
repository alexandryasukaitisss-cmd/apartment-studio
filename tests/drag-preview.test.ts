import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProject, makeFurniture, addElectricalPoint, addEngineeringItem, moveElectricalPoint, moveEngineeringItem } from '../src/model';
import { resolveDrag, projectDrag, commitDrag, dragFrameQueue } from '../src/dragPreview';
import { commitProjectEdit, undoProject, type ProjectHistory } from '../src/projectEdits';

test('one preview item shares the rest of the document, snaps to its neighbour, and drop undoes once', () => {
  const p = createProject(), v = p.variants[0];
  const a = makeFurniture('chair', 'bed1', 1, 1), b = makeFurniture('chair', 'bed1', 2, 1);
  a.width = b.width = a.depth = b.depth = .5;
  v.furniture = [a, b];
  const input = {kind: 'furniture', id: a.id, x: 1.47, z: 1, snap: true} as const;
  const preview = resolveDrag(p, input), projected = projectDrag(v, preview);
  assert.equal(projected.furniture[0].x, 1.5);
  assert.equal(projected.furniture[1], b);
  assert.equal(projected.electrical, v.electrical);
  assert.equal(v.furniture[0].x, 1);
  assert.ok(preview.guide);
  assert.equal(preview.clearance.cm, 0);
  assert.equal(resolveDrag(p, {...input, snap:false}).item.x, 1.47);
  const history: ProjectHistory = {past:[],future:[]};
  const next = commitProjectEdit(p, history, draft => commitDrag(draft, input));
  assert.deepEqual(next.variants[0].furniture[0], projected.furniture[0]);
  assert.equal(history.past.length, 1);
  assert.equal(undoProject(next, history), p);
});

test('marker previews use commit bounds without mutating unrelated collections', () => {
  const p = createProject(), v = p.variants[0];
  for (const kind of ['electrical', 'engineering'] as const) {
    const item = kind === 'electrical' ? addElectricalPoint(p, 'bed1', 'socket') : addEngineeringItem(p, 'bed1', 'drain');
    const input = { kind, id:item.id, x:-10, z:1, snap:true };
    const draft = structuredClone(p);
    const expected = kind === 'electrical' ? moveElectricalPoint(draft,item.id,-10,1) : moveEngineeringItem(draft,item.id,-10,1);
    const d = resolveDrag(p,input);
    assert.deepEqual(d.item, expected);
    assert.notEqual(d.item, item);
    assert.equal(projectDrag(v,d).furniture, v.furniture);
    assert.equal(item.x >= 0,true);
  }
});

test('wall guide and door obstruction readouts use the final bounded footprint at non-unit scale', () => {
  const p = createProject(), v = p.variants[0];
  p.scale = 1.25;
  p.rooms = [{...p.rooms[0],id:'bed1',polygon:[[0,0],[4,0],[4,4],[0,4]]}];
  p.walls = [{a:[0,0],b:[4,0],rooms:['bed1'],openings:[{kind:'door',start:1,end:2}]}];
  const a = makeFurniture('chair','bed1',1,1);
  a.width = a.depth = .5;
  v.furniture = [a];
  const base = {kind:'furniture', id:a.id,x:1.5,z:.245,snap:true} as const;
  const door = resolveDrag(p,base);
  assert.equal(door.doorBlocked,true);
  assert.equal(door.clearance.name,'проёма');
  assert.equal(door.clearance.cm,3);
  const wall = resolveDrag(p,{...base,x:3});
  assert.equal(wall.doorBlocked,false);
  assert.equal(wall.clearance.name,'стены');
  assert.deepEqual(wall.guide, [[0,0],[4,0]]);
  assert.ok(!resolveDrag(p,{...base,x:3,snap:false}).guide);
  const marker = addElectricalPoint(p,'bed1','socket');
  const onWall = resolveDrag(p,{...base,kind:'electrical',id:marker.id,x:0,z:1});
  assert.equal(onWall.clearance.cm,0);
});

test('raw moves coalesce into the latest pose; cancel/drop never applies a queued preview', () => {
  const calls: number[] = [];
  const pending = new Map<number, () => void>();
  let seq = 0;
  const queue = dragFrameQueue<number>(v => calls.push(v), run => { pending.set(++seq, run); return seq; }, id => { pending.delete(id); });
  const flush = () => { const frames = [...pending.values()]; pending.clear(); frames.forEach(run => run()); };
  queue.push(1); queue.push(2); queue.push(3);
  assert.equal(pending.size, 1);
  flush();
  assert.deepEqual(calls, [3]);
  queue.push(4); queue.clear(); flush();
  assert.deepEqual(calls, [3]);
  queue.push(5); flush();
  assert.deepEqual(calls, [3,5]);
});

test('invalid input or a missing item cannot modify project history', () => {
  const p = createProject(), h: ProjectHistory = {past:[],future:[]};
  const item = p.variants[0].furniture[0];
  const base = {kind:'furniture', id:item.id, x:item.x, z:item.z, snap:true} as const;
  assert.throws(() => commitProjectEdit(p,h,draft => commitDrag(draft,{...base,x:NaN})), /положение/);
  assert.throws(() => commitProjectEdit(p,h,draft => commitDrag(draft,{...base,id:'missing'})), /не выбран/);
  assert.equal(h.past.length,0);
});
