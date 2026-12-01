import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Home, BedDouble, Sofa, Bath, DoorOpen, Shirt, Grid2X2, Save, Undo2, Redo2, Copy,
  Download, Upload, PanelLeft, PanelRight, SlidersHorizontal, Mouse, ArrowUp, ArrowDown,
  ArrowLeft, ArrowRight, Maximize2, CircleHelp, Ruler, User, Compass, Layers,
  Columns2, Play, Square, BookmarkPlus, LayoutTemplate,
} from 'lucide-react';
import {
  type Project, type RenovationStage, type Surface,
  HUMAN_EYE_HEIGHT_M, createProject, duplicateVariant, parseProject, area, id as makeId,
  replaceFurniture, duplicateFurniture, boundFurniture, faceFurnitureInRoom,
  addFurnitureAt, duplicateElectricalPoint, removeElectricalPoint,
  removeEngineeringItem, makeFurniture, roomInteriorTarget,
} from './model';
import { loadProject, saveProject } from './storage';
import Plan from './Plan';
import { resolveDrag, projectDrag, commitDrag, dragFrameQueue, type TransientDrag, type DragPose, type DragInput, type DragKind } from './dragPreview';
import Scene, { type CameraCommand, type SceneContextTarget } from './Scene';
import SceneContextMenu from './SceneContextMenu';
import { isolateModalKey } from './modalKeys';
import { validContextTarget } from './contextMenu';
import Inspector, { type InspectorTab } from './Inspector';
import Onboarding from './Onboarding';
import ObjectActions, { type ObjectActionHandlers } from './ObjectActions';
import WallElevation from './WallElevation';
import VariantCompare from './VariantCompare';
import { kindNames, type Preset } from './furnitureCatalog';
import { commitProjectEdit, undoProject, redoProject } from './projectEdits';
import { nearestWalkPoint } from './walkCamera';
import { roomPresetViewpoints, type CameraPose } from './viewpoints';
import { type CutawayStyle } from './wallCutaway';
import { buildDecisionTour } from './decisionTour';

const stageLabels: Record<RenovationStage, string> = {
  shell: '0. Бетон',
  rough: '1. Черновая / инженерия',
  finishes: '2. Чистовая отделка',
  furnished: '3. С мебелью',
};

