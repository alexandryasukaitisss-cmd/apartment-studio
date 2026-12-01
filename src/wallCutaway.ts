import * as THREE from 'three';
import { type Point, type Project, type Wall, roomInteriorTarget } from './model';

export type CutawayStyle = 'smart' | 'classic' | 'full';

export const SMART_CUT_HEIGHT_M = .38;
export const CLASSIC_CUT_HEIGHT_M = 1.18;

function segmentsIntersect(a: Point, b: Point, c: Point, d: Point): boolean {
  const rX = b[0] - a[0], rZ = b[1] - a[1];
  const sX = d[0] - c[0], sZ = d[1] - c[1];
  const denom = rX * sZ - rZ * sX;
  if (Math.abs(denom) < 1e-8) return false;
  const qpX = c[0] - a[0], qpZ = c[1] - a[1];
  const t = (qpX * sZ - qpZ * sX) / denom;
  const u = (qpX * rZ - qpZ * rX) / denom;
  return t > .02 && t < .98 && u > -.02 && u < 1.02;
}

function signedSide(wall: Wall, pt: Point): number {
  const len = Math.hypot(wall.b[0] - wall.a[0], wall.b[1] - wall.a[1]);
  if (!len) return 0;
  const ux = (wall.b[0] - wall.a[0]) / len;
  const uz = (wall.b[1] - wall.a[1]) / len;
  const nx = -uz, nz = ux;
  return (pt[0] - wall.a[0]) * nx + (pt[1] - wall.a[1]) * nz;
}

/**
 * Determine which walls stand between the overview camera and the active focus
 * (selected room or furniture) so foreground walls drop cleanly while far
 * backdrop walls remain full ceiling height to show tall cabinets, TVs & paint.
 */
export function computeCutawayWalls(
  project: Project,
  cameraXZ: Point,
  selectedRoomId: string,
  focusOverride?: Point | null,
  style: CutawayStyle = 'smart',
): Set<number> {
  const cut = new Set<number>();
  if (style === 'full') return cut;
  if (style === 'classic') {
    project.walls.forEach((_, idx) => cut.add(idx));
    return cut;
  }

  const room = project.rooms.find(r => r.id === selectedRoomId) ?? project.rooms[0];
  const focus: Point = focusOverride ?? (room ? roomInteriorTarget(room) : [4.5, 6]);

  // Sample sight rays to the focus plus inset vertices of the active room
  // so wide partitions blocking a room corner also drop out of the way.
  const targets: Point[] = [focus];
  if (room) {
    for (const v of room.polygon) {
      targets.push([
        focus[0] + (v[0] - focus[0]) * .65,
        focus[1] + (v[1] - focus[1]) * .65,
      ]);
    }
  }

  // Apartment centroid helps cut exterior front-facing perimeter walls cleanly
  // even when inspecting a room near the opposite edge.
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const r of project.rooms) {
    for (const [x, z] of r.polygon) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
  }
  const aptCenter: Point = [(minX + maxX) / 2, (minZ + maxZ) / 2];

  project.walls.forEach((wall, wallIndex) => {
    const len = Math.hypot(wall.b[0] - wall.a[0], wall.b[1] - wall.a[1]);
    if (len < .02) return;

    // 1. Direct sightline occlusion from camera to active focus / room interior.
    for (const target of targets) {
      if (segmentsIntersect(cameraXZ, target, wall.a, wall.b)) {
        cut.add(wallIndex);
        return;
      }
    }

    // 2. Active room's own camera-facing wall (camera outside, focus inside).
    if (room && wall.rooms.includes(room.id)) {
      const sCam = signedSide(wall, cameraXZ);
      const sFocus = signedSide(wall, focus);
      if (sCam * sFocus < -.01) {
        cut.add(wallIndex);
        return;
      }
    }

    // 3. Exterior front-facing perimeter wall on the camera side of the apartment.
    if (wall.rooms.length === 1) {
      const sCam = signedSide(wall, cameraXZ);
      const sCenter = signedSide(wall, aptCenter);
      if (sCam * sCenter < -.01) {
        cut.add(wallIndex);
      }
    }
  });

  return cut;
}

/** Toggle visibility of tagged upper wall bands, trims & caps with zero rebuilds. */
export function applyWallCutaway(root: THREE.Object3D, cutWalls: Set<number>): boolean {
  let changed = false;
  root.traverse(obj => {
    const idx = obj.userData?.cutawayWallIndex;
    if (typeof idx !== 'number') return;
    const isCut = cutWalls.has(idx);
    if (obj.userData.cutawayUpper) {
      const next = !isCut;
      if (obj.visible !== next) {
        obj.visible = next;
        changed = true;
      }
    } else if (obj.userData.cutawayLowCap) {
      const next = isCut;
      if (obj.visible !== next) {
        obj.visible = next;
        changed = true;
      }
    } else if (obj.userData.cutawayFullCap) {
      const next = !isCut;
      if (obj.visible !== next) {
        obj.visible = next;
        changed = true;
      }
    }
  });
  return changed;
}
