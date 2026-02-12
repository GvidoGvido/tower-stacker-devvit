/**
 * Main-thread cannon-es physics for Devvit webviews.
 *
 * Devvit's CSP blocks blob: Workers, so @react-three/cannon is unusable.
 * This module provides a minimal <Physics>, usePhysicsBody, and usePlaneBody
 * that run cannon-es on the main thread via useFrame.
 */

import React, {
  createContext,
  useContext,
  useEffect,
  useRef,
  type ReactNode,
} from 'react';
import { useFrame } from '@react-three/fiber';
import * as CANNON from 'cannon-es';
import * as THREE from 'three';

// ── Context ──
const PhysicsCtx = createContext<CANNON.World | null>(null);

function useWorld(): CANNON.World {
  const w = useContext(PhysicsCtx);
  if (!w) throw new Error('useWorld must be inside <Physics>');
  return w;
}

// ── <Physics> provider ──
export function Physics({
  gravity = [0, -9.81, 0],
  children,
}: {
  gravity?: [number, number, number];
  children: ReactNode;
}) {
  const worldRef = useRef<CANNON.World | null>(null);

  if (!worldRef.current) {
    const world = new CANNON.World();
    world.gravity.set(gravity[0], gravity[1], gravity[2]);
    world.broadphase = new CANNON.NaiveBroadphase();
    (world.solver as any).iterations = 12;
    world.defaultContactMaterial.friction = 1.0;
    world.defaultContactMaterial.restitution = 0.02;
    world.defaultContactMaterial.contactEquationStiffness = 1e9;
    world.defaultContactMaterial.contactEquationRelaxation = 4;
    worldRef.current = world;
  }

  // Step physics every frame
  useFrame((_, delta) => {
    // Clamp delta to avoid huge steps on tab-switch
    worldRef.current!.step(1 / 60, Math.min(delta, 0.1), 3);
  });

  return (
    <PhysicsCtx.Provider value={worldRef.current}>
      {children}
    </PhysicsCtx.Provider>
  );
}

// ── Shape helpers ──
function cannonShapeFromSpec(spec: {
  type: string;
  args: number[];
}): CANNON.Shape {
  switch (spec.type) {
    case 'Box': {
      const [w, h, d] = spec.args;
      return new CANNON.Box(new CANNON.Vec3(w / 2, h / 2, d / 2));
    }
    case 'Sphere':
      return new CANNON.Sphere(spec.args[0]);
    case 'Cylinder': {
      const [rTop, rBot, height, segments] = spec.args;
      return new CANNON.Cylinder(rTop, rBot, height, segments || 8);
    }
    default:
      return new CANNON.Box(new CANNON.Vec3(0.5, 0.5, 0.5));
  }
}

// ── useCompoundBody hook ──
export interface CompoundShapeSpec {
  type: string;
  args: number[];
  position: [number, number, number];
  rotation: [number, number, number];
}

interface CompoundBodyOptions {
  mass: number;
  position: [number, number, number];
  shapes: CompoundShapeSpec[];
  linearDamping?: number;
  angularDamping?: number;
}

/**
 * Creates a compound physics body, attaches it to the world, and syncs a
 * Three.js group ref each frame.
 *
 * Returns [groupRef, api] where api has .position and .velocity subscriptions
 * compatible with the physicsStore pattern.
 */
