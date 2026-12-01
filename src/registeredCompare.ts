import * as THREE from 'three';
import { type Project, type Variant, type Furniture, wallMaterialId } from './model';
import { disposeObjects } from './sceneRendering';

const appearance = (f: Furniture) => JSON.stringify([f.kind, f.x, f.z, f.rotation, f.elevation ?? 0, f.width, f.height, f.depth, f.color, f.modelAssetId]);

export function compareDifferences(project: Project, a: Variant, b: Variant) {
  const left = new Set<string>(), right = new Set<string>(), surfaces = new Set<string>(), faces = new Set<string>();
  const before = new Map(a.furniture.map(f => [f.id, appearance(f)]));
  const after = new Map(b.furniture.map(f => [f.id, appearance(f)]));
  for (const [id,v] of before) if (after.get(id) !== v) left.add(id);
  for (const [id,v] of after) if (before.get(id) !== v) right.add(id);
  for (const r of project.rooms) for (const s of ['floor','ceiling'] as const) {
    if (a.finishes[r.id][s] !== b.finishes[r.id][s]) surfaces.add(r.id + ':' + s);
  }
  project.walls.forEach((w,i) => {
    for (const room of w.rooms) if (wallMaterialId(a,i,room) !== wallMaterialId(b,i,room)) faces.add(i + ':' + room);
  });
  return { left, right, surfaces, faces, count: new Set([...left,...right]).size + surfaces.size + faces.size };
}
export type CompareDifferences = ReturnType<typeof compareDifferences>;

/** Same scene, camera, tone mapping and post chain. The cached B bitmap is copied before drawing A.
 * Divider changes use only CSS clipping; there is deliberately no split argument here. */
export function drawRegisteredPair(left: THREE.Object3D[], right: THREE.Group, draw: () => void, cacheRight: () => void) {
  const visible = left.map(o => o.visible);
  try {
    left.forEach(o => { o.visible = false; });
    right.visible = true;
    draw();
    cacheRight();
  } finally {
    right.visible = false;
    left.forEach((o,i) => { o.visible = visible[i]; });
  }
  draw();
}

/** Furniture silhouette bounds and only the changed face of each wall, not both sides. */
export function differenceMarks(shell: THREE.Group, objects: ReadonlyMap<string,THREE.Group>, ids: Set<string>,
  diff: CompareDifferences, scale: number) {
  const marks = new THREE.Group();
  const color = '#b64520';
  for (const id of ids) {
    const group = objects.get(id);
    if (group) {
      group.updateWorldMatrix(true, true);
      marks.add(new THREE.BoxHelper(group, color));
    }
  }
  const lines = new THREE.Group(); lines.scale.setScalar(scale); marks.add(lines);
  const material = new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true, opacity: .94 });
  shell.traverse(o => {
    if (!(o instanceof THREE.Mesh)) return;
    let geometry: THREE.BufferGeometry | undefined;
    if (o.userData.surface && diff.surfaces.has(o.userData.roomId + ':' + o.userData.surface)) {
      geometry = new THREE.EdgesGeometry(o.geometry);
    } else if (o.userData.wallRooms) {
      const {positive, negative} = o.userData.wallRooms;
      const coords: number[] = [];
      const {width:w, height:h, depth:d} = (o.geometry as THREE.BoxGeometry).parameters;
      for (const [room,sign] of [[positive,1],[negative,-1]] as const) {
        if (!room || !diff.faces.has(o.userData.wallIndex + ':' + room)) continue;
        const z = sign*d/2;
        coords.push(-w/2,-h/2,z, w/2,-h/2,z, w/2,-h/2,z, w/2,h/2,z, w/2,h/2,z, -w/2,h/2,z, -w/2,h/2,z, -w/2,-h/2,z);
      }
      if (coords.length) { geometry = new THREE.BufferGeometry(); geometry.setAttribute('position',new THREE.Float32BufferAttribute(coords,3)); }
    }
    if (geometry) {
      const outline = new THREE.LineSegments(geometry,material);
      outline.position.copy(o.position); outline.quaternion.copy(o.quaternion); outline.scale.copy(o.scale);
      outline.renderOrder = 2; lines.add(outline);
    }
  });
  if (!lines.children.length) material.dispose();
  return marks;
}

export function disposeCompareLayer(layer: THREE.Group) { layer.removeFromParent(); disposeObjects(layer); layer.clear(); }

export function curtainPercent(clientX: number, left: number, width: number) {
  return Math.max(0, Math.min(100, Math.round(100 * (clientX - left) / width)));
}
