import { type Point, type Project, type Variant, type Furniture, center, canWalk, inside, furnitureFootprint } from './model';

export const OVERVIEW_FOV = 42;
export const WALK_FOV = 74;

/** PerspectiveCamera.fov is vertical degrees; the plan draws horizontal radians. */
export const horizontalFov = (verticalDegrees: number, aspect: number) =>
  2 * Math.atan(Math.tan(verticalDegrees * Math.PI / 360) * aspect);

/** Preserve a clear click exactly. Otherwise sample outwards in physical centimetres,
 * nearest ring first. A sealed room has no valid destination; never teleport to its centre. */
export function nearestWalkPoint(project: Project, furniture: Furniture[], roomId: string, from: Point,
  direction: Point = [0, -1]): Point | null {
  const room = project.rooms.find(r => r.id === roomId);
  if (!room) return null;
  const clear = (pt: Point) => inside(pt, room.polygon) && canWalk(pt, project, furniture);
  if (clear(from)) return from;
  const radius = Math.max(...room.polygon.map(pt => Math.hypot(pt[0] - from[0], pt[1] - from[1])));
  const step = Math.max(.075 / project.scale, radius / 120);
  const preferred = Math.atan2(direction[1], direction[0]);
  for (let ring = 1; ring <= Math.ceil(radius / step); ring++) {
    const dist = ring * step, n = Math.ceil(2 * Math.PI * ring);
    for (let i = 0; i < n; i++) {
      const offset = (i % 2 ? 1 : -1) * Math.ceil(i / 2);
      const angle = preferred + offset * 2 * Math.PI / n;
      const point: Point = [from[0] + Math.cos(angle) * dist, from[1] + Math.sin(angle) * dist];
      if (clear(point)) return point;
    }
  }
  return null;
}

export function standUpDestination(project: Project, furniture: Furniture[], roomId: string,
  seat: Point, direction: Point, eye: number) {
  const point = nearestWalkPoint(project, furniture, roomId, seat, direction);
  return point && { point, eye: Math.min(project.ceilingHeight - .25, eye) };
}

/** Start on a free perimeter point and face the room interior instead of the nearest wall. */
export function roomWalkView(project: Project, variant: Variant, roomId: string) {
  const room = project.rooms.find(r => r.id === roomId)!;
  const target = center(room);
  const xs = room.polygon.map(p => p[0]);
  const zs = room.polygon.map(p => p[1]);
  const furniture = variant.furniture.filter(f => f.roomId === roomId && f.kind !== 'platform' && (f.elevation ?? 0) < 1.72 && (f.elevation ?? 0) + f.height > .1);
  const candidates: Point[] = [];
  for (let x = Math.min(...xs) + .26; x < Math.max(...xs) - .2; x += .2) {
    for (let z = Math.min(...zs) + .26; z < Math.max(...zs) - .2; z += .2) {
      const point: Point = [x, z];
      if (!inside(point, room.polygon) || !canWalk(point, project)) continue;
      if (furniture.some(f => inside(point, furnitureFootprint({ ...f, width: f.width + .22, depth: f.depth + .22 }, project.scale)))) continue;
      candidates.push(point);
    }
  }
  // Bias toward the lower side of the photo so the entry view looks across the room.
  candidates.sort((a, b) => {
    const score = (p: Point) => Math.hypot(p[0] - target[0], p[1] - target[1]) + (p[1] - target[1]) * .18;
    return score(b) - score(a);
  });
  const point = candidates[0] ?? target;
  return {
    point,
    yaw: Math.atan2(-(target[0] - point[0]), -(target[1] - point[1])),
    pitch: -.14,
    eyeHeight: 1.6,
    fov: WALK_FOV,
  };
}
