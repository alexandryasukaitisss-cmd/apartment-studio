import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createProject } from '../src/model';
import { retainedFurniture } from '../src/retainedFurniture';
import { invalidateCasterShadows, sceneLighting } from '../src/sceneLighting';
import { syncLifeZones3D } from '../src/sceneArchitecture';

test('pose updates retain the mesh, patch elevation and room picking, and survive unrelated layer clears', () => {
  const p = createProject(), chair = p.variants[0].furniture.find(f => f.kind === 'chair')!;
  const parent = new THREE.Group(), architecture = new THREE.Group(), items = retainedFurniture(parent, () => {});
  const root = new THREE.Group(); root.scale.setScalar(2); root.add(architecture, parent);
  assert.equal(items.sync([chair], 2), true);
  const original = items.groups.get(chair.id)!, child = original.children[0];
  architecture.clear();
  assert.equal(items.sync([{ ...chair, price: 99 }], 2), false);
  items.sync([{ ...chair, x: 2, z: 3, rotation: 90, elevation: .8, roomId: 'living' }], 2);
  assert.equal(items.groups.get(chair.id), original);
  assert.equal(original.children[0], child);
  assert.deepEqual(original.getWorldPosition(new THREE.Vector3()).toArray(), [4, .8, 6]);
  assert.equal(original.rotation.y, -Math.PI / 2);
  original.traverse(o => assert.equal(o.userData.roomId, 'living'));
  items.sync([{ ...chair, color: '#000000' }], 2);
  assert.notEqual(items.groups.get(chair.id), original);
  items.dispose();
  assert.equal(parent.children.length, 0);
});

test('moving an item edits clearance vertices in place and dirties both shadow gates', () => {
  const p = createProject(), v = p.variants[0], f = v.furniture.find(f => f.kind === 'wardrobe')!;
  const layer = new THREE.Group();
  syncLifeZones3D(layer, p, { ...v, furniture: [f] });
  const group = layer.children[0], mesh = group.children[0] as THREE.Mesh;
  const before = mesh.geometry.attributes.position.getX(0);
  syncLifeZones3D(layer, p, { ...v, furniture: [{ ...f, x: f.x + .5 }] });
  assert.equal(layer.children[0].children[0], mesh);
  assert.ok(Math.abs(mesh.geometry.attributes.position.getX(0) - before - .5) < 1e-5);
  syncLifeZones3D(layer, p, { ...v, furniture: [] });
  assert.equal(layer.children.length, 0);
  for (const mode of ['day', 'evening'] as const) {
    const lights = sceneLighting(p, { ...v, lighting: { ...v.lighting, mode } }, 'balanced', f.roomId);
    const caster = lights.children.find(o => o instanceof THREE.Light && o.castShadow) as THREE.DirectionalLight;
    const rendererShadow = { needsUpdate: false }; caster.shadow.needsUpdate = false;
    invalidateCasterShadows(lights, rendererShadow);
    assert.equal(rendererShadow.needsUpdate, true);
    assert.equal(caster.shadow.needsUpdate, true);
  }
});

test('GLB replacement disposes the placeholder; a post-cancel parse disposes its own mesh only', async t => {
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  const { saveCustomModel, attachCustomGlbToFurnitureGroup } = await import('../src/customModels');
  const asset = await saveCustomModel(new File([new Uint8Array([0])], 'test.glb'));
  let receive: ((value: { scene: THREE.Group }) => void) | undefined;
  t.mock.method(GLTFLoader.prototype, 'parse', (_data: unknown, _path: string, callback: typeof receive) => { receive = callback; });
  for (const cancelled of [false, true]) {
    const container = new THREE.Group(), placeholder = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    container.add(placeholder); container.userData.roomId = 'new-room';
    const model = new THREE.Group(), imported = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    model.add(imported);
    let freedPlaceholder = 0, freedImported = 0, loaded = 0;
    placeholder.geometry.addEventListener('dispose', () => freedPlaceholder++);
    imported.geometry.addEventListener('dispose', () => freedImported++);
    const pending = attachCustomGlbToFurnitureGroup(container, asset.assetId, 'id', 'old-room', 1, 1, 1, 0, () => loaded++);
    await Promise.resolve();
    assert.ok(receive);
    if (cancelled) pending.cancel();
    receive({ scene: model });
    assert.equal(freedPlaceholder, cancelled ? 0 : 1);
    assert.equal(freedImported, cancelled ? 1 : 0);
    assert.equal(container.children.includes(placeholder), cancelled);
    assert.equal(loaded, cancelled ? 0 : 1);
    if (!cancelled) assert.equal(imported.userData.roomId, 'new-room');
  }
});
