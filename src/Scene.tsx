import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { type Project, type RenovationStage, type Variant, canWalk, inside, furnitureOverlaps, doorwayObstructions } from './model';
import { buildSceneShell } from './sceneShell';
import { applyWallCutaway, computeCutawayWalls, type CutawayStyle } from './wallCutaway';
import { type CompareDifferences, differenceMarks, drawRegisteredPair, disposeCompareLayer } from './registeredCompare';
import { demandRenderer, disposeObjects, renderDiagnostics, scenePixelRatio, surfaceRenderer } from './sceneRendering';
import { sceneVisibility } from './sceneVisibility';
import { retainedFurniture } from './retainedFurniture';
import { includeEnclosureInShadows } from './windowAssembly';
import { sceneLighting, lampBudget, invalidateCasterShadows } from './sceneLighting';
import { captureOrbitTarget, restoreOverview } from './overviewPose';
import { frameApartment } from './cameraFraming';
import { horizontalFov, standUpDestination, roomWalkView, OVERVIEW_FOV, WALK_FOV } from './walkCamera';
import { hasPointerDragged, surfaceClickAction, visibleSurfacePick, sceneContextTarget, type Surface, type SceneContextTarget } from './surfacePicking';
import { doorSwingConflicts } from './roomMeasures';
import { buildElectricalAndEngineering3D, syncLifeZones3D } from './sceneArchitecture';
import type { CameraPose } from './viewpoints';

export type { SceneContextTarget } from './surfacePicking';

export interface CameraCommand {
  id: number;
  mode: '3d' | 'walk';
  pos: [number, number, number];
  target?: [number, number, number];
  yaw?: number;
  pitch?: number;
  seated?: boolean;
  animate?: boolean;
}