export function useCompoundBody(
  optsFn: () => CompoundBodyOptions
): [React.RefObject<THREE.Group | null>, PhysicsApi, React.RefObject<CANNON.Body | null>] {
  const world = useWorld();
  const groupRef = useRef<THREE.Group | null>(null);
  const bodyRef = useRef<CANNON.Body | null>(null);
  const optsRef = useRef<CompoundBodyOptions | null>(null);

  // Create body once
  if (!optsRef.current) {
    const opts = optsFn();
    optsRef.current = opts;

    const body = new CANNON.Body({ mass: opts.mass });
    body.position.set(opts.position[0], opts.position[1], opts.position[2]);
    body.linearDamping = opts.linearDamping ?? 0.3;
    body.angularDamping = opts.angularDamping ?? 0.5;

    for (const s of opts.shapes) {
      const shape = cannonShapeFromSpec(s);
      const offset = new CANNON.Vec3(s.position[0], s.position[1], s.position[2]);
      const orient = new CANNON.Quaternion();
      orient.setFromEuler(s.rotation[0], s.rotation[1], s.rotation[2]);
      body.addShape(shape, offset, orient);
    }

    bodyRef.current = body;
  }

  // Add/remove from world
  useEffect(() => {
    const body = bodyRef.current!;
    world.addBody(body);
    return () => {
      world.removeBody(body);
    };
  }, [world]);

  // Sync Three.js mesh each frame
  useFrame(() => {
    const body = bodyRef.current;
    const group = groupRef.current;
    if (!body || !group) return;

    group.position.set(body.position.x, body.position.y, body.position.z);
    group.quaternion.set(
      body.quaternion.x,
      body.quaternion.y,
      body.quaternion.z,
      body.quaternion.w
    );
  });

  // Build a minimal api for position/velocity subscriptions
  const api = useRef<PhysicsApi>(
    createPhysicsApi(bodyRef as React.MutableRefObject<CANNON.Body>)
  ).current;

  return [groupRef, api, bodyRef];
}

// ── usePlane hook ──
interface PlaneOptions {
  rotation: [number, number, number];
  position: [number, number, number];
  type?: 'Static';
}

export function usePlaneBody(
  optsFn: () => PlaneOptions
): React.RefObject<THREE.Mesh | null> {
  const world = useWorld();
  const meshRef = useRef<THREE.Mesh | null>(null);
  const bodyRef = useRef<CANNON.Body | null>(null);

  if (!bodyRef.current) {
    const opts = optsFn();
    const body = new CANNON.Body({ mass: 0 }); // static
    body.addShape(new CANNON.Plane());
    body.position.set(opts.position[0], opts.position[1], opts.position[2]);
    const q = new CANNON.Quaternion();
    q.setFromEuler(opts.rotation[0], opts.rotation[1], opts.rotation[2]);
    body.quaternion.copy(q);
    bodyRef.current = body;
  }

  useEffect(() => {
    const body = bodyRef.current!;
    world.addBody(body);
    return () => {
      world.removeBody(body);
    };
  }, [world]);

  return meshRef;
}

// ── Physics API (for subscribing to position/velocity like @react-three/cannon) ──
interface PhysicsApi {
  position: {
    subscribe: (cb: (value: [number, number, number]) => void) => () => void;
  };
  velocity: {
    subscribe: (cb: (value: [number, number, number]) => void) => () => void;
  };
}

function createPhysicsApi(
  bodyRef: React.MutableRefObject<CANNON.Body>
): PhysicsApi {
  const posListeners = new Set<(v: [number, number, number]) => void>();
  const velListeners = new Set<(v: [number, number, number]) => void>();

  // Tick subscriptions — we'll call these from the useFrame in the component
  // that uses this api, but since our useCompoundBody already runs useFrame,
  // we piggyback by checking in a RAF loop.
  let running = true;
  const tick = () => {
    if (!running) return;
    const b = bodyRef.current;
    if (b) {
      const pos: [number, number, number] = [b.position.x, b.position.y, b.position.z];
      const vel: [number, number, number] = [b.velocity.x, b.velocity.y, b.velocity.z];
      posListeners.forEach((cb) => cb(pos));
      velListeners.forEach((cb) => cb(vel));
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  return {
    position: {
      subscribe(cb) {
        posListeners.add(cb);
        return () => {
          posListeners.delete(cb);
          if (posListeners.size === 0 && velListeners.size === 0) running = false;
        };
      },
    },
    velocity: {
      subscribe(cb) {
        velListeners.add(cb);
        return () => {
          velListeners.delete(cb);
          if (posListeners.size === 0 && velListeners.size === 0) running = false;
        };
      },
    },
  };
}
