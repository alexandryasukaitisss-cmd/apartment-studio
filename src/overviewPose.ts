type Triple = [number, number, number];

/** Saved views and the plan use model X/Z, but vertical distances are physical metres. */
export function captureOrbitTarget(world: { x: number; y: number; z: number }, scale: number): Triple {
  return [world.x / scale, world.y, world.z / scale];
}

export function restoreOverview(command: { pos: Triple; target?: Triple; yaw?: number; pitch?: number }, scale: number, orbitDistance: number) {
  const toWorld = ([x, y, z]: Triple): Triple => [x * scale, y, z * scale];
  const position = toWorld(command.pos);
  if (command.target) return { position, target: toWorld(command.target) };
  // Older v1 bookmarks recorded a direction but no pivot. Reconstruct the
  // same line of sight; its exact historical pivot distance is unknowable.
  const { yaw = 0, pitch = 0 } = command;
  const d = Math.max(3, orbitDistance);
  const target: Triple = [
    position[0] - d * Math.cos(pitch) * Math.sin(yaw),
    position[1] + d * Math.sin(pitch),
    position[2] - d * Math.cos(pitch) * Math.cos(yaw),
  ];
  return { position, target };
}
