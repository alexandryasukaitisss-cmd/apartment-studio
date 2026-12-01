import { useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { HUMAN_EYE_HEIGHT_M, type Project, type RenovationStage } from './model';
import Scene from './Scene';
import { compareDifferences, curtainPercent } from './registeredCompare';

const noop = () => {};

export default function VariantCompare({
  project, roomId, stage, onClose, onDuplicate,
}: {
  project: Project; roomId: string; stage: RenovationStage; onClose: () => void; onDuplicate: () => string | null;
}) {
  const [leftId, setLeftId] = useState(project.activeVariantId);
  const [rightId, setRightId] = useState(() => project.variants.find(v => v.id !== project.activeVariantId)?.id ?? project.activeVariantId);
  const [compareMode, setCompareMode] = useState<'walk' | '3d'>('walk');
  const [compareRoom, setCompareRoom] = useState(roomId);
  const [split, setSplit] = useState(50);
  const [highlight, setHighlight] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  const bitmap = useRef<HTMLCanvasElement>(null);
  const pointer = useRef<number | null>(null);

  const leftVariant = project.variants.find(v => v.id === leftId) ?? project.variants[0];
  const rightVariant = project.variants.find(v => v.id === rightId) ?? project.variants[0];
  const diff = useMemo(() => compareDifferences(project, leftVariant, rightVariant), [project, leftVariant, rightVariant]);
  const comparison = useMemo(() => ({ variant: rightVariant, bitmap, diff: highlight ? diff : undefined }), [rightVariant, diff, highlight]);
  const moveDivider = (clientX: number) => {
    const rect = viewport.current?.getBoundingClientRect();
    if (rect && rect.width > 0) setSplit(curtainPercent(clientX, rect.left, rect.width));
  };

  return <div className="dialog-backdrop" onClick={onClose}>
    <section className="dialog compare-dialog" role="dialog" aria-modal="true" aria-labelledby="compare-title" onClick={e => e.stopPropagation()}>
      <div className="dialog-header">
        <div>
          <h2 id="compare-title">Сравнение вариантов (шторка До / После)</h2>
          <p className="small-note">{project.variants.length < 2 ? 'Для сравнения нужен второй вариант. Исходный вариант останется без изменений.' : 'Потяните за границу, чтобы сравнить варианты. Потяните в стороне от границы, чтобы изменить ракурс.'}</p>
        </div>
        <button className="icon-button" aria-label="Закрыть сравнение" onClick={onClose}><X size={18} /></button>
      </div>
      {project.variants.length < 2 ? <div className="dialog-actions">
        <button className="primary" onClick={() => { const id = onDuplicate(); if (id) setRightId(id); }}>Создать копию для сравнения</button>
      </div> : <>
      <div className="compare-controls">
        <label className="field">
          <span>Слева</span>
          <select aria-label="Вариант слева" value={leftVariant.id} onChange={e => setLeftId(e.target.value)}>
            {project.variants.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </label>
        <label className="field">
          <span>Справа</span>
          <select aria-label="Вариант справа" value={rightVariant.id} onChange={e => setRightId(e.target.value)}>
            {project.variants.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </label>
        <label className="field">
          <span>Комната</span>
          <select aria-label="Комната для сравнения" value={compareRoom} onChange={e => setCompareRoom(e.target.value)}>
            {project.rooms.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </label>
        <div className="surface-tabs compact-tabs">
          <button className={compareMode === 'walk' ? 'active' : ''} onClick={() => setCompareMode('walk')}>Внутри</button>
          <button className={compareMode === '3d' ? 'active' : ''} onClick={() => setCompareMode('3d')}>Объём 3D</button>
        </div>
      </div>
      <label className="compare-difference-toggle"><input type="checkbox" checked={highlight} onChange={e => setHighlight(e.target.checked)} />
        Отметить отличия мебели и отделки <span>({diff.count})</span>
      </label>
      <div className="compare-viewport" ref={viewport}>
        <div className="compare-layer">
          <Scene project={project} variant={leftVariant} mode={compareMode} selectedRoom={compareRoom} selectedFurniture={null} onSelect={noop} onFurniture={noop} stage={stage} walkEyeHeight={HUMAN_EYE_HEIGHT_M} comparison={comparison} />
        </div>
        <div className="compare-layer compare-right" style={{ clipPath: `inset(0 0 0 ${split}%)` }}>
          <canvas ref={bitmap} className="compare-bitmap" aria-hidden="true" />
        </div>
        <div className="compare-divider" role="slider" tabIndex={0} aria-label="Граница сравнения" aria-orientation="horizontal"
          aria-valuemin={0} aria-valuemax={100} aria-valuenow={split} aria-valuetext={`Левый вариант: ${split}%`}
          style={{ left: `${split}%` }}
          onPointerDown={e => {
            if (e.button !== 0 || !e.isPrimary || pointer.current !== null) return;
            e.preventDefault(); e.currentTarget.focus(); pointer.current = e.pointerId;
            e.currentTarget.setPointerCapture(e.pointerId); moveDivider(e.clientX);
          }}
          onPointerMove={e => { if (pointer.current === e.pointerId) moveDivider(e.clientX); }}
          onPointerUp={e => { if (pointer.current === e.pointerId) { moveDivider(e.clientX); pointer.current = null; } }}
          onLostPointerCapture={() => { pointer.current = null; }} onPointerCancel={() => { pointer.current = null; }}
          onKeyDown={e => {
            const step = e.shiftKey ? 10 : 1;
            const key = e.key;
            if (!['ArrowLeft','ArrowRight','ArrowDown','ArrowUp','Home','End'].includes(key)) return;
            e.preventDefault(); e.stopPropagation();
            setSplit(v => key === 'Home' ? 0 : key === 'End' ? 100 : Math.min(100, Math.max(0, v + (key === 'ArrowRight' || key === 'ArrowUp' ? step : -step))));
          }}>
          <span aria-hidden="true">⇄</span>
        </div>
        <div className="compare-badge left">{leftVariant.name}</div>
        <div className="compare-badge right">{rightVariant.name}</div>
      </div>
      <label className="compare-slider-bar">
        <span>Положение шторки ({split}%)</span>
        <input aria-label="Положение шторки сравнения" type="range" min="0" max="100" value={split} onChange={e => setSplit(Number(e.target.value))} />
      </label>
      </>}
    </section>
  </div>;
}
