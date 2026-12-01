import { HUMAN_EYE_HEIGHT_M, type Point, type Project, type RenovationStage, type Variant } from './model';
import { runLayoutAudit } from './layoutAudit';
import { roomPresetViewpoints } from './viewpoints';

export interface TourShot {
  id: string;
  title: string;
  subtitle: string;
  roomId: string;
  mode: 'walk' | '3d';
  point: Point;
  yaw: number;
  pitch: number;
  eyeHeight: number;
  seated?: boolean;
  stage?: RenovationStage;
  focusFurnitureId?: string;
  action?: 'compare' | 'audit';
}

/**
 * Derive a runtime-only renovation decision tour from current apartment geometry,
 * live layout audit findings, and key room viewpoints (no JSON schema changes).
 */
export function buildDecisionTour(
  project: Project,
  variant: Variant,
  eyeHeight = HUMAN_EYE_HEIGHT_M,
): TourShot[] {
  const shots: TourShot[] = [];
  const usedRoomKinds = new Set<string>();
  const report = runLayoutAudit(project, variant);

  const pushRoomView = (
    roomId: string,
    id: string,
    title: string,
    subtitle: string,
    opts?: { preferSeated?: boolean; focusFurnitureId?: string; action?: 'compare' | 'audit' },
  ) => {
    const views = roomPresetViewpoints(project, variant, roomId, eyeHeight);
    if (!views.length) return;
    const chosen = opts?.preferSeated
      ? (views.find(v => v.seated) ?? views[0])
      : (views.find(v => !v.seated) ?? views[0]);
    shots.push({
      id,
      title,
      subtitle,
      roomId,
      mode: 'walk',
      point: chosen.point,
      yaw: chosen.yaw,
      pitch: chosen.pitch,
      eyeHeight: chosen.eyeHeight,
      seated: chosen.seated,
      focusFurnitureId: opts?.focusFurnitureId,
      action: opts?.action,
    });
  };

  // 1. Arrival & dirty-zone impression at entry
  const entryRoom = project.rooms.find(r => r.id === 'entry') ?? project.rooms[0];
  if (entryRoom) {
    pushRoomView(
      entryRoom.id,
      'tour:entry',
      `${entryRoom.name}: первое впечатление`,
      'Оценка прохода от входной двери, грязной зоны и хранения верхней одежды.',
    );
    usedRoomKinds.add(`${entryRoom.id}:stand`);
  }

  // 2. Top actionable audit finding (critical or warning)
  const topIssue = report.issues.find(i => (i.severity === 'error' || i.severity === 'warn') && i.roomId);
  if (topIssue && topIssue.roomId) {
    const issueRoom = project.rooms.find(r => r.id === topIssue.roomId);
    pushRoomView(
      topIssue.roomId,
      `tour:audit:${topIssue.id}`,
      `Аудит · ${topIssue.title}`,
      topIssue.detail,
      { focusFurnitureId: topIssue.furnitureId, action: 'audit' },
    );
    if (issueRoom) usedRoomKinds.add(`${issueRoom.id}:stand`);
  }

  // 3. Living / kitchen-living seated sightline (sofa to TV) + standing overview
  const living = project.rooms.find(r => r.id === 'living');
  if (living) {
    const livingViews = roomPresetViewpoints(project, variant, living.id, eyeHeight);
    const seatedView = livingViews.find(v => v.seated);
    if (seatedView) {
      shots.push({
        id: 'tour:living-seated',
        title: `${living.name}: ${seatedView.name}`,
        subtitle: 'Проверка расстояния и бликов до экрана на реальной высоте сидя; шаг WASD плавно поднимет в прогулку.',
        roomId: living.id,
        mode: 'walk',
        point: seatedView.point,
        yaw: seatedView.yaw,
        pitch: seatedView.pitch,
        eyeHeight: seatedView.eyeHeight,
        seated: true,
        action: project.variants.length > 1 ? 'compare' : undefined,
      });
    } else if (!usedRoomKinds.has(`${living.id}:stand`)) {
      pushRoomView(
        living.id,
        'tour:living',
        `${living.name}: планировка и свет`,
        'Основная жилая зона, обеденная группа и естественный свет от окон.',
        { action: project.variants.length > 1 ? 'compare' : undefined },
      );
      usedRoomKinds.add(`${living.id}:stand`);
    }
  }

  // 4. Key remaining rooms (bedroom, office/study, bathroom)
  for (const rId of ['bed1', 'bed3', 'bed2', 'bath1']) {
    if (shots.length >= 6) break;
    if (usedRoomKinds.has(`${rId}:stand`)) continue;
    const room = project.rooms.find(r => r.id === rId);
    if (!room) continue;
    pushRoomView(
      room.id,
      `tour:${room.id}`,
      `${room.name}: масштаб 186 см`,
      `Осмотр комнаты с высоты глаз ${Math.round(eyeHeight * 100)} см и проверка проходов.`,
    );
    usedRoomKinds.add(`${room.id}:stand`);
  }

  return shots;
}
