import * as THREE from 'three';
import { type Material, type Project, type RenovationStage, type Variant, solidSpans, wallMaterialId } from './model';
import { surfaceMaterial } from './textures';
import { openingHeights } from './openingHeights';
import { wallFaceSpans } from './wallSides';
import { windowAssembly, windowInteriorSide, shadowEnclosure } from './windowAssembly';
import { buildDoorAssemblies, buildSkirtingBoards, buildWindowCurtains } from './sceneArchitecture';
import { CLASSIC_CUT_HEIGHT_M, SMART_CUT_HEIGHT_M, type CutawayStyle } from './wallCutaway';

const SHELL_FLOOR: Material = { id: '__shell_floor', name: 'Бетон', color: '#b5b4ac', pattern: 'stone', width: 1.2, height: 1.2, rotation: 0, roughness: .94 };
const SHELL_WALL: Material = { id: '__shell_wall', name: 'Бетон', color: '#c8c6bd', pattern: 'stone', width: 1.4, height: 1.4, rotation: 0, roughness: .96 };
const SHELL_CEIL: Material = { id: '__shell_ceil', name: 'Плита', color: '#bfbeb6', pattern: 'plain', width: 1, height: 1, rotation: 0, roughness: .98 };
const ROUGH_FLOOR: Material = { id: '__rough_floor', name: 'Стяжка', color: '#c3c1b8', pattern: 'stone', width: 1.2, height: 1.2, rotation: 0, roughness: .92 };
const ROUGH_WALL: Material = { id: '__rough_wall', name: 'Штукатурка', color: '#dedbd2', pattern: 'plain', width: 1, height: 1, rotation: 0, roughness: .95 };
const ROUGH_CEIL: Material = { id: '__rough_ceil', name: 'Потолок', color: '#e6e4dd', pattern: 'plain', width: 1, height: 1, rotation: 0, roughness: .96 };

