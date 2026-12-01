import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProject, canWalk, center, makeFurniture, type Point } from '../src/model';
import { horizontalFov, nearestWalkPoint, standUpDestination } from '../src/walkCamera';

test('horizontal cone uses camera aspect and vertical projection, in radians', () => {
  for (const aspect of [.4, 1, 2.4]) {
    const half = horizontalFov(74, aspect) / 2;
    assert.ok(Math.abs(Math.tan(half) / aspect - Math.tan(37 * Math.PI / 180)) < 1e-10);
  }
});
test('mini-plan retains a free click; blocked clicks project to the same room and never return unsafe fallbacks', () => {
  const p = createProject(), room = p.rooms[0], pt = center(room);
  for (const scale of [.5, 1, 2]) {
    p.scale = scale;
    assert.deepEqual(nearestWalkPoint(p, [], room.id, pt), pt);
    const sofa = {...makeFurniture('sofa', room.id, ...pt), width: 1, depth: .6};
    const safe = nearestWalkPoint(p, [sofa], room.id, pt);
    assert.ok(safe && canWalk(safe, p, [sofa]));
    assert.ok(Math.hypot(safe[0] - pt[0], safe[1] - pt[1]) <= .3 / scale + .18 + .09 / scale);
    assert.equal(nearestWalkPoint(p, [{...sofa, width: 100, depth: 100}], room.id, pt), null);
  }
  assert.equal(nearestWalkPoint(p, [], 'missing', pt), null);
});
test('first movement from seated height restores standing eye and picks a free exit toward input', () => {
  const p = createProject(), room = p.rooms[0], seat = center(room);
  const sofa = {...makeFurniture('sofa', room.id, ...seat), width: 1, depth: .6};
  const landing = standUpDestination(p, [sofa], room.id, seat, [0,1], 1.74);
  assert.ok(landing && canWalk(landing.point, p, [sofa]));
  assert.ok(landing.point[1] > seat[1]);
  assert.equal(landing.eye, 1.74);
  const open: Point = [landing.point[0], landing.point[1]];
  assert.deepEqual(standUpDestination(p, [], room.id, open, [1,0], 1.6)?.point, open);
});
