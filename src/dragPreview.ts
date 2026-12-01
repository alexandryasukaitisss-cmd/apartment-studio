import {
  type Project, type Variant, type Point, type Furniture, type ElectricalPoint, type EngineeringItem,
  boundElectricalPoint, doorwayObstructions, fitsFurniture, furnitureFootprint, placedFurniture, polygonDistance,
} from './model';

export type DragKind = 'furniture' | 'electrical' | 'engineering';
export interface DragInput { kind: DragKind; id: string; x: number; z: number; snap: boolean }
type Line = [Point, Point];
export type DragPose =
  | { kind: 'furniture'; item: Furniture }
  | { kind: 'electrical'; item: ElectricalPoint }
  | { kind: 'engineering'; item: EngineeringItem };
export type TransientDrag = DragPose & {
  guide?: Line;
  clearance: { name: 'стены' | 'предмета' | 'проёма'; cm: number };
  doorBlocked: boolean;
};

function neighbourEdges(p: Project, furniture: Furniture[], item: Furniture, x: number, z: number) {
  const shape = furnitureFootprint(item, p.scale);
  // Preserve wall snaps. A wall owns an axis if it already displaced the pointer.
  const lockX = Math.abs(item.x - x) > 1e-6, lockZ = Math.abs(item.z - z) > 1e-6;
  let gap = .08 / p.scale;
  let snapped = item, guide: Line | undefined;
  for (const other of furniture) {
    if (other.id === item.id || other.roomId !== item.roomId || other.kind === 'rug' || other.kind === 'person') continue;
    if (Math.min((item.elevation ?? 0) + item.height, (other.elevation ?? 0) + other.height)
      <= Math.max(item.elevation ?? 0, other.elevation ?? 0)) continue;
    const poly = furnitureFootprint(other, p.scale);
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const length = Math.hypot(b[0]-a[0], b[1]-a[1]);
      const ux = (b[0]-a[0])/length, uz = (b[1]-a[1])/length;
      if ((lockX && Math.abs(uz) > 1e-6) || (lockZ && Math.abs(ux) > 1e-6)) continue;
      for (let j = 0; j < shape.length; j++) {
        const c = shape[j], d = shape[(j + 1) % shape.length];
        if ((d[0]-c[0])*ux + (d[1]-c[1])*uz >= 0) continue; // Facing edges, not the already-flush side.
        if (Math.abs((d[0]-c[0])*uz - (d[1]-c[1])*ux) > 1e-6) continue;
        const t = (pt: Point) => (pt[0]-a[0])*ux + (pt[1]-a[1])*uz;
        const t0 = Math.min(t(c),t(d)), t1 = Math.max(t(c),t(d));
        if (t0 > length + .20/p.scale || t1 < -.20/p.scale) continue;
        const delta = -(a[0]-c[0])*uz + (a[1]-c[1])*ux;
        if (Math.abs(delta) >= gap) continue;
        const candidate = {...item, x:item.x - uz*delta, z:item.z + ux*delta};
        if (!fitsFurniture(candidate,p)) continue;
        const along = (at:number): Point => [a[0]+ux*at, a[1]+uz*at];
        guide = [along(Math.min(0,t0)), along(Math.max(length,t1))];
        gap = Math.abs(delta);
        snapped = candidate;
      }
    }
  }
  return { item:snapped, guide };
}