/** Both the editing scene and registered comparison build the exact same physical shell. */
export function buildSceneShell(
  root: THREE.Group,
  project: Project,
  variant: Variant,
  stage: RenovationStage,
  mode: 'walk' | '3d',
  anisotropy: number,
  invalidate: () => void,
  cutawayStyle: CutawayStyle = 'smart',
) {
  root.add(shadowEnclosure(project));

  const lookup = (room: string, s: 'floor' | 'walls' | 'ceiling') => {
    if (stage === 'shell') return s === 'floor' ? SHELL_FLOOR : s === 'walls' ? SHELL_WALL : SHELL_CEIL;
    if (stage === 'rough') return s === 'floor' ? ROUGH_FLOOR : s === 'walls' ? ROUGH_WALL : ROUGH_CEIL;
    return project.materials.find(m => m.id === variant.finishes[room]?.[s]) ?? project.materials[0];
  };
  const lookupWall = (wallIndex: number, room: string) => {
    if (stage === 'shell') return SHELL_WALL;
    if (stage === 'rough') return ROUGH_WALL;
    return project.materials.find(m => m.id === wallMaterialId(variant, wallIndex, room)) ?? lookup(room, 'walls');
  };
  const materialFor = (m: Material, w: number, h: number, uvOffsetMetres?: [number, number]) =>
    surfaceMaterial(m, w, h, anisotropy, invalidate, uvOffsetMetres);
  const addBox = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material, angle = 0) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    mesh.position.set(x, y, z);
    mesh.rotation.y = angle;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    root.add(mesh);
    return mesh;
  };

  for (const r of project.rooms) {
    const shape = new THREE.Shape(r.polygon.map(([x, z]) => new THREE.Vector2(x, -z)));
    const geom = new THREE.ShapeGeometry(shape);
    geom.rotateX(-Math.PI / 2);
    const bounds = new THREE.Box3().setFromBufferAttribute(geom.attributes.position as THREE.BufferAttribute);
    const w = bounds.max.x - bounds.min.x, d = bounds.max.z - bounds.min.z;
    const uv = geom.attributes.uv;
    const pos = geom.attributes.position;
    for (let i = 0; i < uv.count; i++)
      uv.setXY(i, (pos.getX(i) - bounds.min.x) / w, (pos.getZ(i) - bounds.min.z) / d);
    const floor = new THREE.Mesh(geom, materialFor(lookup(r.id, 'floor'), w * project.scale, d * project.scale));
    floor.receiveShadow = true;
    floor.userData.roomId = r.id;
    floor.userData.surface = 'floor';
    root.add(floor);
    if (mode === 'walk') {
      const ceil = new THREE.Mesh(geom.clone(), materialFor(lookup(r.id, 'ceiling'), w * project.scale, d * project.scale));
      ceil.position.y = project.ceilingHeight / project.scale;
      ceil.receiveShadow = true;
      ceil.castShadow = true;
      ceil.userData.roomId = r.id;
      ceil.userData.surface = 'ceiling';
      root.add(ceil);
    }
  }

  const useSmartCut = mode === '3d' && cutawayStyle === 'smart';
  const cutH = SMART_CUT_HEIGHT_M / project.scale;

  project.walls.forEach((w, wallIndex) => {
    const length = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
    const ux = (w.b[0] - w.a[0]) / length, uz = (w.b[1] - w.a[1]) / length;
    const angle = -Math.atan2(uz, ux);
    const wallH = (mode === 'walk' || cutawayStyle !== 'classic' ? project.ceilingHeight : CLASSIC_CUT_HEIGHT_M) / project.scale;
    const neutral = new THREE.MeshStandardMaterial({ color: stage === 'shell' ? '#c2c0b7' : '#e0dacc', roughness: .9 });

    const emitBand = (
      face: { start: number; end: number; positive: string | null; negative: string | null },
      b0: number,
      b1: number,
      tag: 'base' | 'upper' | 'none',
    ) => {
      if (b1 <= b0 + 1e-4) return;
      const x = w.a[0] + ux * (face.start + face.end) / 2, z = w.a[1] + uz * (face.start + face.end) / 2;
      const width = face.end - face.start;
      const uvOffset: [number, number] = [face.start * project.scale, b0 * project.scale];
      const positive = face.positive ? materialFor(lookupWall(wallIndex, face.positive), width * project.scale, (b1 - b0) * project.scale, uvOffset) : neutral;
      const negative = face.negative ? materialFor(lookupWall(wallIndex, face.negative), width * project.scale, (b1 - b0) * project.scale, uvOffset) : neutral;
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, b1 - b0, .13), [neutral, neutral, neutral, neutral, positive, negative]);
      mesh.position.set(x, (b0 + b1) / 2, z);
      mesh.rotation.y = angle;
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.userData.wallRooms = { positive: face.positive, negative: face.negative };
      mesh.userData.wallIndex = wallIndex;
      if (tag === 'upper') {
        mesh.userData.cutawayWallIndex = wallIndex;
        mesh.userData.cutawayUpper = true;
      }
      root.add(mesh);

      if (tag === 'base') {
        const lowCap = addBox(width, .035 / project.scale, .15, x, b1, z, neutral, angle);
        lowCap.userData.cutawayWallIndex = wallIndex;
        lowCap.userData.cutawayLowCap = true;
        lowCap.visible = false;
      } else if (tag === 'upper') {
        const fullCap = addBox(width, .035 / project.scale, .15, x, b1, z, neutral, angle);
        fullCap.userData.cutawayWallIndex = wallIndex;
        fullCap.userData.cutawayFullCap = true;
      } else {
        addBox(width, .035 / project.scale, .15, x, b1, z, neutral, angle);
      }
    };

    const segment = (s: number, e: number, bottom: number, top: number) => {
      if (e <= s || top <= bottom) return;
      for (const face of wallFaceSpans(w, project, s, e)) {
        if (useSmartCut) {
          if (bottom < cutH && top > cutH) {
            emitBand(face, bottom, cutH, 'base');
            emitBand(face, cutH, top, 'upper');
          } else if (bottom >= cutH) {
            emitBand(face, bottom, top, 'upper');
          } else {
            emitBand(face, bottom, top, 'none');
          }
        } else {
          emitBand(face, bottom, top, 'none');
        }
      }
    };
    for (const [s, e] of solidSpans(w))
      segment(s, e, 0, wallH);
    for (const o of w.openings ?? []) {
      if (o.kind === 'window') {
        const sill = o.sillHeight ?? openingHeights.windowSill;
        const head = o.headHeight ?? openingHeights.windowHead;
        segment(o.start, o.end, 0, Math.min(sill / project.scale, wallH));
        segment(o.start, o.end, head / project.scale, wallH);
        const win = windowAssembly(w, o, project.scale, project.ceilingHeight, windowInteriorSide(project, w, o));
        if (useSmartCut) {
          win.userData.cutawayWallIndex = wallIndex;
          win.userData.cutawayUpper = true;
        }
        root.add(win);
      } else {
        const head = o.headHeight ?? openingHeights.door;
        segment(o.start, o.end, head / project.scale, wallH);
      }
    }
  });

  // Architectural & renovation details
  root.add(buildDoorAssemblies(project, variant, stage, mode, cutawayStyle));
  root.add(buildSkirtingBoards(project, variant, stage));
  root.add(buildWindowCurtains(project, stage, mode, cutawayStyle));
}
