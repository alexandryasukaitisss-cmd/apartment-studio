import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createProject, roomInteriorTarget } from '../src/model';
import { applyWallCutaway, computeCutawayWalls } from '../src/wallCutaway';
import { buildSceneShell } from '../src/sceneShell';
import { sceneLighting } from '../src/sceneLighting';
import { buildDecisionTour } from '../src/decisionTour';
import { visibleSurfacePick } from '../src/surfacePicking';
import { wallFaceSpans } from '../src/wallSides';

function stubBrowserTextures(t: test.TestContext) {
  const prevDoc = (globalThis as { document?: unknown }).document;
  const noop = () => {};
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    fillRect: noop,
    beginPath: noop,
    moveTo: noop,
    lineTo: noop,
    bezierCurveTo: noop,
    stroke: noop,
  };
  (globalThis as { document?: unknown }).document = {
    createElement: () => ({ width: 0, height: 0, getContext: () => ctx, toDataURL: () => 'data:image/png;base64,' }),
  };
  t.mock.method(THREE.TextureLoader.prototype, 'load', () => new THREE.Texture());
  t.after(() => {
    if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
    else (globalThis as { document?: unknown }).document = prevDoc;
  });
}

test('smart wall cutaway drops camera-side walls while keeping far backdrop walls full height and unblocking picking', t => {
  stubBrowserTextures(t);
  const project = createProject();
  const variant = project.variants[0];
  const living = project.rooms.find(r => r.id === 'living')!;
  const focus = roomInteriorTarget(living);

  // Place overview camera south of the apartment looking north into living room
  const cameraSouth: [number, number] = [focus[0], 16];
  const cutSouth = computeCutawayWalls(project, cameraSouth, 'living', focus, 'smart');
  assert.ok(cutSouth.size > 0, 'cuts foreground walls between south camera and living room');
  assert.ok(cutSouth.size < project.walls.length, 'preserves far backdrop walls at full height');

  // Classic cuts all walls; full cuts none
  assert.equal(computeCutawayWalls(project, cameraSouth, 'living', focus, 'classic').size, project.walls.length);
  assert.equal(computeCutawayWalls(project, cameraSouth, 'living', focus, 'full').size, 0);

  // Apply to a real shell and verify hidden upper wall meshes cannot intercept visibleSurfacePick
  const root = new THREE.Group();
  buildSceneShell(root, project, variant, 'furnished', '3d', 4, () => {}, 'smart');
  applyWallCutaway(root, cutSouth);

  let hiddenUpper = 0;
  let visibleUpper = 0;
  let hiddenWallMesh: THREE.Mesh | null = null;
  root.traverse(obj => {
    if (obj.userData?.cutawayUpper) {
      if (obj.visible) visibleUpper++;
      else {
        hiddenUpper++;
        if (obj instanceof THREE.Mesh && obj.userData.wallRooms) hiddenWallMesh = obj;
      }
    }
  });
  assert.ok(hiddenUpper > 0 && visibleUpper > 0, 'both cut foreground and full-height far walls exist');
  assert.ok(hiddenWallMesh, 'found hidden foreground upper wall mesh');

  // visibleSurfacePick must ignore hidden upper wall intersections
  const fakeHit = { object: hiddenWallMesh!, point: new THREE.Vector3(), face: { normal: new THREE.Vector3(0, 0, 1) } } as unknown as THREE.Intersection;
  assert.equal(visibleSurfacePick([fakeHit]), null);
});

test('wall segments anchor texture UV offsets in physical metres and window daylight uses edited aperture heights & room priority', t => {
  stubBrowserTextures(t);
  const project = createProject();
  const variant = project.variants[0];
  const root = new THREE.Group();
  buildSceneShell(root, project, variant, 'furnished', '3d', 4, () => {}, 'smart');

  // Verify upper wall bands above SMART_CUT_HEIGHT_M carry non-zero vertical physical UV offsets
  let hasPhysicalVerticalOffset = false;
  root.traverse(obj => {
    if (obj instanceof THREE.Mesh && obj.userData?.cutawayUpper && Array.isArray(obj.material)) {
      for (const m of obj.material) {
        if (m instanceof THREE.MeshStandardMaterial && m.map && m.map.offset.y > .01) {
          hasPhysicalVerticalOffset = true;
        }
      }
    }
  });
  assert.ok(hasPhysicalVerticalOffset, 'upper wall spans offset texture V by physical elevation to preserve grout continuity');

  // Edit the window belonging specifically to living room to a higher sill/head and check local fill responds
  const livingWin = project.walls
    .flatMap(w => (w.openings ?? []).filter(o => o.kind === 'window').map(o => ({ w, o })))
    .find(({ w, o }) => wallFaceSpans(w, project, o.start, o.end).some(f => f.positive === 'living' || f.negative === 'living'))!;
  assert.ok(livingWin, 'living room has a window');
  livingWin.o.sillHeight = 1.2;
  livingWin.o.headHeight = 2.6;

  const dayGroup = sceneLighting(project, variant, 'balanced', 'living');
  const fills = dayGroup.children.filter(c => c.name === 'approximate-window-daylight') as THREE.PointLight[];
  assert.ok(fills.length > 0);
  const livingFills = fills.filter(f => f.userData.roomId === 'living');
  assert.ok(livingFills.length > 0, 'prioritizes selected room window daylight');
  assert.ok(
    livingFills.some(f => Math.abs(f.position.y - 1.9) < .05),
    `expected an edited living window midpoint ~1.9m, got ${livingFills.map(f => f.position.y).join(', ')}`,
  );
});

test('buildDecisionTour derives a multi-step story including entry, top audit finding, and seated living view', () => {
  const project = createProject();
  const variant = project.variants[0];
  const shots = buildDecisionTour(project, variant, 1.74);

  assert.ok(shots.length >= 4, `expected at least 4 tour shots, got ${shots.length}`);
  assert.equal(shots[0].roomId, 'entry');
  assert.ok(shots.some(s => s.action === 'audit'), 'includes actionable audit finding shot');
  assert.ok(shots.some(s => s.roomId === 'living' && s.seated), 'includes seated living room sightline shot');
  for (const s of shots) {
    assert.ok(Number.isFinite(s.point[0]) && Number.isFinite(s.point[1]) && Number.isFinite(s.yaw));
    assert.ok(s.title.length > 4 && s.subtitle.length > 10);
  }
});