/** Resolve one immutable item. No project clone, writes, validation of unrelated objects or history. */
export function resolveDrag(p: Project, input: DragInput): TransientDrag {
  const v = p.variants.find(v => v.id === p.activeVariantId)!;
  const { kind, id, x, z, snap } = input;
  if (!Number.isFinite(x) || !Number.isFinite(z)) throw Error('Некорректное положение на плане.');
  let pose: DragPose & { guide?: Line };
  if (kind === 'furniture') {
    const old = v.furniture.find(f => f.id === id);
    if (!old) throw Error('Предмет больше не выбран.');
    const item = placedFurniture(p, old, x, z, snap);
    pose = {kind, ...(snap ? neighbourEdges(p,v.furniture,item,x,z) : {item})};
  } else if (kind === 'electrical') {
    const old = v.electrical.points.find(pt => pt.id === id);
    if (!old) throw Error('Точка больше не выбрана.');
    pose = {kind, item:boundElectricalPoint({...old,x,z},p)};
  } else {
    const old = v.engineering?.items.find(it => it.id === id);
    if (!old) throw Error('Отметка больше не выбрана.');
    const bounded = boundElectricalPoint({id,roomId:old.roomId,type:'socket',height:0,x,z},p);
    pose = {kind, item:{...old,x:bounded.x,z:bounded.z}};
  }
  const room = p.rooms.find(r => r.id === pose.item.roomId)!;
  const shape: Point[] = pose.kind === 'furniture' ? furnitureFootprint(pose.item,p.scale) : [[pose.item.x,pose.item.z]];
  let name: TransientDrag['clearance']['name'] = 'стены', distance = Infinity, wallGuide: Line | undefined;
  for (let i = 0; i < room.polygon.length; i++) {
    const line: Line = [room.polygon[i],room.polygon[(i+1)%room.polygon.length]];
    const d = polygonDistance(shape,line);
    if (d < distance) { distance = d; wallGuide = line; }
  }
  for (const f of v.furniture) {
    if (f.id === id || f.roomId !== room.id || f.kind === 'rug' || f.kind === 'person') continue;
    const d = polygonDistance(shape,furnitureFootprint(f,p.scale));
    if (d < distance) { distance = d; name = 'предмета'; }
  }
  for (const w of p.walls) {
    if (!w.rooms.includes(room.id)) continue;
    const len = Math.hypot(w.b[0]-w.a[0],w.b[1]-w.a[1]);
    if (!len) continue;
    const at = (u:number):Point => [w.a[0]+(w.b[0]-w.a[0])*u/len,w.a[1]+(w.b[1]-w.a[1])*u/len];
    for (const o of w.openings ?? []) if (o.kind === 'door') {
      const d = polygonDistance(shape,[at(o.start),at(o.end)]);
      if (d <= distance + 1e-8) { distance = d; name = 'проёма'; }
    }
  }
  return {...pose, guide:pose.guide ?? (snap && name === 'стены' && distance*p.scale <= .12 ? wallGuide : undefined),
    clearance:{name,cm:Math.round(distance*p.scale*100)},
    doorBlocked:pose.kind === 'furniture' && doorwayObstructions(p,[pose.item]).length > 0};
}

/** Shallow presentation view; only the affected collection changes identity. */
export function projectDrag(v: Variant, d: DragPose | null): Variant {
  if (!d) return v;
  if (d.kind === 'furniture') return {...v, furniture:v.furniture.map(f => f.id === d.item.id ? d.item : f)};
  if (d.kind === 'electrical') return {...v,electrical:{...v.electrical,points:v.electrical.points.map(pt => pt.id === d.item.id ? d.item : pt)}};
  return {...v,engineering:{...v.engineering!,items:v.engineering!.items.map(it => it.id === d.item.id ? d.item : it)}};
}

export function commitDrag(draft: Project, input: DragInput) {
  const i = draft.variants.findIndex(v => v.id === draft.activeVariantId);
  draft.variants[i] = projectDrag(draft.variants[i], resolveDrag(draft,input));
}

/** One document-free input sample per paint; drop/cancel discard any outstanding sample. */
export function dragFrameQueue<T>(consume: (value: T) => void, request: (run: () => void) => number, cancel: (id: number) => void) {
  let frame: number | null = null, latest: T;
  return {
    push(value: T) {
      latest = value;
      if (frame !== null) return;
      frame = request(() => { frame = null; consume(latest); });
    },
    clear() {
      if (frame !== null) cancel(frame);
      frame = null;
    },
  };
}