export default function App() {
  const [project, setProject] = useState<Project>(createProject);
  const [dragPreview, setDragPreview] = useState<TransientDrag | null>(null);
  const dragging = useRef(false);
  const [loaded, setLoaded] = useState(false);
  const [mode, setMode] = useState<'2d' | '3d' | 'walk' | 'split'>('3d');
  const [roomId, setRoomId] = useState('living');
  const [walkRoomId, setWalkRoomId] = useState('living');
  const [surfaceSelection, setSurfaceSelection] = useState<{ surface: Surface; wallIndex?: number; request: number }>();
  const [furnitureSelection, setFurnitureSelection] = useState(0);
  const [contextTarget, setContextTarget] = useState<SceneContextTarget | null>(null);
  const contextRef = useRef<SceneContextTarget | null>(null);
  const sceneRegion = useRef<HTMLElement>(null);
  const inspectorShell = useRef<HTMLDivElement>(null);
  const closeContextMenu = useCallback((restoreFocus = false) => {
    contextRef.current = null;
    setContextTarget(null);
    if (restoreFocus) sceneRegion.current?.focus();
  }, []);
  useEffect(() => { closeContextMenu() }, [project, mode, closeContextMenu]);

  const [quality, setQuality] = useState<'balanced' | 'high'>('balanced');
  const [stage, setStage] = useState<RenovationStage>('furnished');
  const [cutawayStyle, setCutawayStyle] = useState<CutawayStyle>('smart');
  const [walkEyeHeight, setWalkEyeHeight] = useState<number>(HUMAN_EYE_HEIGHT_M);
  const [furnitureId, setFurnitureId] = useState<string | null>(null);
  const [wallPreview, setWallPreview] = useState<DragPose | null>(null);
  const [electricalId, setElectricalId] = useState<string | null>(null);
  const [electricalVisible, setElectricalVisible] = useState(false);
  const [engineeringId, setEngineeringId] = useState<string | null>(null);
  const [engineeringVisible, setEngineeringVisible] = useState(false);
  const [lifeZonesVisible, setLifeZonesVisible] = useState(false);
  const [auditOverlayVisible, setAuditOverlayVisible] = useState(false);
  const [deliveryHighlightId, setDeliveryHighlightId] = useState<string | null>(null);
  const [measureMode, setMeasureMode] = useState(false);
  const [cameraPose, setCameraPose] = useState<CameraPose | null>(null);
  const [cameraCommand, setCameraCommand] = useState<CameraCommand | null>(null);
  const [autoTour, setAutoTour] = useState(false);
  const [tourPaused, setTourPaused] = useState(false);
  const [tourIndex, setTourIndex] = useState(0);

  const selectFurniture = (id: string | null) => { setElectricalId(null); setEngineeringId(null); setFurnitureId(id) };
  const selectElectrical = (id: string) => { setFurnitureId(null); setEngineeringId(null); setElectricalId(id); if (mode !== 'split') setMode('2d'); setElectricalVisible(true) };
  const selectEngineering = (id: string | null) => { setFurnitureId(null); setElectricalId(null); setEngineeringId(id); if (id) { if (mode !== 'split') setMode('2d'); setEngineeringVisible(true); } };

  const [status, setStatus] = useState('Загрузка…');
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [mobile, setMobile] = useState<'rooms' | 'settings' | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [inspectorCollapsed, setInspectorCollapsed] = useState(false);
  type Modal = 'onboarding' | 'variant' | 'compare' | 'elevation';
  const [modal, setModal] = useState<Modal | null>(() => {
    try { return localStorage.getItem('apartment-studio-onboarding-1') === 'done' ? null : 'onboarding' } catch { return null }
  });
  const modalOpener = useRef<HTMLElement | null>(null);
  const openModal = (next: Modal) => {
    modalOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setAutoTour(false);
    closeContextMenu();
    setModal(next);
  };
  useEffect(() => {
    if (!modal) {
      if (modalOpener.current?.isConnected) modalOpener.current.focus({ preventScroll: true });
      modalOpener.current = null;
      return;
    }
    const dialog = document.querySelector<HTMLElement>('.dialog-backdrop [aria-modal="true"]');
    if (!dialog?.contains(document.activeElement)) dialog?.querySelector<HTMLElement>('button, input, select')?.focus({ preventScroll: true });
  }, [modal]);
  const [inspectorTab, setInspectorTab] = useState<{ tab: InspectorTab; request: number }>();
  const closeOnboarding = useCallback(() => {
    setModal(null);
    try { localStorage.setItem('apartment-studio-onboarding-1', 'done') } catch { /* storage can be unavailable */ }
  }, []);
  const [variantName, setVariantName] = useState('');
  const history = useRef<{ past: Project[]; future: Project[] }>({ past: [], future: [] });
  const [, setHistoryVersion] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const projectRef = useRef(project);
  projectRef.current = project;
  const saveCounter = useRef(0);
  const variant = project.variants.find(v => v.id === project.activeVariantId)!;
  const selected = variant.furniture.find(f => f.id === furnitureId);
  const selectedElectrical = variant.electrical.points.find(pt => pt.id === electricalId);
  const selectedEngineering = variant.engineering?.items.find(it => it.id === engineeringId);
  const notify = useCallback((text: string, error = false) => setNotice({ text, error }), []);

  useEffect(() => {
    if (!notice || notice.error) return;
    const timer = window.setTimeout(() => setNotice(null), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    let active = true;
    void loadProject().then(saved => {
      if (active) {
        if (saved) setProject(saved);
        setStatus(saved ? 'Сохранено на устройстве' : 'Новый проект');
        setLoaded(true);
      }
    }).catch(() => {
      if (active) {
        setLoaded(true);
        setStatus('Хранилище недоступно');
        notify('Не удалось открыть локальное хранилище. Используйте экспорт проекта.', true);
      }
    });
    return () => { active = false; };
  }, [notify]);
  useEffect(() => {
    if (!loaded) return;
    setStatus('Сохраняем…');
    const token = ++saveCounter.current;
    const timer = window.setTimeout(() => {
      void saveProject(project).then(() => {
        if (token === saveCounter.current) setStatus('Сохранено на устройстве');
      }).catch(() => {
        setStatus('Не сохранено');
        notify('Недостаточно места или хранилище недоступно. Экспортируйте проект.', true);
      });
    }, 600);
    return () => clearTimeout(timer);
  }, [project, loaded, notify]);

  const mutate = useCallback((fn: (p: Project) => void): boolean => {
    if (dragging.current) return false;
    const previous = projectRef.current;
    let next: Project;
    try {
      next = commitProjectEdit(previous, history.current, fn);
    } catch (e) {
      notify((e as Error).message || 'Изменение не помещается в комнату.', true);
      return false;
    }
    if (next !== previous) {
      projectRef.current = next;
      setProject(next);
      setHistoryVersion(v => v + 1);
    }
    return true;
  }, [notify]);

  const undo = useCallback(() => {
    if (dragging.current) return;
    const prev = undoProject(projectRef.current, history.current);
    setProject(prev);
    projectRef.current = prev;
    setHistoryVersion(v => v + 1);
  }, []);
  const redo = useCallback(() => {
    if (dragging.current) return;
    const next = redoProject(projectRef.current, history.current);
    setProject(next);
    projectRef.current = next;
    setHistoryVersion(v => v + 1);
  }, []);

  const removeSelected = useCallback(() => {
    if (electricalId) {
      if (mutate(p => removeElectricalPoint(p, electricalId))) setElectricalId(null);
      return;
    }
    if (engineeringId) {
      if (mutate(p => removeEngineeringItem(p, engineeringId))) setEngineeringId(null);
      return;
    }
    if (!furnitureId || !projectRef.current.variants.find(v => v.id === projectRef.current.activeVariantId)?.furniture.some(f => f.id === furnitureId))
      return;
    if (mutate(p => {
      const v = p.variants.find(v => v.id === p.activeVariantId)!;
      v.furniture = v.furniture.filter(f => f.id !== furnitureId);
    }))
      setFurnitureId(null);
  }, [furnitureId, electricalId, engineeringId, mutate]);

  const objectActions: ObjectActionHandlers = {
    onDelete: removeSelected,
    onDuplicate: () => {
      let newId: string | undefined;
      if (selected && mutate(p => { newId = duplicateFurniture(p, selected.id).id }) && newId) {
        setFurnitureId(newId);
        notify('Копия создана рядом и выбрана.');
      }
    },
    onRotate: (step = 90) => {
      if (selected)
        mutate(p => {
          const v = p.variants.find(v => v.id === p.activeVariantId)!;
          v.furniture = v.furniture.map(f => f.id === selected.id ? boundFurniture({ ...f, rotation: (f.rotation + step + 360) % 360 }, p) : f);
        });
    },
    onFaceRoom: () => { if (selected) mutate(p => { faceFurnitureInRoom(p, selected.id) }) },
    onReplace: (preset: Preset) => !!selected && mutate(p => { replaceFurniture(p, selected.id, preset) }),
    onPlan: () => { setMode('2d'); setMobile(null) }
  };

  const previewQueue = useMemo(() => dragFrameQueue<DragInput>(input => {
    if (!dragging.current) return;
    try { setDragPreview(resolveDrag(projectRef.current, input)); }
    catch { /* Leave the last valid pose visible. A rejected drop reports the model error. */ }
  }, run => requestAnimationFrame(run), frame => cancelAnimationFrame(frame)), []);
  useEffect(() => previewQueue.clear, [previewQueue]);
  const previewDrag = (id: string, x: number, z: number, electrical = false, snap = true, kind?: DragKind) => {
    if (dragging.current) previewQueue.push({ kind: kind ?? (electrical ? 'electrical' : 'furniture'), id, x, z, snap });
  };
  const finishDrag = (id: string, x: number, z: number, electrical = false, snap = true, kind?: DragKind) => {
    if (!dragging.current) return;
    previewQueue.clear();
    dragging.current = false;
    setDragPreview(null);
    if (!mutate(p => commitDrag(p, { kind: kind ?? (electrical ? 'electrical' : 'furniture'), id, x, z, snap }))) return;
    if (electrical || kind === 'electrical' || kind === 'engineering') return;
    const moved = projectRef.current.variants.find(v => v.id === projectRef.current.activeVariantId)?.furniture.find(f => f.id === id);
    if (moved && moved.roomId !== roomId) {
      setRoomId(moved.roomId);
      setWalkRoomId(moved.roomId);
    }
  };
  const cancelDrag = useCallback(() => {
    previewQueue.clear();
    dragging.current = false;
    setDragPreview(null);
  }, [previewQueue]);

  const roomViews = useMemo(() => roomPresetViewpoints(project, variant, roomId, walkEyeHeight), [project, variant, roomId, walkEyeHeight]);

  const jumpToPresetView = useCallback((view: { roomId: string; point: [number, number]; yaw: number; pitch: number; eyeHeight: number; seated?: boolean }) => {
    setRoomId(view.roomId);
    setWalkRoomId(view.roomId);
    if (mode !== 'walk' && mode !== 'split') setMode('walk');
    setCameraCommand({
      id: Date.now() + Math.random(),
      mode: 'walk',
      pos: [view.point[0], view.eyeHeight, view.point[1]],
      seated: view.seated,
      yaw: view.yaw,
      pitch: view.pitch,
    });
  }, [mode]);

  const jumpToSavedView = useCallback((sv: NonNullable<typeof variant.savedViews>[number]) => {
    setRoomId(sv.roomId);
    setWalkRoomId(sv.roomId);
    setMode(sv.mode);
    setCameraCommand({
      id: Date.now() + Math.random(),
      mode: sv.mode,
      pos: sv.pos,
      target: sv.target,
      yaw: sv.yaw,
      pitch: sv.pitch,
    });
  }, []);

  const saveCurrentView = () => {
    if (!cameraPose) {
      notify('Сначала откройте 3D или прогулку, чтобы сохранить ракурс.', true);
      return;
    }
    const room = project.rooms.find(r => r.id === (cameraPose.roomId ?? roomId));
    const count = (variant.savedViews?.length ?? 0) + 1;
    const label = `${room?.name ?? 'Ракурс'} · вид ${count}`;
    if (mutate(p => {
      const v = p.variants.find(v => v.id === p.activeVariantId)!;
      v.savedViews ??= [];
      v.savedViews.push({
        id: makeId(),
        name: label,
        roomId: cameraPose.roomId ?? roomId,
        mode: cameraPose.mode,
        pos: [cameraPose.x, cameraPose.y, cameraPose.z],
        ...(cameraPose.mode === '3d' && cameraPose.target ? { target: cameraPose.target } : {}),
        yaw: cameraPose.yaw,
        pitch: cameraPose.pitch,
      });
    })) {
      notify(`Ракурс «${label}» сохранён в варианте.`);
    }
  };

  // Decision-driven renovation tour derived from live audit & viewpoints
  const tourShots = useMemo(
    () => (autoTour ? buildDecisionTour(project, variant, walkEyeHeight) : []),
    [autoTour, project, variant, walkEyeHeight],
  );
  const activeTourShot = autoTour && tourShots.length > 0 ? tourShots[tourIndex % tourShots.length] : null;

  const applyTourShot = useCallback((shot: ReturnType<typeof buildDecisionTour>[number]) => {
    setRoomId(shot.roomId);
    setWalkRoomId(shot.roomId);
    if (shot.focusFurnitureId) setFurnitureId(shot.focusFurnitureId);
    if (mode !== 'walk' && mode !== 'split') setMode('walk');
    setCameraCommand({
      id: Date.now() + Math.random(),
      mode: 'walk',
      pos: [shot.point[0], shot.eyeHeight, shot.point[1]],
      yaw: shot.yaw,
      pitch: shot.pitch,
      seated: shot.seated,
      animate: true,
    });
  }, [mode]);

  useEffect(() => {
    if (!activeTourShot) return;
    applyTourShot(activeTourShot);
  }, [activeTourShot?.id]);

  useEffect(() => {
    if (!autoTour || tourPaused || tourShots.length <= 1) return;
    const timer = window.setInterval(() => {
      setTourIndex(i => (i + 1) % tourShots.length);
    }, 5200);
    return () => window.clearInterval(timer);
  }, [autoTour, tourPaused, tourShots.length]);

  const toggleHuman186 = () => {
    const existingInRoom = variant.furniture.find(f => f.kind === 'person' && f.roomId === roomId);
    if (existingInRoom) {
      if (mutate(p => {
        const v = p.variants.find(v => v.id === p.activeVariantId)!;
        v.furniture = v.furniture.filter(f => f.id !== existingInRoom.id);
      })) {
        if (furnitureId === existingInRoom.id) setFurnitureId(null);
        notify('Фигура человека (186 см) убрана из комнаты.');
      }
      return;
    }
    const room = project.rooms.find(r => r.id === roomId)!;
    const [tx, tz] = roomInteriorTarget(room);
    const person = boundFurniture(makeFurniture('person', roomId, tx, tz), project);
    if (mutate(p => {
      p.variants.find(v => v.id === p.activeVariantId)!.furniture.push(person);
    })) {
      setStage('furnished');
      selectFurniture(person.id);
      notify('Поставлен человек ростом 186 см. Перетащите его мышью в любое место комнаты.');
    }
  };

  const openCompare = () => {
    // Compare replaces the main renderer. Preserve the workspace composition on remount.
    if (mode !== '2d' && cameraPose) {
      setCameraCommand({ id: Date.now(), mode: cameraPose.mode,
        pos: [cameraPose.x, cameraPose.y, cameraPose.z], target: cameraPose.target,
        yaw: cameraPose.yaw, pitch: cameraPose.pitch });
    }
    openModal('compare');
  };
  const duplicateForCompare = (): string | null => {
    let id: string | null = null;
    const ok = mutate(p => {
      const copy = duplicateVariant(p.variants.find(v => v.id === p.activeVariantId)!);
      p.variants.push(copy);
      id = copy.id;
    });
    return ok ? id : null;
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const editable = e.target instanceof Element && Boolean(e.target.closest('input,select,textarea,[contenteditable]:not([contenteditable="false"])'));
      if (modal) {
        isolateModalKey(e, editable, () => { if (modal === 'onboarding') closeOnboarding(); else setModal(null); });
        return;
      }
      if (contextRef.current) {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopImmediatePropagation();
          closeContextMenu(true);
        } else if (!(e.target instanceof Element && e.target.closest('[data-scene-context-menu]'))) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
        return;
      }
      if (editable)
        return;
      if (dragging.current) return; // The pointer owner handles Escape, including capture release.
      if ((e.key === 'Delete' || e.key === 'Backspace') && (selected || selectedElectrical || selectedEngineering)) {
        e.preventDefault();
        removeSelected();
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo(); else undo();
      }
      if (!e.metaKey && !e.ctrlKey && !e.altKey && (e.key === '[' || e.code === 'BracketLeft')) {
        e.preventDefault();
        setSidebarCollapsed(v => !v);
      }
      if (!e.metaKey && !e.ctrlKey && !e.altKey && (e.key === ']' || e.code === 'BracketRight')) {
        e.preventDefault();
        setInspectorCollapsed(v => !v);
      }
      if (e.key === 'Escape') {
        setAutoTour(false);
        setMobile(null);
        setElectricalId(null);
        setEngineeringId(null);
        setMeasureMode(false);
        if (mode === 'walk') setMode('3d');
        else setFurnitureId(null);
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [undo, redo, mode, selected, selectedElectrical, selectedEngineering, removeSelected, closeContextMenu, modal, closeOnboarding]);

  const select = (id: string) => {
    setAutoTour(false);
    setRoomId(id);
    setWalkRoomId(id);
    if (variant.electrical.points.find(pt => pt.id === electricalId)?.roomId !== id) setElectricalId(null);
    if (variant.engineering?.items.find(it => it.id === engineeringId)?.roomId !== id) setEngineeringId(null);
    if (project.variants.find(v => v.id === project.activeVariantId)?.furniture.find(f => f.id === furnitureId)?.roomId !== id)
      setFurnitureId(null);
  };
  const selectSurface = (id: string, surface: Surface, wallIndex?: number) => {
    setRoomId(id);
    setFurnitureId(null);
    setElectricalId(null);
    setEngineeringId(null);
    setSurfaceSelection(previous => ({ surface, ...(wallIndex !== undefined ? { wallIndex } : {}), request: (previous?.request ?? 0) + 1 }));
    setInspectorCollapsed(false);
    setMobile('settings');
  };
  const openContextMenu = (target: SceneContextTarget) => {
    if (!validContextTarget(projectRef.current, target)) return;
    window.dispatchEvent(new CustomEvent('apartment-walk', { detail: 'stop' }));
    contextRef.current = target;
    setContextTarget(target);
  };
  const focusInspector = () => {
    setInspectorCollapsed(false);
    requestAnimationFrame(() => inspectorShell.current?.focus());
  };
  const configureContextFurniture = () => {
    if (!contextTarget || !validContextTarget(projectRef.current, contextTarget) || !contextTarget.furnitureId) return;
    setRoomId(contextTarget.roomId);
    selectFurniture(contextTarget.furnitureId);
    setFurnitureSelection(request => request + 1);
    setMobile('settings');
    closeContextMenu();
    focusInspector();
  };
  const addContextFurniture = (preset: Preset): boolean => {
    if (!contextTarget || !validContextTarget(projectRef.current, contextTarget)) {
      notify('Место добавления больше недоступно.', true);
      closeContextMenu();
      return false;
    }
    let newId = '';
    if (!mutate(p => { newId = addFurnitureAt(p, contextTarget.roomId, contextTarget.x, contextTarget.z, preset).id })) return false;
    setStage('furnished');
    setRoomId(contextTarget.roomId);
    selectFurniture(newId);
    setFurnitureSelection(request => request + 1);
    setMobile('settings');
    closeContextMenu();
    focusInspector();
    return true;
  };
  async function save() {
    try {
      await saveProject(projectRef.current);
      setStatus('Сохранено на устройстве');
      notify('Проект сохранён на этом устройстве.');
    } catch {
      notify('Не удалось сохранить. Используйте экспорт JSON.', true);
    }
  }
  function exportFile() {
    const blob = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'kvartira-project.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify('Резервная копия проекта экспортирована.');
  }
  async function importFile(file: File) {
    closeContextMenu();
    try {
      if (file.size > 25_000_000) throw Error('Файл слишком большой (до 25 МБ).');
      const next = parseProject(await file.text());
      mutate(p => Object.assign(p, next));
      setFurnitureId(null);
      setElectricalId(null);
      closeOnboarding();
      notify('Проект импортирован. Отмена возвращает предыдущий проект.');
    } catch (e) {
      notify((e as Error).message, true);
    }
  }

  const hasHumanInRoom = variant.furniture.some(f => f.kind === 'person' && f.roomId === roomId);
  const activeVariant = useMemo(() => projectDrag(variant, dragPreview ?? (modal === 'elevation' ? wallPreview : null)), [variant, dragPreview, modal, wallPreview]);
  const sceneMode: '3d' | 'walk' = mode === 'walk' || mode === 'split' ? 'walk' : '3d';

  const handleMiniPlanJump = (x: number, z: number, targetRoomId: string) => {
    setAutoTour(false);
    const landing = nearestWalkPoint(project, stage === 'furnished' ? variant.furniture : [], targetRoomId, [x, z]);
    if (!landing) { notify('В этой комнате нет свободного места для прогулки.', true); return; }
    [x, z] = landing;
    setRoomId(targetRoomId);
    setWalkRoomId(targetRoomId);
    if (mode === 'walk' || mode === 'split') {
      const room = project.rooms.find(r => r.id === targetRoomId)!;
      const tgt = roomInteriorTarget(room);
      const yaw = Math.atan2(-(tgt[0] - x), -(tgt[1] - z));
      setCameraCommand({
        id: Date.now() + Math.random(),
        mode: 'walk',
        pos: [x, walkEyeHeight, z],
        yaw,
        pitch: -.08,
      });
    }
  };

  return <div className="app">
    <header className="header" inert={!!modal}>
      <div className="brand">
        <button
          className={`icon-button panel-toggle-btn ${!sidebarCollapsed ? 'panel-open' : ''}`}
          aria-label={sidebarCollapsed ? 'Показать панель помещений' : 'Скрыть панель помещений'}
          aria-expanded={!sidebarCollapsed}
          title={sidebarCollapsed ? 'Показать помещения ([)' : 'Скрыть помещения ([)'}
          onClick={() => setSidebarCollapsed(v => !v)}
        >
          <PanelLeft size={16} />
        </button>
        <Home size={20} strokeWidth={1.75} />
        <h1>Квартира</h1>
        <div className="project-subtitle">{project.name} · демо</div>
      </div>
      <nav className="view-switch" aria-label="Режим просмотра">
        {([['2d', 'План 2D'], ['3d', 'Объём 3D'], ['walk', 'Прогулка'], ['split', '2D + 3D']] as const).map(([m, n]) => <button key={m} className={mode === m ? 'active' : ''} aria-pressed={mode === m} onClick={() => {
          setAutoTour(false);
          if (m === 'walk' || m === 'split') setWalkRoomId(roomId);
          setMode(m);
          if (m !== '2d' && m !== 'split') setElectricalId(null);
          setMobile(null);
        }}>
          {n}
        </button>)}
      </nav>
      <div className="header-actions">
        <select className="variant-select" aria-label="Вариант дизайна" value={project.activeVariantId} onChange={e => {
          if (mutate(p => { p.activeVariantId = e.target.value })) {
            setFurnitureId(null);
            setElectricalId(null);
          }
        }}>
          {project.variants.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
        </select>
        <button className="icon-button help-button" aria-label="Как пользоваться" title="Как пользоваться" onClick={() => openModal('onboarding')}>
          <CircleHelp size={16} />
        </button>
        <button
          className={`icon-button panel-toggle-btn ${!inspectorCollapsed ? 'panel-open' : ''}`}
          aria-label={inspectorCollapsed ? 'Показать инспектор настроек' : 'Скрыть инспектор настроек'}
          aria-expanded={!inspectorCollapsed}
          title={inspectorCollapsed ? 'Показать инспектор (])' : 'Скрыть инспектор (])'}
          onClick={() => setInspectorCollapsed(v => !v)}
        >
          <PanelRight size={16} />
        </button>
        <button className="save-button primary" aria-label="Сохранить проект" onClick={() => void save()}>
          <Save size={15} />
          <span>Сохранить</span>
        </button>
      </div>
    </header>
    <div className="mobile-bar" inert={!!modal}>
      <button onClick={() => setMobile(mobile === 'rooms' ? null : 'rooms')}>
        <PanelLeft size={16} />
        Помещения
      </button>
      <span>{project.rooms.find(r => r.id === roomId)!.name}</span>
      <button onClick={() => setMobile(mobile === 'settings' ? null : 'settings')}>
        <SlidersHorizontal size={16} />
        Настройки
      </button>
    </div>
    <main inert={!!modal} className={`workspace ${sidebarCollapsed ? 'sidebar-collapsed' : ''} ${inspectorCollapsed ? 'inspector-collapsed' : ''}`}>
      <aside className={`room-sidebar ${mobile === 'rooms' ? 'mobile-open' : ''}`}>
        <div className="sidebar-title">
          <h2>Помещения</h2>
          <button className="icon-button" aria-label="Открыть размеры" title="План и размеры" onClick={() => { setMode('2d'); setInspectorCollapsed(false); setInspectorTab({ tab: 'sizes', request: Date.now() }); }}>
            <Maximize2 size={15} />
          </button>
        </div>
        <div className="rooms-list">
          {project.rooms.map(r => {
            const Icon = r.id === 'living' ? Sofa : r.id.startsWith('bath') ? Bath : r.id === 'closet' ? Shirt : r.id === 'balcony' ? Grid2X2 : r.id === 'entry' || r.id === 'corridor' ? DoorOpen : BedDouble;
            return <button key={r.id} className={r.id === roomId ? 'active' : ''} onClick={() => {
              select(r.id);
              setMobile(null);
            }}>
              <Icon size={22} strokeWidth={1.4} />
              <span>{r.name}</span>
              <small title={`По исходному плану: ${r.sourceArea} м²`}>
                ≈ {(area(r.polygon) * project.scale ** 2).toFixed(2).replace('.', ',')}
              </small>
            </button>;
          })}
        </div>
        <div className="mini-plan-panel">
          <div className="mini-heading">
            <span>{mode === 'walk' || mode === 'split' ? 'Карта камеры (клик — шаг)' : 'План квартиры 2D'}</span>
            <button className="icon-button" aria-label="Развернуть план 2D" onClick={() => setMode('2d')}>
              <Maximize2 size={15} />
            </button>
          </div>
          <Plan project={project} variant={variant} selectedRoom={roomId} selectedFurniture={furnitureId} onSelect={select} onFurniture={selectFurniture} cameraPose={mode !== '2d' ? cameraPose : null} onCameraJump={mode === 'walk' || mode === 'split' ? handleMiniPlanJump : undefined} mini />
        </div>
        <div className="project-tools">
          <button onClick={() => {
            setVariantName(variant.name);
            openModal('variant');
          }}>
            <Copy size={15} />
            Варианты и название
          </button>
          <button onClick={openCompare}>
            <Columns2 size={15} />
            Сравнить варианты
          </button>
          <button onClick={exportFile}>
            <Download size={15} />
            Экспорт проекта
          </button>
          <button onClick={() => fileRef.current?.click()}>
            <Upload size={15} />
            Импорт проекта
          </button>
          <input ref={fileRef} hidden type="file" accept="application/json,.json" aria-label="Импорт проекта JSON" onChange={e => {
            const f = e.target.files?.[0];
            if (f) void importFile(f);
            e.target.value = '';
          }} />
        </div>
        <small className="save-status" role="status">
          <span className={status.includes('Не') ? 'status-dot error' : 'status-dot'} />
          {status}
        </small>
      </aside>
      <section ref={sceneRegion} tabIndex={-1} className="canvas-region" aria-label="Визуализатор квартиры">
        <div className="canvas-top-stack">
          <div className="canvas-toolbar">
            <div className="undo-tools">
              <button className="icon-button" aria-label="Отменить" title="Отменить ⌘Z" disabled={!history.current.past.length} onClick={undo}>
                <Undo2 size={17} />
              </button>
              <button className="icon-button" aria-label="Повторить" title="Повторить ⇧⌘Z" disabled={!history.current.future.length} onClick={redo}>
                <Redo2 size={17} />
              </button>
            </div>
            {mode !== '2d' && <label className="image-quality toolbar-select" title="Стадия готовности ремонта в 3D">
              <Layers size={13} />
              <select aria-label="Стадия ремонта" value={stage} onChange={e => {
                const next = e.target.value as RenovationStage;
                setStage(next);
                if (next === 'rough') {
                  setElectricalVisible(true);
                  setEngineeringVisible(true);
                }
              }}>
                {(Object.entries(stageLabels) as [RenovationStage, string][]).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
              </select>
            </label>}
            {mode !== '2d' && <div className="viewpoint-tools">
              <select className="viewpoint-select" aria-label="Готовые ракурсы" value="" onChange={e => {
                const val = e.target.value;
                if (!val) return;
                setAutoTour(false);
                const presetView = roomViews.find(v => v.id === val);
                if (presetView) { jumpToPresetView(presetView); return; }
                const savedView = variant.savedViews?.find(v => v.id === val);
                if (savedView) jumpToSavedView(savedView);
              }}>
                <option value="" disabled>Ракурсы…</option>
                {roomViews.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
                {(variant.savedViews?.length ?? 0) > 0 && <optgroup label="Мои сохранённые">
                  {variant.savedViews!.map(sv => <option key={sv.id} value={sv.id}>★ {sv.name}</option>)}
                </optgroup>}
              </select>
              <button className="fit-view" title="Сохранить текущий ракурс камеры" onClick={saveCurrentView}>
                <BookmarkPlus size={14} />
              </button>
              <button className={`fit-view ${autoTour ? 'active-tool' : ''}`} aria-pressed={autoTour} title="Сюжетный тур по решениям ремонта и аудиту" onClick={() => {
                setAutoTour(v => {
                  const next = !v;
                  if (next) { setTourIndex(0); setTourPaused(false); }
                  return next;
                });
              }}>
                {autoTour ? <Square size={13} /> : <Play size={13} />}
                Тур
              </button>
            </div>}
            {mode === '3d' && <label className="image-quality toolbar-select" title="Режим разреза стен в 3D-обзоре">
              <select aria-label="Режим разреза стен" value={cutawayStyle} onChange={e => setCutawayStyle(e.target.value as CutawayStyle)}>
                <option value="smart">Разрез: умный</option>
                <option value="classic">Разрез: 1,2 м</option>
                <option value="full">Стены: полные</option>
              </select>
            </label>}
            <div className="toolbar-pill-group">
              <button className={`fit-view ${hasHumanInRoom ? 'active-tool' : ''}`} title="Поставить или убрать фигуру человека ростом 186 см для оценки масштаба" onClick={toggleHuman186}>
                <User size={14} />
                186 см
              </button>
              <button className={`fit-view ${lifeZonesVisible ? 'active-tool' : ''}`} aria-pressed={lifeZonesVisible} title="Показать рабочие зоны: открывание шкафов и техники, стулья, конус ТВ" onClick={() => setLifeZonesVisible(v => !v)}>
                <Compass size={14} />
                Зоны
              </button>
              <button className="fit-view" title="Открыть 2D-развёртку стен с точными высотами розеток и мебели" onClick={() => openModal('elevation')}>
                <LayoutTemplate size={14} />
                Развёртка
              </button>
              {mode === '3d' && <button className="fit-view" title="Вписать всю квартиру в кадр" onClick={() => window.dispatchEvent(new Event('apartment-fit'))}>
                <Maximize2 size={14} />
                Вписать
              </button>}
            </div>
            {(mode === 'walk' || mode === 'split') && <div className="ceiling-view-controls">
              <button aria-label="Уровень глаз" title="Переключить высоту глаз камеры (рост 186 см → глаза 174 см)" onClick={() => setWalkEyeHeight(h => Math.abs(h - HUMAN_EYE_HEIGHT_M) < .05 ? 1.6 : HUMAN_EYE_HEIGHT_M)}>
                {Math.abs(walkEyeHeight - HUMAN_EYE_HEIGHT_M) < .05 ? '👁 174 см' : '👁 160 см'}
              </button>
              <button aria-label="Осмотреть потолок" title="Посмотреть вверх без перемещения камеры" onClick={() => window.dispatchEvent(new CustomEvent('apartment-look', { detail: 'ceiling' }))}>↑ Потолок</button>
              <button aria-label="Смотреть прямо" title="Вернуть горизонтальный взгляд" onClick={() => window.dispatchEvent(new CustomEvent('apartment-look', { detail: 'forward' }))}>↔ Прямо</button>
            </div>}
            {(mode === '2d' || mode === 'split') && <div className="plan-layer-tools">
              <button className={`fit-view ${measureMode ? 'active-tool' : ''}`} aria-pressed={measureMode} title="Измерить расстояние между двумя точками на плане" onClick={() => setMeasureMode(v => !v)}>
                <Ruler size={14} />
                Линейка
              </button>
              <label className="electrical-layer-toggle"><input type="checkbox" checked={electricalVisible} onChange={e => { setElectricalVisible(e.target.checked); if (!e.target.checked) setElectricalId(null) }} />Электрика</label>
              <label className="electrical-layer-toggle"><input type="checkbox" checked={engineeringVisible} onChange={e => { setEngineeringVisible(e.target.checked); if (!e.target.checked) setEngineeringId(null) }} />Инженерия</label>
              <label className="electrical-layer-toggle"><input type="checkbox" checked={auditOverlayVisible} onChange={e => { setAuditOverlayVisible(e.target.checked); if (!e.target.checked) setDeliveryHighlightId(null); }} />Аудит</label>
            </div>}
            {mode !== '2d' && <label className="image-quality" title="Качество теней и сглаживания 3D">
              <select aria-label="Качество изображения" value={quality} onChange={e => setQuality(e.target.value as 'balanced' | 'high')}>
                <option value="balanced">Качество: среднее</option>
                <option value="high">Качество: высокое</option>
              </select>
            </label>}
          </div>

          {activeTourShot && <div className="tour-story-bar" role="region" aria-label="Сюжетный тур по ремонту">
            <div className="tour-story-copy">
              <span className="tour-step-pill">{`${(tourIndex % tourShots.length) + 1}/${tourShots.length}`}</span>
              <div>
                <strong>{activeTourShot.title}</strong>
                <span>{activeTourShot.subtitle}</span>
              </div>
            </div>
            <div className="tour-story-actions">
              <button aria-label="Предыдущий шаг тура" onClick={() => { setTourPaused(true); setTourIndex(i => (i - 1 + tourShots.length) % tourShots.length); }}>←</button>
              <button onClick={() => setTourPaused(p => !p)}>{tourPaused ? 'Авто' : 'Пауза'}</button>
              <button aria-label="Следующий шаг тура" onClick={() => { setTourPaused(true); setTourIndex(i => (i + 1) % tourShots.length); }}>→</button>
              {activeTourShot.action === 'audit' && <button onClick={() => { setTourPaused(true); setInspectorCollapsed(false); setInspectorTab({ tab: 'audit', request: Date.now() }); }}>Аудит</button>}
              {activeTourShot.action === 'compare' && <button onClick={() => { setTourPaused(true); openCompare(); }}>Сравнить</button>}
              <button aria-label="Завершить тур" onClick={() => setAutoTour(false)}>×</button>
            </div>
          </div>}

          {mode !== '2d' && stage !== 'furnished' && <div className="stage-banner">
            <span>{`Показана стадия «${stageLabels[stage]}» — мебель скрыта для осмотра стен и инженерии.`}</span>
            <button onClick={() => setStage('furnished')}>Вернуть мебель</button>
          </div>}

          {(mode === '2d' || mode === 'split') && (lifeZonesVisible || auditOverlayVisible || electricalVisible || engineeringVisible) && <div className="plan-legend-bar" aria-label="Легенда активных слоёв">
            {lifeZonesVisible && <>
              <span><i style={{ background: '#d97706' }} />Открывание дверец</span>
              <span><i style={{ background: '#2f7a62' }} />Стулья</span>
              <span><i style={{ background: '#2563eb' }} />Конус ТВ</span>
            </>}
            {electricalVisible && <span><b>Р / В / С / И / Т</b> Розетка · Выключатель · Свет · Интернет · Техника</span>}
            {engineeringVisible && <span><b>Ст / Б / К</b> Стояк · Радиатор · Кондиционер · <i style={{ background: '#e67e22' }} />Тёплый пол</span>}
            {auditOverlayVisible && <>
              <span><i style={{ background: '#9b6633' }} />Грязная зона</span>
              <span><i style={{ background: '#2c6b94' }} />Уклон канализации</span>
              {deliveryHighlightId && <span><i style={{ background: '#1f7a54' }} />Маршрут заноса</span>}
            </>}
          </div>}

          {selected && mode !== 'walk' && (mode === '2d' || stage === 'furnished') && <div className="selected-object-bar">
            <strong>{`${selected.label || kindNames[selected.kind]} · ${Math.round(selected.width * 100)} × ${Math.round(selected.depth * 100)} × ${Math.round(selected.height * 100)} см`}</strong>
            <ObjectActions key={selected.id} selected={selected} {...objectActions} />
          </div>}
        </div>

        {modal === 'compare' ? <div className="compare-placeholder">Режим сравнения вариантов открыт…</div> : mode === '2d' ? <div className="plan-stage">
          <Plan project={project} dragPreview={dragPreview} committedVariant={variant} variant={activeVariant} selectedRoom={roomId} selectedFurniture={furnitureId} onSelect={select} onEnterRoom={id => { select(id); setMode('split'); }} onFurniture={selectFurniture} electricalVisible={electricalVisible} selectedElectrical={electricalId} onElectrical={selectElectrical} engineeringVisible={engineeringVisible} selectedEngineering={engineeringId} onEngineering={selectEngineering} lifeZonesVisible={lifeZonesVisible} auditOverlayVisible={auditOverlayVisible} deliveryHighlightId={deliveryHighlightId} measureMode={measureMode} onDragStart={() => { dragging.current = true }} onDrag={previewDrag} onDragEnd={finishDrag} onDragCancel={cancelDrag} />
        </div> : mode === 'split' ? <div className="split-stage">
          <div className="split-pane split-plan">
            <Plan project={project} dragPreview={dragPreview} committedVariant={variant} variant={activeVariant} selectedRoom={roomId} selectedFurniture={furnitureId} onSelect={select} onFurniture={selectFurniture} electricalVisible={electricalVisible} selectedElectrical={electricalId} onElectrical={selectElectrical} engineeringVisible={engineeringVisible} selectedEngineering={engineeringId} onEngineering={selectEngineering} lifeZonesVisible={lifeZonesVisible} auditOverlayVisible={auditOverlayVisible} deliveryHighlightId={deliveryHighlightId} cameraPose={cameraPose} measureMode={measureMode} onDragStart={() => { dragging.current = true }} onDrag={previewDrag} onDragEnd={finishDrag} onDragCancel={cancelDrag} />
          </div>
          <div className="split-pane split-scene">
            <Scene interactive={!modal} project={project} interactionActive={!!dragPreview} variant={activeVariant} mode="walk" selectedRoom={walkRoomId} selectedFurniture={furnitureId} onSelect={select} onFurniture={selectFurniture} onSurface={selectSurface} onContext={openContextMenu} quality={quality} stage={stage} showElectrical3D={electricalVisible} showLifeZones={lifeZonesVisible} walkEyeHeight={walkEyeHeight} cameraCommand={cameraCommand} onCameraPose={setCameraPose} onDragStart={() => { dragging.current = true }} onDrag={previewDrag} onDragEnd={finishDrag} onDragCancel={cancelDrag} />
          </div>
        </div> : <Scene interactive={!modal} project={project} interactionActive={!!dragPreview} variant={activeVariant} mode={sceneMode} selectedRoom={mode === 'walk' ? walkRoomId : roomId} selectedFurniture={furnitureId} onSelect={select} onFurniture={selectFurniture} onSurface={selectSurface} onContext={openContextMenu} quality={quality} stage={stage} cutawayStyle={cutawayStyle} showElectrical3D={electricalVisible} showLifeZones={lifeZonesVisible} walkEyeHeight={walkEyeHeight} cameraCommand={cameraCommand} onCameraPose={setCameraPose} onDragStart={() => { dragging.current = true }} onDrag={previewDrag} onDragEnd={finishDrag} onDragCancel={cancelDrag} />}
        {contextTarget && validContextTarget(project, contextTarget) && <SceneContextMenu target={contextTarget} roomName={project.rooms.find(r => r.id === contextTarget.roomId)!.name} furnitureName={contextTarget.furnitureId ? kindNames[variant.furniture.find(f => f.id === contextTarget.furnitureId)!.kind] : undefined} onClose={closeContextMenu} onFurniture={configureContextFurniture} onAdd={addContextFurniture} onSurface={() => {
          if (contextTarget.surface) selectSurface(contextTarget.roomId, contextTarget.surface, contextTarget.wallIndex);
          closeContextMenu();
          focusInspector();
        }} />}
        <div className="canvas-bottom">
          <div className="canvas-help">
            <Mouse size={18} />
            <span>
              {mode === 'walk' ? 'Клик по мини-плану слева переносит камеру · потяните — взгляд · WASD — шаг · Esc — выйти' : mode === 'split' ? 'Слева — план 2D с конусом камеры, справа — вид глазами человека (186 см)' : mode === '3d' ? 'Потяните — вращение · выберите предмет и потяните по полу — переместить · клик по стене — акцентная отделка' : measureMode ? 'Режим линейки: кликните или протяните между двумя точками · Esc — выйти' : 'Двойной клик по комнате — вход в 2D + 3D · потяните предмет — сдвиг (Option/Alt без привязки) · ⌘Z — отменить'}
            </span>
          </div>
          <div className="day-switch compact">
            <button className={variant.lighting.mode === 'day' ? 'active' : ''} onClick={() => mutate(p => {
              p.variants.find(v => v.id === p.activeVariantId)!.lighting.mode = 'day';
            })}>☼ День</button>
            <button className={variant.lighting.mode === 'evening' ? 'active' : ''} onClick={() => mutate(p => {
              p.variants.find(v => v.id === p.activeVariantId)!.lighting.mode = 'evening';
            })}>☾ Вечер</button>
            <button className={variant.lighting.mode === 'uniform' ? 'active' : ''} title="Ровный свет для сравнения отделки и мебели" onClick={() => mutate(p => {
              p.variants.find(v => v.id === p.activeVariantId)!.lighting.mode = 'uniform';
            })}>Всё освещено</button>
          </div>
        </div>
        {(mode === 'walk' || mode === 'split') && <div className="walk-controls" aria-label="Управление прогулкой">
          {[[ArrowUp, 'w', 'Вперёд'], [ArrowLeft, 'a', 'Влево'], [ArrowDown, 's', 'Назад'], [ArrowRight, 'd', 'Вправо']].map(([Icon, key, label]) => {
            const I = Icon as typeof ArrowUp;
            return <button key={key as string} aria-label={label as string} onPointerDown={e => {
              if (contextRef.current) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              window.dispatchEvent(new CustomEvent('apartment-walk', { detail: key }));
            }} onPointerUp={() => window.dispatchEvent(new CustomEvent('apartment-walk', { detail: 'stop' }))} onPointerCancel={() => window.dispatchEvent(new CustomEvent('apartment-walk', { detail: 'stop' }))}>
              <I size={21} />
            </button>;
          })}
        </div>}
        <div className="scene-caption">
          {`${project.name} · ${stageLabels[stage]} · потолок ${project.ceilingHeight.toFixed(2).replace('.', ',')} м`}
        </div>
      </section>
      <div ref={inspectorShell} tabIndex={-1} className={`inspector-shell ${mobile === 'settings' ? 'mobile-open' : ''}`}>
        <Inspector
          tabRequest={inspectorTab}
          surfaceSelection={surfaceSelection}
          furnitureSelection={furnitureSelection}
          project={project}
          variant={variant}
          roomId={roomId}
          furnitureId={furnitureId}
          mutate={mutate}
          onSelectRoom={select}
          onSelectFurniture={selectFurniture}
          notify={notify}
          objectActions={objectActions}
          auditOverlayVisible={auditOverlayVisible}
          onToggleAuditOverlay={v => {
            setAuditOverlayVisible(v);
            if (v && mode !== '2d' && mode !== 'split') setMode('2d');
            if (!v) setDeliveryHighlightId(null);
          }}
          deliveryHighlightId={deliveryHighlightId}
          onSelectDeliveryItem={id => {
            setDeliveryHighlightId(id);
            if (id && mode !== '2d' && mode !== 'split') setMode('2d');
          }}
          onSwitchMode={nextMode => {
            setAutoTour(false);
            if (nextMode === 'walk' || nextMode === 'split') setWalkRoomId(roomId);
            setMode(nextMode);
          }}
          onToggleOverlay={(overlay, visible) => {
            if (overlay === 'audit') {
              setAuditOverlayVisible(visible);
              if (visible && mode !== '2d' && mode !== 'split') setMode('2d');
            } else if (overlay === 'lifeZones') {
              setLifeZonesVisible(visible);
            } else if (overlay === 'electrical') {
              setElectricalVisible(visible);
              if (visible && mode !== '2d' && mode !== 'split') setMode('2d');
            } else if (overlay === 'engineering') {
              setEngineeringVisible(visible);
              if (visible && mode !== '2d' && mode !== 'split') setMode('2d');
            }
          }}
          onOpenElevation={targetRoomId => {
            if (targetRoomId) setRoomId(targetRoomId);
            openModal('elevation');
          }}
          onOpenCompare={openCompare}
          onPreviewStage={nextStage => {
            if (stage !== nextStage) {
              setStage(nextStage);
              if (mode === '2d') setMode('3d');
              notify(`Показана стадия: ${stageLabels[nextStage]}`);
            }
          }}
          onOpenElectrical={() => { setElectricalVisible(true); setFurnitureId(null); }}
          electrical={{
            project, variant, roomId, pointId: electricalId, visible: electricalVisible, mutate,
            onSelect: selectElectrical,
            onVisible: visible => { setElectricalVisible(visible); if (!visible) setElectricalId(null); },
            onDelete: removeSelected,
            onDuplicate: () => {
              let newId = '';
              if (selectedElectrical && mutate(p => { newId = duplicateElectricalPoint(p, selectedElectrical.id).id })) selectElectrical(newId);
            },
            engineering: {
              itemId: engineeringId,
              visible: engineeringVisible,
              onSelect: selectEngineering,
              onVisible: visible => { setEngineeringVisible(visible); if (!visible) setEngineeringId(null); }
            }
          }}
        />
      </div>
    </main>
    {notice && <div inert={!!modal} className={`toast ${notice.error ? 'error' : ''}`} role={notice.error ? 'alert' : 'status'}>
      <span>{notice.text}</span>
      <button aria-label="Закрыть сообщение" onClick={() => setNotice(null)}>×</button>
    </div>}
    {modal === 'onboarding' && <Onboarding onClose={closeOnboarding} onImport={file => void importFile(file)} onOpenSizes={() => {
      closeOnboarding();
      setMode('2d');
      setMobile('settings');
      setInspectorTab({ tab: 'sizes', request: Date.now() });
    }} />}
    {modal === 'elevation' && <WallElevation project={project} variant={variant} roomId={roomId} mutate={mutate}
      initialItem={electricalId ? { kind: 'electrical', id: electricalId } : engineeringId ? { kind: 'engineering', id: engineeringId } : furnitureId ? { kind: 'furniture', id: furnitureId } : null}
      initialWallIndex={electricalId || engineeringId || furnitureId ? null : surfaceSelection?.wallIndex}
      onSelectRoom={select} onPreview={setWallPreview} onSelectItem={item => {
        setElectricalId(item.kind === 'electrical' ? item.id : null);
        setEngineeringId(item.kind === 'engineering' ? item.id : null);
        setFurnitureId(item.kind === 'furniture' ? item.id : null);
        if (item.kind === 'electrical') setElectricalVisible(true);
        if (item.kind === 'engineering') setEngineeringVisible(true);
      }} onClose={() => setModal(null)} />}
    {modal === 'compare' && <VariantCompare onDuplicate={duplicateForCompare} project={project} roomId={roomId} stage={stage} onClose={() => setModal(null)} />}
    {modal === 'variant' && <div className="dialog-backdrop" onClick={() => setModal(null)}>
      <section className="dialog" role="dialog" aria-modal="true" aria-labelledby="variant-title" onClick={e => e.stopPropagation()}>
        <h2 id="variant-title">Варианты дизайна</h2>
        <p>Каждый вариант сохраняет свою отделку, мебель, свет, двери, плинтус и электрику.</p>
        <label>
          Название текущего варианта
          <input autoFocus aria-label="Название варианта" value={variantName} maxLength={80} onChange={e => setVariantName(e.target.value)} />
        </label>
        <div className="dialog-actions">
          <button className="outline" onClick={() => setModal(null)}>Закрыть</button>
          <button className="outline" onClick={() => {
            mutate(p => {
              const v = p.variants.find(v => v.id === p.activeVariantId)!;
              const copied = duplicateVariant(v);
              p.variants.push(copied);
              p.activeVariantId = copied.id;
            });
            setModal(null);
            setFurnitureId(null);
            setElectricalId(null);
            notify('Создан независимый вариант.');
          }} disabled={project.variants.length >= 20}>
            <Copy size={15} />
            Дублировать
          </button>
          <button className="primary" disabled={!variantName.trim()} onClick={() => {
            mutate(p => {
              p.variants.find(v => v.id === p.activeVariantId)!.name = variantName.trim();
            });
            setModal(null);
          }}>Переименовать</button>
        </div>
      </section>
    </div>}
  </div>;
}
