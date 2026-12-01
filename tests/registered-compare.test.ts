import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createProject, duplicateVariant, wallOverrideKey } from '../src/model';
import { compareDifferences, drawRegisteredPair } from '../src/registeredCompare';

test('registered comparison uses the same camera for both draws; curtain scrubbing has no draw path', () => {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(), a = new THREE.Group(), b = new THREE.Group();
  scene.add(a, b); b.visible = false;
  const samples: string[] = [];
  const draw = () => samples.push([a.visible, b.visible, camera.uuid, camera.projectionMatrix.elements[0]].join('/'));
  let copied = 0;
  drawRegisteredPair([a], b, draw, () => copied++);
  assert.deepEqual(samples, [[false,true,camera.uuid,camera.projectionMatrix.elements[0]].join('/'), [true,false,camera.uuid,camera.projectionMatrix.elements[0]].join('/')]);
  assert.equal(copied, 1);
  assert.throws(() => drawRegisteredPair([a], b, () => { throw Error('failed draw'); }, () => {}));
  assert.equal(a.visible, true); assert.equal(b.visible, false);
});

test('compare differences classify additions, removals, moves, materials and effective wall faces without flagging renamed variants', () => {
  const p = createProject(), a = p.variants[0], b = duplicateVariant(a);
  assert.equal(compareDifferences(p,a,b).count, 0);
  const old = b.furniture.pop()!;
  const newId = old.id + '-copy'; b.furniture.push({...old, id:newId});
  b.furniture[0].x += .25;
  b.finishes.living.floor = b.finishes.living.floor === 'oak' ? 'sand' : 'oak';
  const i = p.walls.findIndex(w => w.rooms.includes('living'));
  b.wallOverrides = { [wallOverrideKey(i, 'living')]: 'oak' };
  const diff = compareDifferences(p,a,b);
  assert.ok(diff.left.has(old.id)); assert.ok(diff.right.has(newId));
  assert.ok(diff.left.has(b.furniture[0].id) && diff.right.has(b.furniture[0].id));
  assert.ok(diff.surfaces.has('living:floor') && diff.faces.has(i + ':living'));
  assert.ok(diff.count >= 5);
});
