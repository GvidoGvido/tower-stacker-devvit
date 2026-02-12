// Simple mutable store for physics body positions.
// Avoids complex callback chains between Canvas internals and React state.
import * as CANNON from 'cannon-es';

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

// ── Body registry for chest effects (explosion, freeze) ──
export const bodyRegistry: Record<string, CANNON.Body> = {};

export function registerBody(id: string, body: CANNON.Body): void {
  bodyRegistry[id] = body;
}

export function unregisterBody(id: string): void {
  delete bodyRegistry[id];
}

/** Apply outward explosion impulse to all registered bodies */
export function applyExplosion(center: [number, number, number], force: number): void {
  Object.values(bodyRegistry).forEach(body => {
    const dx = body.position.x - center[0];
    const dy = body.position.y - center[1] + 1; // bias upward
    const dz = body.position.z - center[2];
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    const scale = force / Math.max(dist, 1);
    body.applyImpulse(new CANNON.Vec3(dx * scale, Math.abs(dy) * scale + force * 0.3, dz * scale));
  });
}

/** Freeze all stacked bodies (mass → 0, zero velocity) */
export function freezeAllBodies(): void {
  Object.values(bodyRegistry).forEach(body => {
    (body as any)._savedMass = body.mass;
    body.mass = 0;
    body.updateMassProperties();
    body.velocity.setZero();
    body.angularVelocity.setZero();
  });
}

/** Unfreeze all stacked bodies (restore original mass) */
export function unfreezeAllBodies(): void {
  Object.values(bodyRegistry).forEach(body => {
    body.mass = (body as any)._savedMass ?? 1;
    delete (body as any)._savedMass;
    body.updateMassProperties();
  });
}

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

/** Rotate a body around the world Y axis by the given angle (radians) */
export function rotateBodyY(id: string, angle: number): void {
  const body = bodyRegistry[id];
  if (!body) return;
  const dq = new CANNON.Quaternion();
  dq.setFromEuler(0, angle, 0);
  const result = body.quaternion.mult(dq);
  body.quaternion.copy(result);
  // Zero velocities so it doesn't fly away after rotation
  body.velocity.setZero();
  body.angularVelocity.setZero();
  // Wake the body so the physics engine processes the new orientation
  body.wakeUp();
}

export function clearStore(): void {
  physicsState.bodyPositions = {};
  physicsState.bodyVelocities = {};
  physicsState.bodyPositions3D = {};
  // Don't clear bodyRegistry here — physics objects handle their own cleanup
}
