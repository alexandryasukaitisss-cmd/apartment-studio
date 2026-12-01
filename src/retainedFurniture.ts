import * as THREE from 'three';
import type { Furniture } from './model';
import { furnitureMesh } from './furniture';
import { attachCustomGlbToFurnitureGroup } from './customModels';
import { disposeObjects } from './sceneRendering';

/** Owns model meshes and their pending asset loads. Selection/lighting never own these resources. */
export function retainedFurniture(parent: THREE.Group, assetReady: () => void) {
  const groups = new Map<string, THREE.Group>();
  const signatures = new Map<string, string>();
  const pending = new Map<string, { cancel(): void }>();
  function remove(id: string) {
    pending.get(id)?.cancel(); pending.delete(id);
    const group = groups.get(id)!;
    parent.remove(group); disposeObjects(group); groups.delete(id); signatures.delete(id);
  }
  return {
    groups,
    sync(items: readonly Furniture[], scale: number) {
      let changed = false;
      const ids = new Set(items.map(f => f.id));
      for (const id of groups.keys()) if (!ids.has(id)) { remove(id); changed = true; }
      for (const f of items) {
        const signature = JSON.stringify([f.kind, f.width, f.height, f.depth, f.color, f.modelAssetId]);
        let group = groups.get(f.id);
        if (!group || signatures.get(f.id) !== signature) {
          if (group) remove(f.id);
          // Keep the entire pose on the outer group. Even delayed GLBs inherit its latest pose.
          group = furnitureMesh({ ...f, elevation: 0 });
          groups.set(f.id, group); signatures.set(f.id, signature); parent.add(group);
          if (f.kind === 'custom_glb' && f.modelAssetId) {
            pending.set(f.id, attachCustomGlbToFurnitureGroup(group, f.modelAssetId, f.id, f.roomId,
              f.width, f.height, f.depth, 0, assetReady));
          }
          changed = true;
        }
        const y = (f.elevation ?? 0) / scale, rotation = -f.rotation * Math.PI / 180;
        if (group.position.x !== f.x || group.position.z !== f.z || group.position.y !== y ||
            group.rotation.y !== rotation || group.scale.x !== 1 / scale) {
          group.position.set(f.x, y, f.z); group.rotation.y = rotation; group.scale.setScalar(1 / scale);
          changed = true;
        }
        if (group.userData.roomId !== f.roomId) {
          group.traverse(o => { o.userData.roomId = f.roomId; });
          changed = true;
        }
      }
      return changed;
    },
    dispose() { for (const id of groups.keys()) remove(id); },
  };
}
