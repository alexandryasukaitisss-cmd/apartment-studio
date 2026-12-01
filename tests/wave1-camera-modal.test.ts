import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { captureOrbitTarget, restoreOverview } from '../src/overviewPose';
import { isolateModalKey } from '../src/modalKeys';
import { createProject, parseProject } from '../src/model';
import VariantCompare from '../src/VariantCompare';

test('overview bookmarks preserve a panned orbit target and physical height at every project scale', () => {
  for (const scale of [.75, 1, 1.4]) {
    const eye = { x: 8, y: 7, z: 12 }, target = { x: 2, y: .8, z: -2 };
    const restored = restoreOverview({ pos: captureOrbitTarget(eye, scale), target: captureOrbitTarget(target, scale) }, scale, 4);
    assert.ok(Math.hypot(restored.position[0] - 8, restored.position[1] - 7, restored.position[2] - 12) < 1e-10);
    assert.ok(Math.hypot(restored.target[0] - 2, restored.target[1] - .8, restored.target[2] + 2) < 1e-10);
  }
});

test('legacy v1 overview without a target restores its saved view direction at non-unit scale', () => {
  const p = createProject();
  p.variants[0].savedViews = [{ id: 'old', name: 'Панорама', mode: '3d', roomId: 'living', pos: [1, 2, 3], yaw: Math.PI / 2, pitch: 0 }];
  const [legacy] = parseProject(JSON.stringify(p)).variants[0].savedViews!;
  const pose = restoreOverview(legacy, 2, 5);
  assert.deepEqual(pose.position, [2, 2, 6]);
  assert.ok(Math.hypot(pose.target[0] + 3, pose.target[1] - 2, pose.target[2] - 6) < 1e-10);
  for (const bad of [{ target: [1, '2', 3] }, { yaw: '1' }, { pitch: null }]) {
    p.variants[0].savedViews = [{ ...legacy, ...bad } as typeof legacy];
    assert.throws(() => parseProject(JSON.stringify(p)), /ракурс/);
  }
});

test('modal shortcuts cannot reach project handlers; text fields keep native editing, Escape closes only the modal', () => {
  let closed = 0;
  for (const editable of [false, true]) {
    for (const key of ['Delete', 'Backspace', 'z', '[', ']', 'Escape', 'a']) {
      let stopped = false, prevented = false;
      const event = { key, ctrlKey: key === 'z', metaKey: false, code: '', preventDefault() { prevented = true; }, stopImmediatePropagation() { stopped = true; } };
      isolateModalKey(event, editable, () => { closed++; });
      assert.equal(stopped, key === 'Escape' || (!editable && key !== 'a'));
      assert.equal(prevented, stopped);
    }
  }
  assert.equal(closed, 2);
});

test('single-variant comparison offers an explicit copy, renders no comparison canvases, and never invokes the edit on opening', () => {
  const project = createProject();
  const before = JSON.stringify(project);
  const html = renderToStaticMarkup(createElement(VariantCompare, {
    project, roomId: 'living', stage: 'furnished', onClose() {}, onDuplicate() { throw Error('unrequested edit'); },
  }));
  assert.match(html, /Создать копию для сравнения/);
  assert.doesNotMatch(html, /compare-viewport/);
  assert.equal(JSON.stringify(project), before);
});
