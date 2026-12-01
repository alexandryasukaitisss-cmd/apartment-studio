import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initialView, displayBox, zoomAt, panBy, focusRoom, pinchView, type Bounds, type Size } from '../src/planViewport';
const home: Bounds = { x: -1, z: -2, w: 12, h: 18 };
const size: Size = {w: 600, h: 420};
const eq = (a: number,b: number) => assert.ok(Math.abs(a-b) < 1e-8, `${a} vs ${b}`);
const worldAt = (v: ReturnType<typeof initialView>, px: number, py: number) => {
  const b = displayBox(home,size,v);
  return [b.x + b.w * px / size.w, b.z + b.h * py / size.h];
};
test('zoom keeps the cursor world point fixed even in landscape letterboxing', () => {
  const v=initialView(home), before=worldAt(v,240,100);
  const next=zoomAt(home,size,v,2,[240,100]), after=worldAt(next,240,100);
  eq(before[0],after[0]); eq(before[1],after[1]); eq(next.zoom,2);
});
test('pinch combines zoom with translation of the midpoint; a pan shifts by screen pixels', () => {
  const v=initialView(home), before=worldAt(v,180,200);
  const next=pinchView(home,size,v,1.5,[180,200],[220,180]);
  const after=worldAt(next,220,180);
  eq(before[0],after[0]); eq(before[1],after[1]);
  const moved=panBy(home,size,v,40,30), movedWorld=worldAt(moved,220,230);
  eq(before[0],movedWorld[0]); eq(before[1],movedWorld[1]);
});
test('fitting a compact room centers it in a narrow pane and keeps its complete footprint visible', () => {
  const size={w:280,h:330};
  const v=focusRoom(home,size,[[1,2],[3,2],[3,4],[1,4]]);
  const b=displayBox(home,size,v);
  eq(v.cx,2); eq(v.cz,3); assert.ok(v.zoom>2);
  assert.ok(b.x<1 && b.x+b.w>3 && b.z<2 && b.z+b.h>4);
  const scale=zoomAt(home,size,v,1e6,[140,165]).zoom;
  assert.ok(Number.isFinite(scale) && scale<=16);
});
