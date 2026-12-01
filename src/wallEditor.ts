import { type Project, type Variant, type Point, type EngineeringItem, boundElectricalPoint, boundFurniture, fitsFurniture } from './model';
import { type OpeningInfo } from './openings';
import { wallFaceSpans } from './wallSides';
import { type DragPose } from './dragPreview';

export type WallItem = { kind: DragPose['kind']; id: string };
export type WallEdit = WallItem & { u: number; height: number };
export const sameWallItem = (a: WallItem | null, b: WallItem) => a?.kind === b.kind && a.id === b.id;
export const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(max, x));

/** Looking out of the selected room towards its wall: right on paper is right in the room. */
export function wallFrame(p: Project, rw: OpeningInfo, roomId: string) {
  const { wall, length, faceStart, faceEnd } = rw;
  if (!length || faceEnd <= faceStart) return null;
  const span = wallFaceSpans(wall, p, faceStart, faceEnd).find(s => s.positive === roomId || s.negative === roomId);
  if (!span) return null;
  const sign = span.positive === roomId ? 1 : -1;
  const tx = (wall.b[0] - wall.a[0]) / length, tz = (wall.b[1] - wall.a[1]) / length;
  const left = sign === 1 ? faceStart : faceEnd;
  const ox = wall.a[0] + left * tx, oz = wall.a[1] + left * tz;
  return {
    lengthM: (faceEnd - faceStart) * p.scale,
    along: (t: number) => sign * (t - left) * p.scale,
    project: ([x, z]: Point) => ({
      uM: sign * ((x - ox) * tx + (z - oz) * tz) * p.scale,
      offsetM: sign * (-(x - ox) * tz + (z - oz) * tx) * p.scale,
    }),
    point: (u: number, offsetM: number): Point => [
      ox + sign * (u * tx - offsetM * tz) / p.scale,
      oz + sign * (u * tz + offsetM * tx) / p.scale,
    ],
  };
}
export type WallFrame = NonNullable<ReturnType<typeof wallFrame>>;

export function engineeringHeight(item: EngineeringItem, ceiling: number) {
  if (item.height !== undefined) return item.height;
  switch (item.type) {
    case 'drain': return .008;
    case 'radiator': return .42;
    case 'manifold': return 1.1;
    case 'ac': return Math.min(ceiling - .25, 2.45);
    case 'riser': return 0; // base of the full-height pipe
  }
}

/** Move parallel to the face, preserving stand-off, item identity, room and active variant. */
export function resolveWallEdit(project: Project, variant: Variant, frame: WallFrame, roomId: string, edit: WallEdit): DragPose {
  if (![edit.u, edit.height].every(Number.isFinite)) throw Error('Введите расстояние и высоту в сантиметрах.');
  const roomPoint = (item: { x: number; z: number; roomId: string }) => {
    if (item.roomId !== roomId) throw Error('Предмет относится к другой комнате.');
    const { uM, offsetM } = frame.project([item.x, item.z]);
    const u = clamp(edit.u, 0, frame.lengthM);
    return Math.abs(u - uM) < 1e-10 ? [item.x, item.z] as Point : frame.point(u, offsetM);
  };
  if (edit.kind === 'furniture') {
    const old = variant.furniture.find(f => f.id === edit.id);
    if (!old) throw Error('Предмет не найден.');
    const [x, z] = roomPoint(old);
    const item = boundFurniture({ ...old, x, z, elevation: clamp(edit.height, 0, Math.max(0, project.ceilingHeight - old.height)) }, project);
    if (!fitsFurniture(item, project)) throw Error('Предмет не помещается в комнате.');
    return { kind: edit.kind, item };
  }
  const height = clamp(edit.height, 0, project.ceilingHeight);
  if (edit.kind === 'electrical') {
    const old = variant.electrical.points.find(p => p.id === edit.id);
    if (!old) throw Error('Точка не найдена.');
    const [x, z] = roomPoint(old);
    return { kind: edit.kind, item: boundElectricalPoint({ ...old, x, z, height }, project) };
  }
  const old = variant.engineering?.items.find(i => i.id === edit.id);
  if (!old) throw Error('Инженерная отметка не найдена.');
  const [x, z] = roomPoint(old);
  const bounded = boundElectricalPoint({ ...old, type: 'socket', x, z, height }, project);
  return { kind: edit.kind, item: { ...old, x: bounded.x, z: bounded.z, height } };
}
