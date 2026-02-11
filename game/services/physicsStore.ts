// Simple mutable store for physics body positions.
// Avoids complex callback chains between Canvas internals and React state.

interface PhysicsState {
  bodyPositions: Record<string, number>;   // id -> y position
  bodyVelocities: Record<string, number>;  // id -> absolute y velocity
  bodyPositions3D: Record<string, [number, number, number]>; // id -> full xyz
}

export const physicsState: PhysicsState = {
  bodyPositions: {},
  bodyVelocities: {},
  bodyPositions3D: {},
};

export function getMaxHeight(): number {
  const ys = Object.values(physicsState.bodyPositions);
  if (ys.length === 0) return 0;
  return Math.max(...ys) + 1.5; // approximate half-object-height offset
}

export function hasAnyFallen(): boolean {
  return Object.values(physicsState.bodyPositions).some(y => y < -10);
}

export function isSettled(): boolean {
  const vels = Object.values(physicsState.bodyVelocities);
  if (vels.length === 0) return true;
  return vels.every(v => v < 0.5);
}

export function clearStore(): void {
  physicsState.bodyPositions = {};
  physicsState.bodyVelocities = {};
  physicsState.bodyPositions3D = {};
}
