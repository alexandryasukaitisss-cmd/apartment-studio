import { useLayoutEffect, useRef, useState, type RefObject, type MutableRefObject } from 'react';
import { displayBox, initialView, panBy, pinchView, zoomAt, type Bounds, type PlanView, type Size } from './planViewport';
import type { Point } from './model';

/** Background gestures are observed in bubble phase. Draggable symbols take the pointer first. */
export function usePlanNavigation(svg: RefObject<SVGSVGElement | null>, home: Bounds, mini: boolean, measure: boolean,
  editing: RefObject<unknown>, suppressClick: MutableRefObject<boolean>) {
  const [size, setSize] = useState<Size>({w:home.w,h:home.h});
  const [view, setView] = useState<PlanView>(() => initialView(home));
  const current = useRef(view), sizeRef = useRef(size);
  const pointers = useRef(new Map<number, {start:Point; pos:Point}>());
  const moving = useRef(false);
  const update = (v: PlanView) => {current.current=v; setView(v);};
  useLayoutEffect(() => {
    const el=svg.current;
    if (!el || mini) return;
    const measureSize=() => {
      const r=el.getBoundingClientRect();
      if (r.width && r.height) { const s={w:r.width,h:r.height}; sizeRef.current=s; setSize(s); }
    };
    measureSize();
    const observer=new ResizeObserver(measureSize);
    observer.observe(el);
    update(initialView(home));
    return () => observer.disconnect();
  }, [home, mini, svg]);
  useLayoutEffect(() => {
    const el=svg.current;
    if (!el || mini) return;
    const frame = { id: null as number | null };
    // Update geometry at most once per display frame without losing wheel/pinch deltas.
    const schedule = (v:PlanView) => {
      current.current=v;
      if (frame.id === null) frame.id=requestAnimationFrame(() => {frame.id=null; setView(current.current);});
    };
    const relative = (x:number,y:number):Point => { const r=el.getBoundingClientRect(); return [x-r.left,y-r.top]; };
    const wheel = (e:WheelEvent) => {
      if (editing.current || pointers.current.size) return;
      e.preventDefault();
      const delta=e.deltaY*(e.deltaMode===1 ? 16 : e.deltaMode===2 ? sizeRef.current.h : 1);
      const factor=Math.exp(-Math.max(-180,Math.min(180,delta))*(e.ctrlKey ? .009 : .0025));
      schedule(zoomAt(home,sizeRef.current,current.current,factor,relative(e.clientX,e.clientY)));
    };
    // Safari/WKWebView reports trackpad pinch as GestureEvent instead of ctrl+wheel.
    let nativeScale=1;
    const gesture = (event:Event) => {
      const e=event as Event & {scale?:number;clientX?:number;clientY?:number};
      if (editing.current || pointers.current.size>=2 || !e.scale || !Number.isFinite(e.scale)) return;
      e.preventDefault();
      if (e.type==='gesturestart') { nativeScale=e.scale; return; }
      const s=sizeRef.current;
      const anchor:Point = typeof e.clientX==='number' && typeof e.clientY==='number' ? relative(e.clientX,e.clientY) : [s.w/2,s.h/2];
      schedule(zoomAt(home,s,current.current,e.scale/nativeScale,anchor));
      nativeScale=e.scale;
    };
    const points=pointers.current;
    const down = (e:PointerEvent) => {
      // Native SVG listeners run before React's delegated pointerdown. Never take a candidate editor.
      if (measure || editing.current || e.button !== 0 || points.size >= 2 ||
        (e.target instanceof Element && e.target.closest('[data-plan-editable]'))) return;
      if (points.size === 0) {moving.current=false;suppressClick.current=false;}
      const pos=relative(e.clientX,e.clientY);
      points.set(e.pointerId,{start:pos,pos});
      if (points.size===2) {
        moving.current=true;
        for (const id of points.keys()) el.setPointerCapture(id);
      }
    };
    const move = (e:PointerEvent) => {
      const p=points.get(e.pointerId);
      if (!p) return;
      const pos=relative(e.clientX,e.clientY);
      const other=[...points.entries()].find(([id])=>id!==e.pointerId)?.[1];
      if (other) {
        const d=(a:Point)=>Math.hypot(a[0]-other.pos[0],a[1]-other.pos[1]);
        const mid=(a:Point):Point=>[(a[0]+other.pos[0])/2,(a[1]+other.pos[1])/2];
        if (d(p.pos)>1 && d(pos)>1) schedule(pinchView(home,sizeRef.current,current.current,d(pos)/d(p.pos),mid(p.pos),mid(pos)));
      } else {
        if (!moving.current && Math.hypot(pos[0]-p.start[0],pos[1]-p.start[1])<4) return;
        moving.current=true;
        el.setPointerCapture(e.pointerId);
        schedule(panBy(home,sizeRef.current,current.current,pos[0]-p.pos[0],pos[1]-p.pos[1]));
      }
      p.pos=pos;
      e.preventDefault();
      el.classList.add('is-panning');
    };
    const end = (e:PointerEvent) => {
      if (!points.delete(e.pointerId)) return;
      if (moving.current) suppressClick.current=true;
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      if (!points.size) {moving.current=false;el.classList.remove('is-panning');}
    };
    const clear=() => {
      const ids=[...points.keys()];points.clear();moving.current=false;el.classList.remove('is-panning');
      for (const id of ids) if (el.hasPointerCapture(id)) el.releasePointerCapture(id);
    };
    el.addEventListener('wheel',wheel,{passive:false});
    el.addEventListener('gesturestart',gesture,{passive:false});
    el.addEventListener('gesturechange',gesture,{passive:false});
    el.addEventListener('pointerdown',down);
    window.addEventListener('pointermove',move);
    window.addEventListener('pointerup',end);
    window.addEventListener('pointercancel',end);
    el.addEventListener('lostpointercapture',end);
    window.addEventListener('blur',clear);
    return () => {
      if (frame.id!==null) cancelAnimationFrame(frame.id);
      clear();
      el.removeEventListener('wheel',wheel); el.removeEventListener('gesturestart',gesture); el.removeEventListener('gesturechange',gesture);
      el.removeEventListener('pointerdown',down); window.removeEventListener('pointermove',move);
      window.removeEventListener('pointerup',end);window.removeEventListener('pointercancel',end);
      el.removeEventListener('lostpointercapture',end);window.removeEventListener('blur',clear);
    };
  },[home,mini,measure,svg,editing,suppressClick]);
  return {view, update, size, box:mini ? home : displayBox(home,size,view), pointers};
}
