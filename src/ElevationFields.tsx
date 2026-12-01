import { useState } from 'react';
import { type WallEdit } from './wallEditor';

export const cm = (metres: number) => Number((metres * 100).toFixed(2));

/** Typing is a draft; both axes form one project edit on submit. */
export function ElevationFields({ item, label, maxU, maxH, apply }: {
  item: WallEdit; label: string; maxU: number; maxH: number; apply: (edit: WallEdit) => void;
}) {
  const [u, setU] = useState(String(cm(item.u))), [h, setH] = useState(String(cm(item.height)));
  return <form className="elevation-editor" onSubmit={e => {
    e.preventDefault();
    apply({ ...item, u: Number(u) / 100, height: Number(h) / 100 });
  }}>
    <strong>{label}</strong>
    <label>От левого угла, см<input type="number" step="any" min="0" max={cm(maxU)} required value={u} onChange={e => setU(e.target.value)} /></label>
    <label>{item.kind === 'furniture' ? 'Низ от пола, см' : 'От пола, см'}<input type="number" step="any" min="0" max={cm(maxH)} required value={h} onChange={e => setH(e.target.value)} /></label>
    <button className="outline" type="submit">Применить</button>
  </form>;
}
