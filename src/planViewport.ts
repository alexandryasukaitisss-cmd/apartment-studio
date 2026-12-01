import type { Point } from './model';

export interface Bounds { x: number; z: number; w: number; h: number }
export interface Size { w: number; h: number }
export interface PlanView { cx: number; cz: number; zoom: number }
export const MAX_PLAN_ZOOM = 12;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export function initialView(home: Bounds): PlanView {
  return { cx: home.x + home.w / 2, cz: home.z + home.h / 2, zoom: 1 };
}
/** ViewBox matches the SVG aspect. All projections below use CSS pixels, never backing-store pixels. */
export function displayBox(home: Bounds, size: Size, v: PlanView): Bounds {
  const unit = Math.max(home.w / size.w, home.h / size.h) / v.zoom;
  const w = size.w * unit, h = size.h * unit;
  return { x: v.cx - w / 2, z: v.cz - h / 2, w, h };
}
function bounded(home: Bounds, size: Size, v: PlanView): PlanView {
  const box = displayBox(home,size,v);
  // Keep at least a fifth of the smaller of the sheet and viewport within reach.
  const padX=Math.min(box.w,home.w)*.2, padZ=Math.min(box.h,home.h)*.2;
  return {...v, cx:clamp(v.cx,home.x-box.w/2+padX,home.x+home.w+box.w/2-padX),
    cz:clamp(v.cz,home.z-box.h/2+padZ,home.z+home.h+box.h/2-padZ)};
}
export function pinchView(home: Bounds, size: Size, v: PlanView, factor: number, fromPx: Point, toPx: Point): PlanView {
  const box = displayBox(home,size,v);
  const zoom = clamp(v.zoom * factor, 1, MAX_PLAN_ZOOM);
  const unit = box.w / size.w, nextUnit = unit * v.zoom / zoom;
  return bounded(home,size,{zoom, cx:box.x + fromPx[0]*unit - (toPx[0]-size.w/2)*nextUnit,
    cz:box.z + fromPx[1]*unit - (toPx[1]-size.h/2)*nextUnit});
}
export function zoomAt(home: Bounds, size: Size, v: PlanView, factor: number, px: Point) {
  return pinchView(home,size,v,factor,px,px);
}
export function panBy(home: Bounds, size: Size, v: PlanView, dx: number, dy: number) {
  const unit = displayBox(home,size,v).w / size.w;
  return bounded(home,size,{...v, cx:v.cx-dx*unit, cz:v.cz-dy*unit});
}
export function focusRoom(home: Bounds, size: Size, polygon: Point[]): PlanView {
  const xs=polygon.map(p=>p[0]), zs=polygon.map(p=>p[1]);
  const x=Math.min(...xs), z=Math.min(...zs), w=Math.max(...xs)-x, h=Math.max(...zs)-z;
  const whole=displayBox(home,size,initialView(home));
  return bounded(home,size,{cx:x+w/2,cz:z+h/2,zoom:clamp(Math.min(whole.w/(w*1.25),whole.h/(h*1.25)),1,MAX_PLAN_ZOOM)});
}