export default function Scene({
  project, variant, mode, selectedRoom, selectedFurniture, onSelect, onFurniture, onSurface, onContext,
  quality = 'balanced', onDragStart, onDrag, onDragEnd, onDragCancel,
  stage = 'furnished', cutawayStyle = 'smart', showElectrical3D = false, showLifeZones = false, walkEyeHeight,
  comparison, cameraCommand, onCameraPose, externalCamera, interactive = true, interactionActive = false,
}: {
  project: Project; variant: Variant; mode: '3d' | 'walk'; selectedRoom: string; selectedFurniture: string | null;
  onSelect: (id: string) => void; onFurniture: (id: string) => void;
  onSurface?: (roomId: string, surface: Surface, wallIndex?: number) => void;
  onContext?: (target: SceneContextTarget) => void;
  quality?: 'balanced' | 'high';
  onDragStart?: () => void;
  onDrag?: (id: string, x: number, z: number, electrical?: boolean, snap?: boolean) => void;
  onDragEnd?: (id: string, x: number, z: number, electrical?: boolean, snap?: boolean) => void;
  onDragCancel?: () => void;
  stage?: RenovationStage;
  cutawayStyle?: CutawayStyle;
  showElectrical3D?: boolean;
  showLifeZones?: boolean;
  walkEyeHeight?: number;
  cameraCommand?: CameraCommand | null;
  onCameraPose?: (pose: CameraPose) => void;
  externalCamera?: CameraPose | null;
  comparison?: { variant: Variant; bitmap: { current: HTMLCanvasElement | null }; diff?: CompareDifferences };
  interactive?: boolean; interactionActive?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const runtime = useRef<{
    camera: THREE.PerspectiveCamera; controls: OrbitControls; scene: THREE.Scene; renderer: THREE.WebGLRenderer;
    root: THREE.Group; architecture: THREE.Group; services: THREE.Group; ring: THREE.Group; zones: THREE.Group;
    furniture: ReturnType<typeof retainedFurniture>; helperGroup: THREE.Group; walk: boolean; keys: Set<string>;
    yaw: number; pitch: number; lastRoom: string; lastWalkLayout: string;
    lighting: ReturnType<typeof sceneLighting> | null; lightingRoom: string;
    paired: { draw: (frame: () => void) => void; syncCutaway?: (cutWalls: Set<number>) => void; dispose: () => void } | null;
    syncInput: () => void; fit: () => void; setQuality: (value: 'balanced' | 'high') => void; syncProjection: () => void;
    invalidate: () => void; isVisible: () => boolean; emitPose: (force?: boolean) => void;
  } | null>(null);
  const standOnMove = useRef<string | null>(null);
  const risingTo = useRef<number | null>(null);
  const flight = useRef<{
    fromPos: [number, number, number];
    toPos: [number, number, number];
    fromYaw: number;
    toYaw: number;
    fromPitch: number;
    toPitch: number;
    elapsed: number;
    duration: number;
  } | null>(null);
  const overviewFramed = useRef(false);
  const previousOverview = useRef<{ eye: THREE.Vector3; target: THREE.Vector3; layout: string } | null>(null);
  const callbacks = useRef({ onSelect, onFurniture, onSurface, onContext, onDragStart, onDrag, onDragEnd, onDragCancel, onCameraPose });
  callbacks.current = { onSelect, onFurniture, onSurface, onContext, onDragStart, onDrag, onDragEnd, onDragCancel, onCameraPose };
  const projectRef = useRef(project);
  projectRef.current = project;
  const variantRef = useRef(variant);
  variantRef.current = variant;
  const stageRef = useRef(stage);
  stageRef.current = stage;
  const cutawayStyleRef = useRef(cutawayStyle);
  cutawayStyleRef.current = cutawayStyle;
  const selectedRoomRef = useRef(selectedRoom);
  selectedRoomRef.current = selectedRoom;
  const interactionRef = useRef(interactionActive);
  interactionRef.current = interactionActive;
  const interactiveRef = useRef(interactive);
  interactiveRef.current = interactive;
  const selectedFurnitureRef = useRef(selectedFurniture);
  selectedFurnitureRef.current = selectedFurniture;
  const walkEyeHeightRef = useRef(walkEyeHeight);
  walkEyeHeightRef.current = walkEyeHeight;
  const [failure, setFailure] = useState(false);
  const geometrySignature = useMemo(() => JSON.stringify(project.rooms), [project.rooms]);

  useEffect(() => {
    if (!host.current) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    } catch {
      setFailure(true);
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, quality === 'high' ? 2 : 1.5));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false;
    const restoreShadowTraversal = includeEnclosureInShadows(renderer.shadowMap);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    host.current.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#efede7');
    let envRT: THREE.WebGLRenderTarget | null = null;
    try {
      const pmrem = new THREE.PMREMGenerator(renderer);
      const roomEnv = new RoomEnvironment();
      envRT = pmrem.fromScene(roomEnv, .04);
      scene.environment = envRT.texture;
      roomEnv.dispose();
      pmrem.dispose();
    } catch {
      // Fallback gracefully without IBL on constrained contexts.
    }

    const camera = new THREE.PerspectiveCamera(OVERVIEW_FOV, 1, .04, 150);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(4.4, 0, 7.3);
    controls.enableDamping = true;
    controls.minDistance = 3;
    controls.maxDistance = 42;
    controls.maxPolarAngle = Math.PI * .49;
    controls.enabled = interactiveRef.current;

    const root = new THREE.Group();
    const furnitureGroup = new THREE.Group();
    const helperGroup = new THREE.Group();
    const architecture = new THREE.Group(), services = new THREE.Group();
    const ring = new THREE.Group(), zones = new THREE.Group();
    // Only physical objects participate in surface picking. Box helpers are in world metres.
    root.add(architecture, services, furnitureGroup);
    scene.add(root, ring, zones, helperGroup);
    const base = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshStandardMaterial({ color: '#efede7', roughness: 1 }));
    base.rotation.x = -Math.PI / 2;
    base.position.y = -.12;
    base.receiveShadow = true;
    scene.add(base);

    let post: ReturnType<typeof surfaceRenderer> | null = null;
    let activeQuality = quality, renderCount = 0;
    let loop: ReturnType<typeof demandRenderer> | null = null;
    let visibility: ReturnType<typeof sceneVisibility> | null = null;
    const isVisible = () => visibility?.visible ?? !document.hidden;
    const invalidate = () => loop?.invalidate();
    let lastPoseSent = 0;

    let orbitGesture = false, poseDirty = false;
    const orbitStart = () => { orbitGesture = true; };
    const orbitEnd = () => { orbitGesture = false; invalidate(); };
    const orbitChange = () => { poseDirty = true; invalidate(); };
    controls.addEventListener('start', orbitStart);
    controls.addEventListener('change', orbitChange);
    controls.addEventListener('end', orbitEnd);
    renderDiagnostics(renderer, activeQuality, renderCount);

    const setQuality = (value: 'balanced' | 'high') => {
      activeQuality = value;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, value === 'high' ? 2 : 1.5));
      post?.dispose();
      post = null;
      try { post = surfaceRenderer(renderer, scene, camera, value); }
      catch { renderer.setRenderTarget(null); }
      scene.traverse(o => {
        if ((o instanceof THREE.DirectionalLight || o instanceof THREE.SpotLight) && o.castShadow) {
          o.shadow.dispose();
          o.shadow.map = null;
          o.shadow.mapPass = null;
          const size = o instanceof THREE.DirectionalLight ? (value === 'high' ? 2048 : 1024) : (value === 'high' ? 1024 : 512);
          o.shadow.mapSize.setScalar(size);
          o.shadow.needsUpdate = true;
        }
      });
      renderer.shadowMap.needsUpdate = true;
      invalidate();
    };

    const forwardVec = new THREE.Vector3();
    const emitPose = (force = false) => {
      if (!callbacks.current.onCameraPose) return;
      const now = performance.now();
      if (!force && now - lastPoseSent < 85) return;
      lastPoseSent = now;
      const p = projectRef.current;
      const px = camera.position.x / p.scale;
      const pz = camera.position.z / p.scale;
      let yaw = rt.yaw;
      let pitch = rt.pitch;
      if (!rt.walk) {
        camera.getWorldDirection(forwardVec);
        yaw = Math.atan2(-forwardVec.x, -forwardVec.z);
        pitch = Math.asin(Math.max(-1, Math.min(1, forwardVec.y)));
      }
      const room = p.rooms.find(r => inside([px, pz], r.polygon));
      callbacks.current.onCameraPose({
        x: px, z: pz, y: camera.position.y, yaw, pitch, hFov: horizontalFov(camera.fov, camera.aspect),
        mode: rt.walk ? 'walk' : '3d',
        target: rt.walk ? undefined : captureOrbitTarget(controls.target, p.scale),
        roomId: room?.id,
      });
    };

    const furniture = retainedFurniture(furnitureGroup, () => {
      const current = runtime.current;
      if (!current) return;
      for (const helper of helperGroup.children) (helper as THREE.BoxHelper).update();
      invalidateCasterShadows(current.lighting, renderer.shadowMap);
      invalidate();
    });
    const rt = {
      paired: null as { draw: (frame: () => void) => void; syncCutaway?: (cutWalls: Set<number>) => void; dispose: () => void } | null,
      camera, controls, scene, renderer, root, architecture, services, ring, zones, furniture, helperGroup, walk: false,
      keys: new Set<string>(), yaw: 0, pitch: 0, lastRoom: '', lastWalkLayout: '', lighting: null as ReturnType<typeof sceneLighting> | null, lightingRoom: '',
      syncInput: () => {
        if (!interactiveRef.current) { rt.keys.clear(); cancelPointer(); cancelHover(); orbitGesture = false; }
        controls.enabled = interactiveRef.current && !rt.walk && isVisible();
        invalidate();
      },
      setQuality, invalidate, isVisible, emitPose, syncProjection: () => post?.syncProjection(),
      fit: () => {
        overviewFramed.current = true;
        const target = frameApartment(camera, projectRef.current);
        controls.target.copy(target);
        controls.maxDistance = Math.max(42, camera.position.distanceTo(target) * 2);
        controls.update();
        invalidate();
        emitPose(true);
      }
    };
    runtime.current = rt;

    const resizeViewport = () => {
      const el = host.current;
      if (!el || !el.clientWidth || !el.clientHeight) return;
      renderer.setSize(el.clientWidth, el.clientHeight);
      camera.aspect = el.clientWidth / el.clientHeight;
      camera.updateProjectionMatrix();
      post?.resize(el.clientWidth, el.clientHeight);
      post?.syncProjection();
      emitPose(true); // The horizontal cone changes even for a stationary camera.
      invalidate();
    };
    resizeViewport(); // Frame once against the actual host, not the initial square projection.
    const resize = new ResizeObserver(resizeViewport);
    resize.observe(host.current);

    const down = (e: KeyboardEvent) => {
      if (!isVisible() || !interactiveRef.current) return;
      if (e.key === 'Escape' && pointer?.furnitureDrag) {
        e.preventDefault(); cancelPointer(); invalidate(); return;
      }
      if ((e.target as HTMLElement)?.matches('input,select,textarea')) return;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'w', 'a', 's', 'd', 'W', 'A', 'S', 'D'].includes(e.key) && rt.walk) {
        e.preventDefault();
        if (pointer?.button === 2) return;
        rt.keys.add(e.key.toLowerCase());
        invalidate();
      }
    };
    const up = (e: KeyboardEvent) => { if (rt.keys.delete(e.key.toLowerCase())) invalidate(); };
    const blur = () => { rt.keys.clear(); cancelPointer(); invalidate(); };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);

    const ray = new THREE.Raycaster();
    const setRay = (e: PointerEvent) => {
      const r = renderer.domElement.getBoundingClientRect();
      camera.updateMatrixWorld();
      ray.near = camera.near;
      ray.far = camera.far;
      ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1), camera);
    };
    const pick = (e: PointerEvent, fresh = true) => {
      if (fresh) root.updateWorldMatrix(true, true);
      setRay(e);
      return visibleSurfacePick(ray.intersectObjects(root.children, true));
    };
    const floorPoint = (e: PointerEvent, planeY: number): [number, number] | null => {
      setRay(e);
      const hitPt = new THREE.Vector3();
      if (!ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -planeY), hitPt)) return null;
      const local = root.worldToLocal(hitPt);
      return [local.x, local.z];
    };
    const idleCursor = () => !interactiveRef.current ? 'default' : rt.walk ? 'grab' : 'default';
    type FurnitureDragState = { id: string; roomId: string; planeY: number; offsetX: number; offsetZ: number; lastX: number; lastZ: number; started: boolean };
    let pointer: { id: number; button: number; x: number; y: number; startX: number; startY: number; dragged: boolean; furnitureDrag?: FurnitureDragState } | null = null;

    let hoverFrame: number | null = null, hoverEvent: PointerEvent | null = null;
    const cancelHover = () => {
      if (hoverFrame !== null) cancelAnimationFrame(hoverFrame);
      hoverFrame = null; hoverEvent = null;
    };
    const flushHover = () => {
      hoverFrame = null;
      if (!hoverEvent || pointer || !interactiveRef.current || !isVisible()) return;
      const hit = pick(hoverEvent, false); // Use the last rendered matrices for advisory hover.
      renderer.domElement.style.cursor = hit?.furnitureId && !rt.walk && hit.furnitureId === selectedFurnitureRef.current ? 'grab' : hit ? 'pointer' : idleCursor();
      hoverEvent = null;
    };
    const pdown = (e: PointerEvent) => {
      if (!isVisible() || !interactiveRef.current || (e.button !== 0 && e.button !== 2) || pointer) return;
      cancelHover();
      let furnitureDrag: FurnitureDragState | undefined;
      if (e.button === 0 && !rt.walk && callbacks.current.onDrag && callbacks.current.onDragEnd && stageRef.current === 'furnished') {
        const hit = pick(e);
        if (hit?.furnitureId && (hit.furnitureId === selectedFurnitureRef.current || e.shiftKey)) {
          const item = variantRef.current.furniture.find(f => f.id === hit.furnitureId);
          const pt = item ? floorPoint(e, hit.point.y) : null;
          if (item && pt) {
            furnitureDrag = { id: item.id, roomId: item.roomId, planeY: hit.point.y, offsetX: item.x - pt[0], offsetZ: item.z - pt[1], lastX: item.x, lastZ: item.z, started: false };
            rt.controls.enabled = false;
          }
        }
      }
      pointer = { id: e.pointerId, button: e.button, x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY, dragged: false, furnitureDrag };
      if (e.button === 2 && rt.walk) { rt.keys.clear(); invalidate(); }
      renderer.domElement.setPointerCapture(e.pointerId);
    };
    const pmove = (e: PointerEvent) => {
      if (!isVisible() || !interactiveRef.current) return;
      if (!pointer) {
        hoverEvent = e;
        if (hoverFrame === null) hoverFrame = requestAnimationFrame(flushHover);
        return;
      }
      if (e.pointerId !== pointer.id) return;
      pointer.dragged = hasPointerDragged({ x: pointer.startX, y: pointer.startY }, { x: e.clientX, y: e.clientY }, pointer.dragged);
      if (!pointer.dragged) return;
      renderer.domElement.style.cursor = 'grabbing';
      if (pointer.furnitureDrag) {
        if (!pointer.furnitureDrag.started) {
          pointer.furnitureDrag.started = true;
          callbacks.current.onSelect(pointer.furnitureDrag.roomId);
          callbacks.current.onFurniture(pointer.furnitureDrag.id);
          callbacks.current.onDragStart?.();
        }
        const pt = floorPoint(e, pointer.furnitureDrag.planeY);
        if (pt) {
          pointer.furnitureDrag.lastX = pt[0] + pointer.furnitureDrag.offsetX;
          pointer.furnitureDrag.lastZ = pt[1] + pointer.furnitureDrag.offsetZ;
          callbacks.current.onDrag?.(pointer.furnitureDrag.id, pointer.furnitureDrag.lastX, pointer.furnitureDrag.lastZ, false, !e.altKey);
          invalidate();
        }
      } else if (rt.walk && pointer.button === 0) {
        rt.yaw -= (e.clientX - pointer.x) * .005;
        rt.pitch = Math.max(-1.05, Math.min(1.05, rt.pitch - (e.clientY - pointer.y) * .004));
        invalidate();
      }
      pointer.x = e.clientX;
      pointer.y = e.clientY;
    };
    const pup = (e: PointerEvent) => {
      if (!isVisible() || !pointer || e.pointerId !== pointer.id) return;
      const fDrag = pointer.furnitureDrag;
      rt.controls.enabled = !rt.walk && isVisible() && interactiveRef.current;
      if (fDrag?.started) {
        const pt = floorPoint(e, fDrag.planeY);
        callbacks.current.onDragEnd?.(fDrag.id, pt ? pt[0] + fDrag.offsetX : fDrag.lastX, pt ? pt[1] + fDrag.offsetZ : fDrag.lastZ, false, !e.altKey);
      } else {
        const action = surfaceClickAction(pointer.button, { x: pointer.startX, y: pointer.startY }, { x: e.clientX, y: e.clientY }, pointer.dragged);
        if (action) {
          const hit = pick(e);
          if (hit) {
            if (action === 'context') {
              const target = sceneContextTarget(hit, root, e);
              rt.keys.clear();
              cancelPointer();
              invalidate();
              callbacks.current.onContext?.(target);
            } else {
              callbacks.current.onSelect(hit.roomId);
              if (hit.furnitureId) callbacks.current.onFurniture(hit.furnitureId);
              else if (hit.surface) callbacks.current.onSurface?.(hit.roomId, hit.surface, hit.wallIndex);
            }
          }
        }
      }
      if (renderer.domElement.hasPointerCapture(e.pointerId)) renderer.domElement.releasePointerCapture(e.pointerId);
      pointer = null;
      renderer.domElement.style.cursor = pick(e) ? 'pointer' : idleCursor();
    };
    const cancelPointer = () => {
      const id = pointer?.id;
      const startedDrag = pointer?.furnitureDrag?.started;
      pointer = null;
      rt.controls.enabled = !rt.walk && isVisible() && interactiveRef.current;
      if (startedDrag) callbacks.current.onDragCancel?.();
      if (id !== undefined && renderer.domElement.hasPointerCapture(id)) renderer.domElement.releasePointerCapture(id);
      renderer.domElement.style.cursor = idleCursor();
    };
    // Claim a selected object before OrbitControls starts an orbit for the same pointer.
    renderer.domElement.addEventListener('pointerdown', pdown, true);
    renderer.domElement.addEventListener('pointermove', pmove);
    renderer.domElement.addEventListener('pointerup', pup);
    renderer.domElement.addEventListener('pointercancel', cancelPointer);
    renderer.domElement.addEventListener('lostpointercapture', cancelPointer);
    const leavePointer = () => { cancelHover(); if (!pointer) renderer.domElement.style.cursor = idleCursor(); };
    renderer.domElement.addEventListener('pointerleave', leavePointer);
    const contextMenu = (e: MouseEvent) => e.preventDefault();
    renderer.domElement.addEventListener('contextmenu', contextMenu);

    const nav = (e: Event) => {
      const direction = (e as CustomEvent).detail as string;
      if (!rt.walk || !isVisible() || !interactiveRef.current) return;
      if (direction === 'stop') rt.keys.clear();
      else rt.keys.add(direction);
      invalidate();
    };
    window.addEventListener('apartment-walk', nav);
    const fit = () => { if (!rt.walk && interactiveRef.current) rt.fit(); };
    window.addEventListener('apartment-fit', fit);
    const look = (e: Event) => {
      const direction = (e as CustomEvent).detail;
      if (!rt.walk || !isVisible() || !interactiveRef.current || (direction !== 'ceiling' && direction !== 'forward')) return;
      rt.keys.clear();
      rt.pitch = direction === 'ceiling' ? .95 : 0;
      invalidate();
    };
    window.addEventListener('apartment-look', look);

    const previousPosition = new THREE.Vector3();
    const previousRotation = new THREE.Quaternion();
    const renderSize = new THREE.Vector2();
    const activeGesture = () => interactiveRef.current && (interactionRef.current || orbitGesture || !!pointer?.dragged || rt.keys.size > 0 || !!flight.current);
    loop = demandRenderer(dt => {
      previousPosition.copy(camera.position);
      previousRotation.copy(camera.quaternion);
      let moving = false;
      if (rt.walk) {
        if (flight.current && (rt.keys.size > 0 || pointer?.dragged)) {
          flight.current = null;
        }
        if (flight.current) {
          const fl = flight.current;
          fl.elapsed += dt;
          const t = Math.min(1, fl.elapsed / fl.duration);
          const e = 1 - Math.pow(1 - t, 3);
          camera.position.set(
            fl.fromPos[0] + (fl.toPos[0] - fl.fromPos[0]) * e,
            fl.fromPos[1] + (fl.toPos[1] - fl.fromPos[1]) * e,
            fl.fromPos[2] + (fl.toPos[2] - fl.fromPos[2]) * e,
          );
          let dyaw = fl.toYaw - fl.fromYaw;
          while (dyaw > Math.PI) dyaw -= Math.PI * 2;
          while (dyaw < -Math.PI) dyaw += Math.PI * 2;
          rt.yaw = fl.fromYaw + dyaw * e;
          rt.pitch = fl.fromPitch + (fl.toPitch - fl.fromPitch) * e;
          camera.rotation.order = 'YXZ';
          camera.rotation.set(rt.pitch, rt.yaw, 0);
          if (t >= 1) flight.current = null;
          else moving = true;
        } else {
          camera.rotation.order = 'YXZ';
          camera.rotation.set(rt.pitch, rt.yaw, 0);
        }
        let dx = 0, dz = 0;
        if (rt.keys.has('w') || rt.keys.has('arrowup')) dz -= 1;
        if (rt.keys.has('s') || rt.keys.has('arrowdown')) dz += 1;
        if (rt.keys.has('a') || rt.keys.has('arrowleft')) dx -= 1;
        if (rt.keys.has('d') || rt.keys.has('arrowright')) dx += 1;
        const len = Math.hypot(dx, dz) || 1;
        const step = dt * 1.7;
        const px = (dx * Math.cos(rt.yaw) + dz * Math.sin(rt.yaw)) / len * step;
        const pz = (-dx * Math.sin(rt.yaw) + dz * Math.cos(rt.yaw)) / len * step;
        const p = projectRef.current;
        const scale = p.scale;
        const activeFurniture = stageRef.current === 'furnished' ? variantRef.current.furniture : [];
        if ((dx || dz) && standOnMove.current) {
          const landing = standUpDestination(p, activeFurniture, standOnMove.current,
            [camera.position.x / scale, camera.position.z / scale], [px, pz], walkEyeHeightRef.current ?? 1.74);
          standOnMove.current = null;
          if (landing) {
            camera.position.x = landing.point[0] * scale;
            camera.position.z = landing.point[1] * scale;
            risingTo.current = landing.eye;
          }
        }
        if (risingTo.current !== null) {
          const dy = risingTo.current - camera.position.y;
          if (Math.abs(dy) < .005) { camera.position.y = risingTo.current; risingTo.current = null; }
          else camera.position.y += dy * (1 - Math.exp(-14 * dt));
        }
        if (px !== 0 && canWalk([(camera.position.x + px) / scale, camera.position.z / scale], p, activeFurniture))
          camera.position.x += px;
        if (pz !== 0 && canWalk([camera.position.x / scale, (camera.position.z + pz) / scale], p, activeFurniture))
          camera.position.z += pz;
      } else if (interactiveRef.current) {
        moving = controls.update();
      }
      if (!rt.walk) {
        const p = projectRef.current;
        const focusItem = selectedFurnitureRef.current
          ? variantRef.current.furniture.find(f => f.id === selectedFurnitureRef.current)
          : null;
        const cutWalls = computeCutawayWalls(
          p,
          [camera.position.x / p.scale, camera.position.z / p.scale],
          selectedRoomRef.current,
          focusItem ? [focusItem.x, focusItem.z] : null,
          cutawayStyleRef.current,
        );
        applyWallCutaway(rt.architecture, cutWalls);
        rt.paired?.syncCutaway?.(cutWalls);
      }
      moving = moving || !previousPosition.equals(camera.position) || !previousRotation.equals(camera.quaternion);
      if (moving) { poseDirty = true; emitPose(); }
      else if (poseDirty) { poseDirty = false; emitPose(true); }
      if (rt.walk && moving) {
        const p = projectRef.current;
        const room = p.rooms.find(candidate => inside([camera.position.x / p.scale, camera.position.z / p.scale], candidate.polygon));
        if (room && room.id !== rt.lightingRoom) {
          rt.lightingRoom = room.id;
          renderer.domElement.dataset.lightRoom = room.id;
          if (rt.lighting?.updateFocus(room.id, camera.position)) renderer.shadowMap.needsUpdate = true;
        }
      }
      const pixelRatio = scenePixelRatio(window.devicePixelRatio, activeQuality, moving || activeGesture());
      if (renderer.getPixelRatio() !== pixelRatio) {
        renderer.setPixelRatio(pixelRatio);
        renderer.getSize(renderSize);
        post?.resize(renderSize.x, renderSize.y);
      }
      const draw = () => {
        if (post) {
          try { post.render(dt); return; }
          catch { post.dispose(); post = null; renderer.setRenderTarget(null); }
        }
        renderer.render(scene, camera);
      };
      if (rt.paired) rt.paired.draw(draw); else draw();
      renderDiagnostics(renderer, activeQuality, ++renderCount, post?.aoSize);
      return moving;
    }, { request: callback => requestAnimationFrame(callback), cancel: id => cancelAnimationFrame(id) }, !document.hidden, activeGesture);

    visibility = sceneVisibility(document, window, visible => {
      renderer.domElement.dataset.renderVisible = String(visible);
      controls.enabled = visible && !rt.walk && interactiveRef.current;
      if (!visible) { rt.keys.clear(); cancelPointer(); cancelHover(); orbitGesture = false; }
      loop?.setVisible(visible);
    });
    invalidate();

    return () => {
      loop?.dispose();
      visibility?.dispose();
      cancelHover(); cancelPointer();
      controls.removeEventListener('start', orbitStart);
      controls.removeEventListener('change', orbitChange);
      controls.removeEventListener('end', orbitEnd);
      renderer.domElement.removeEventListener('pointerdown', pdown, true);
      renderer.domElement.removeEventListener('pointermove', pmove);
      renderer.domElement.removeEventListener('pointerup', pup);
      renderer.domElement.removeEventListener('pointercancel', cancelPointer);
      renderer.domElement.removeEventListener('lostpointercapture', cancelPointer);
      renderer.domElement.removeEventListener('pointerleave', leavePointer);
      renderer.domElement.removeEventListener('contextmenu', contextMenu);
      resize.disconnect();
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
      window.removeEventListener('apartment-walk', nav);
      window.removeEventListener('apartment-fit', fit);
      window.removeEventListener('apartment-look', look);
      controls.dispose();
      post?.dispose();
      envRT?.dispose();
      scene.environment = null;
      rt.paired?.dispose();
      furniture.dispose();
      disposeObjects(scene);
      restoreShadowTraversal();
      renderer.dispose();
      renderer.forceContextLoss(); // This canvas is owned by this mount and will never be reused.
      renderer.domElement.remove();
      runtime.current = null;
    };
  }, []);

  useEffect(() => { runtime.current?.setQuality(quality); }, [quality]);

  useEffect(() => {
    const rt = runtime.current;
    if (!rt) return;
    standOnMove.current = null;
    risingTo.current = null;
    const wasWalk = rt.walk;
    rt.walk = mode === 'walk';
    rt.keys.clear();
    rt.controls.enabled = !rt.walk && rt.isVisible() && interactiveRef.current;
    rt.camera.fov = rt.walk ? WALK_FOV : OVERVIEW_FOV;
    rt.camera.updateProjectionMatrix();
    rt.syncProjection();
    rt.renderer.domElement.style.cursor = !interactiveRef.current ? 'default' : rt.walk ? 'grab' : 'default';
    const walkLayout = `${project.scale}:${geometrySignature}`;
    if (!wasWalk && rt.walk && overviewFramed.current) {
      previousOverview.current = { eye: rt.camera.position.clone(), target: rt.controls.target.clone(), layout: walkLayout };
    }
    const room = project.rooms.find(r => r.id === selectedRoom);
    const alreadyInRoom = room && inside([rt.camera.position.x / project.scale, rt.camera.position.z / project.scale], room.polygon);
    if (rt.walk && (!wasWalk || rt.lastWalkLayout !== walkLayout || (rt.lastRoom !== selectedRoom && !alreadyInRoom))) {
      const view = roomWalkView(project, variant, selectedRoom);
      const eye = walkEyeHeightRef.current ?? view.eyeHeight;
      rt.camera.position.set(view.point[0] * project.scale, eye, view.point[1] * project.scale);
      rt.yaw = view.yaw;
      rt.pitch = view.pitch;
    }
    if (rt.walk) {
      rt.lastRoom = selectedRoom;
      rt.lastWalkLayout = walkLayout;
    }
    if (wasWalk && !rt.walk && interactiveRef.current) {
      const overview = previousOverview.current;
      if (overview && overview.layout === walkLayout) {
        rt.camera.position.copy(overview.eye);
        rt.controls.target.copy(overview.target);
        rt.controls.update();
      } else rt.fit(); // First overview after opening directly in walk mode, or a changed layout.
      previousOverview.current = null;
    }
    rt.invalidate();
    rt.emitPose(true);
  }, [mode, selectedRoom, project.scale, geometrySignature]);

  // Apply eye height change live in walk mode
  useEffect(() => {
    const rt = runtime.current;
    if (!rt || !rt.walk || walkEyeHeight === undefined) return;
    risingTo.current = null;
    rt.camera.position.y = Math.min(project.ceilingHeight - .25, walkEyeHeight);
    rt.invalidate();
    rt.emitPose(true);
  }, [walkEyeHeight, project.ceilingHeight]);

  useEffect(() => { runtime.current?.syncInput(); }, [interactive]);
  useEffect(() => { runtime.current?.invalidate(); }, [interactionActive]);
  useEffect(() => {
    const rt = runtime.current;
    if (rt && !rt.walk && !externalCamera) rt.fit();
  }, [geometrySignature, project.scale]);

  // Apply imperative camera commands (preset viewpoints, saved views, mini-plan click)
  useEffect(() => {
    const rt = runtime.current;
    if (!rt || !cameraCommand || (cameraCommand.mode === 'walk') !== rt.walk) return;
    if (cameraCommand.mode === 'walk') {
      const targetPos: [number, number, number] = [cameraCommand.pos[0] * project.scale, cameraCommand.pos[1], cameraCommand.pos[2] * project.scale];
      const targetYaw = cameraCommand.yaw ?? rt.yaw;
      const targetPitch = cameraCommand.pitch ?? rt.pitch;
      const reducedMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      const dist = Math.hypot(targetPos[0] - rt.camera.position.x, targetPos[2] - rt.camera.position.z);
      if (cameraCommand.animate && !reducedMotion && dist > .08 && dist < 18) {
        flight.current = {
          fromPos: [rt.camera.position.x, rt.camera.position.y, rt.camera.position.z],
          toPos: targetPos,
          fromYaw: rt.yaw,
          toYaw: targetYaw,
          fromPitch: rt.pitch,
          toPitch: targetPitch,
          elapsed: 0,
          duration: .46,
        };
      } else {
        flight.current = null;
        rt.camera.position.set(...targetPos);
        rt.yaw = targetYaw;
        rt.pitch = targetPitch;
        rt.camera.rotation.order = 'YXZ';
        rt.camera.rotation.set(rt.pitch, rt.yaw, 0);
      }
      const room = project.rooms.find(r => inside([cameraCommand.pos[0], cameraCommand.pos[2]], r.polygon));
      // Saved v1 views do not carry a seated flag; recover a blocked saved eye too.
      risingTo.current = null;
      standOnMove.current = room && (cameraCommand.seated || !canWalk([cameraCommand.pos[0], cameraCommand.pos[2]], project,
        stageRef.current === 'furnished' ? variantRef.current.furniture : [])) ? room.id : null;
      if (room) {
        rt.lastRoom = room.id;
        rt.lightingRoom = room.id;
        if (rt.lighting?.updateFocus(room.id, rt.camera.position)) rt.renderer.shadowMap.needsUpdate = true;
      }
    } else {
      const shot = restoreOverview(cameraCommand, project.scale, rt.camera.position.distanceTo(rt.controls.target));
      // Flush residual orbit damping before installing the saved composition.
      const damping = rt.controls.enableDamping;
      rt.controls.enableDamping = false;
      rt.controls.update();
      rt.controls.enableDamping = damping;
      rt.camera.position.set(...shot.position);
      rt.controls.target.set(...shot.target);
      rt.controls.maxDistance = Math.max(rt.controls.maxDistance, rt.camera.position.distanceTo(rt.controls.target));
      rt.controls.update();
    }
    rt.invalidate();
    rt.emitPose(true);
  }, [cameraCommand, project.scale]);

  // Apply synchronized external camera (for VariantCompare passive half)
  useEffect(() => {
    const rt = runtime.current;
    if (!rt || !externalCamera) return;
    if (externalCamera.mode === 'walk') {
      rt.camera.position.set(externalCamera.x * project.scale, externalCamera.y, externalCamera.z * project.scale);
      rt.yaw = externalCamera.yaw;
      rt.pitch = externalCamera.pitch;
      rt.camera.rotation.order = 'YXZ';
      rt.camera.rotation.set(rt.pitch, rt.yaw, 0);
    } else {
      rt.camera.position.set(externalCamera.x * project.scale, externalCamera.y, externalCamera.z * project.scale);
      rt.camera.rotation.order = 'YXZ';
      rt.camera.rotation.set(externalCamera.pitch, externalCamera.yaw, 0);
    }
    rt.invalidate();
  }, [externalCamera, project.scale]);

  // Commits may deep-copy version-1 JSON. Compare content once per changed input,
  // never reserialize the material/photo catalogue for a camera tick or drag pose.
  const layoutSignature = useMemo(() => JSON.stringify([geometrySignature, project.walls, project.scale, project.ceilingHeight]),
    [geometrySignature, project.walls, project.scale, project.ceilingHeight]);
  const finishSignature = useMemo(() => JSON.stringify([
    project.materials, variant.finishes, variant.wallOverrides, variant.doorColor, variant.doorStyle, variant.skirtingColor, variant.skirtingHeight,
  ]), [project.materials, variant.finishes, variant.wallOverrides, variant.doorColor, variant.doorStyle, variant.skirtingColor, variant.skirtingHeight]);
  const lightSignature = useMemo(() => JSON.stringify([variant.lighting, variant.electrical.points.filter(pt => pt.type === 'light')]),
    [variant.lighting, variant.electrical.points]);
  const servicesSignature = useMemo(() => JSON.stringify([
    (showElectrical3D || stage === 'rough' || stage === 'finishes') ? variant.electrical.points : null,
    (showElectrical3D || stage === 'shell' || stage === 'rough') ? variant.engineering : null,
  ]), [showElectrical3D, stage, variant.electrical.points, variant.engineering]);

  useEffect(() => {
    const rt = runtime.current;
    if (!rt) return;
    const root = rt.architecture;
    disposeObjects(root); root.clear();
    rt.root.scale.setScalar(project.scale);
    rt.ring.scale.setScalar(project.scale);
    rt.zones.scale.setScalar(project.scale);
    buildSceneShell(root, project, variant, stage, mode, rt.renderer.capabilities.getMaxAnisotropy(), rt.invalidate, cutawayStyle);
    invalidateCasterShadows(rt.lighting, rt.renderer.shadowMap);
    rt.invalidate();
  }, [layoutSignature, finishSignature, mode, stage, cutawayStyle]);

  useEffect(() => {
    const rt = runtime.current;
    if (!rt) return;
    disposeObjects(rt.services); rt.services.clear();
    rt.services.add(buildElectricalAndEngineering3D(project, variant, stage, showElectrical3D));
    invalidateCasterShadows(rt.lighting, rt.renderer.shadowMap);
    rt.invalidate();
  }, [layoutSignature, servicesSignature, stage, showElectrical3D]);

  useEffect(() => {
    const rt = runtime.current;
    if (!rt) return;
    disposeObjects(rt.ring); rt.ring.clear();
    const r = project.rooms.find(r => r.id === selectedRoom);
    if (r && mode === '3d') {
      rt.ring.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(r.polygon.map(([x, z]) => new THREE.Vector3(x, .017, z))),
        new THREE.LineBasicMaterial({ color: '#366b59', transparent: true, opacity: .7 })));
    }
    rt.invalidate();
  }, [geometrySignature, selectedRoom, mode]);

  useEffect(() => {
    const rt = runtime.current;
    if (!rt) return;
    if (rt.lighting) { rt.scene.remove(rt.lighting); disposeObjects(rt.lighting); }
    // A quality-only change resizes existing shadow targets in setQuality.
    rt.lighting = sceneLighting(project, variant, quality, selectedRoom);
    rt.scene.add(rt.lighting);
    rt.renderer.domElement.dataset.activeLampCount = String(lampBudget(project, variant).active);
    invalidateCasterShadows(rt.lighting, rt.renderer.shadowMap);
    rt.invalidate();
  }, [layoutSignature, lightSignature]);

  useEffect(() => {
    const rt = runtime.current;
    if (!rt?.lighting) return;
    const position = rt.walk ? rt.camera.position : undefined;
    const roomId = (position && project.rooms.find(r => inside([position.x / project.scale, position.z / project.scale], r.polygon))?.id) ?? selectedRoom;
    rt.lightingRoom = roomId;
    rt.renderer.domElement.dataset.lightRoom = roomId;
    if (rt.lighting.updateFocus(roomId, position)) rt.renderer.shadowMap.needsUpdate = true;
    rt.invalidate();
  }, [layoutSignature, lightSignature, selectedRoom, mode]);

  useEffect(() => {
    const rt = runtime.current;
    if (!rt) return;
    if (rt.furniture.sync(stage === 'furnished' ? variant.furniture : [], project.scale)) {
      invalidateCasterShadows(rt.lighting, rt.renderer.shadowMap);
      rt.invalidate();
    }
  }, [variant.furniture, stage, project.scale]);

  useEffect(() => {
    const rt = runtime.current;
    if (!rt) return;
    syncLifeZones3D(rt.zones, project, stage === 'furnished' && showLifeZones ? variant : null);
    rt.invalidate();
  }, [variant.furniture, project.scale, stage, showLifeZones]);

  const conflicts = useMemo(() => stage !== 'furnished' ? new Set<string>() : new Set([
    ...furnitureOverlaps(project, variant.furniture).flatMap(o => [o.a.id, o.b.id]),
    ...doorwayObstructions(project, variant.furniture).map(d => d.furnitureId),
    ...doorSwingConflicts(project, variant.furniture).flatMap(c => c.furnitureId ? [c.furnitureId] : []),
  ]), [project, variant.furniture, stage]);

  useEffect(() => {
    const rt = runtime.current;
    if (!rt) return;
    const previous = new Map(rt.helperGroup.children.map(o => [o.name, o as THREE.BoxHelper]));
    for (const [id, group] of rt.furniture.groups) {
      if (id !== selectedFurniture && !conflicts.has(id)) continue;
      group.updateWorldMatrix(true, true);
      const helper = previous.get(id) ?? new THREE.BoxHelper(group);
      helper.setFromObject(group);
      helper.material.color.set(conflicts.has(id) ? '#a33b2e' : '#3c7764');
      if (!helper.parent) { helper.name = id; rt.helperGroup.add(helper); }
      previous.delete(id);
    }
    for (const helper of previous.values()) { rt.helperGroup.remove(helper); helper.dispose(); }
    rt.invalidate();
  }, [conflicts, selectedFurniture, variant.furniture, project.scale, stage]);


  useEffect(() => {
    const rt = runtime.current;
    if (!rt || !comparison) return;
    const { renderer } = rt;
    const alternate = new THREE.Group(), physical = new THREE.Group(), shell = new THREE.Group(), items = new THREE.Group();
    physical.scale.setScalar(project.scale);
    physical.add(shell, items, buildElectricalAndEngineering3D(project, comparison.variant, stage, showElectrical3D));
    buildSceneShell(shell, project, comparison.variant, stage, mode, renderer.capabilities.getMaxAnisotropy(), rt.invalidate, cutawayStyle);
    const lights = sceneLighting(project, comparison.variant, quality, selectedRoom);
    alternate.add(physical, lights); alternate.visible = false; rt.scene.add(alternate);
    const update = () => {
      invalidateCasterShadows(lights, renderer.shadowMap);
      rt.invalidate();
    };
    const furniture = retainedFurniture(items, update);
    furniture.sync(stage === 'furnished' ? comparison.variant.furniture : [], project.scale);
    const leftMarks = comparison.diff ? differenceMarks(rt.architecture, rt.furniture.groups, comparison.diff.left, comparison.diff, project.scale) : new THREE.Group();
    rt.scene.add(leftMarks);
    if (comparison.diff) alternate.add(differenceMarks(shell, furniture.groups, comparison.diff.right, comparison.diff, project.scale));
    // Editor-only aids are not differences (and would break identical-variant registration).
    rt.ring.visible = rt.helperGroup.visible = false;
    const left = [rt.root, leftMarks, ...(rt.lighting ? [rt.lighting] : [])];
    let lastRoom = '', alive = true;
    const bitmap = comparison.bitmap.current;
    const ctx = bitmap?.getContext('2d', { alpha: false });
    const paired = {
      syncCutaway(cutWalls: Set<number>) {
        applyWallCutaway(shell, cutWalls);
      },
      draw(frame: () => void) {
        if (lastRoom !== rt.lightingRoom) {
          if (lights.updateFocus(rt.lightingRoom, rt.walk ? rt.camera.position : undefined)) renderer.shadowMap.needsUpdate = true;
          lastRoom = rt.lightingRoom;
        }
        const dirty = renderer.shadowMap.needsUpdate;
        drawRegisteredPair(left, alternate, frame, () => {
          // Capture synchronously before WebGL's non-preserved backbuffer is reused for A.
          if (bitmap && ctx) {
            const source = renderer.domElement;
            if (bitmap.width !== source.width) bitmap.width = source.width;
            if (bitmap.height !== source.height) bitmap.height = source.height;
            ctx.drawImage(source, 0, 0);
          }
          renderer.shadowMap.needsUpdate = dirty;
        });
      },
      dispose() {
        if (!alive) return;
        alive = false;
        furniture.dispose(); disposeCompareLayer(alternate); disposeCompareLayer(leftMarks);
        rt.ring.visible = rt.helperGroup.visible = true;
        if (bitmap) { bitmap.width = 0; bitmap.height = 0; }
        if (rt.paired === paired) rt.paired = null;
      },
    };
    rt.paired = paired;
    update();
    return paired.dispose;
  }, [comparison, project, variant, mode, stage, cutawayStyle, selectedRoom, showElectrical3D, quality]);

  return <div className="scene-host" ref={host} aria-label={mode === 'walk' ? 'Интерьер квартиры: WASD для прогулки' : 'Трёхмерная квартира: перетаскивайте для вращения'}>
    {failure && <div className="webgl-error">3D недоступен в этом браузере. План 2D и все настройки работают.</div>}
  </div>;
}
