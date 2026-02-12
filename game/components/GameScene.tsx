import React, { useRef, useCallback, useMemo, useState, Component, type ReactNode, type ErrorInfo } from 'react';
import { Canvas, useFrame, useThree, ThreeEvent } from '@react-three/fiber';
import { Physics, usePlaneBody } from '../services/mainThreadPhysics';
import { OrbitControls, Stars, Float, Html } from '@react-three/drei';
import * as THREE from 'three';
import PhysicsObject from './PhysicsObject';
import { FloorObject, StackerObject, ShapeType, getLabelY, ActiveEffect } from '../types';
import { CrumbleEffects } from './CrumbleEffects';
import { getMaxHeight, hasAnyFallen, isSettled, applyExplosion as applyPhysicsExplosion } from '../services/physicsStore';

// Towersphere height defined inside the Towersphere component

// ═══════ ERROR BOUNDARY ═══════
// Catches render errors so the Canvas doesn't silently die
class SceneErrorBoundary extends Component<
  { children: ReactNode; fallback?: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[SceneErrorBoundary]', error, info);
  }
  render() {
    if (this.state.error) {
      return (
        this.props.fallback ?? (
          <div style={{
            position: 'absolute', inset: 0, display: 'flex', alignItems: 'center',
            justifyContent: 'center', background: '#050010', color: '#ff69b4',
            fontFamily: 'monospace', padding: 32, textAlign: 'center',
          }}>
            <div>
              <h2 style={{ color: '#ff00ff', marginBottom: 12 }}>Render Error</h2>
              <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12, color: '#ccc' }}>
                {this.state.error.message}
              </pre>
            </div>
          </div>
        )
      );
    }
    return this.props.children;
  }
}

// Wraps the Physics subtree — if cannon Workers are blocked, the rest
// of the scene still renders.
class PhysicsErrorBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error) { console.error('[Physics failed]', error); }
  render() { return this.state.failed ? null : this.props.children; }
}

interface DropEffect {
  position: [number, number, number];
  key: number;
}

interface GameSceneProps {
  floorObjects: FloorObject[];
  stackedObjects: StackerObject[];
  heldObject: FloorObject | null;
  onPickUp: (objectId: string) => void;
  onPickUpStacked: (objectId: string) => void;
  onDrop: (position: [number, number, number]) => void;
  crumbleEffect: boolean;
  onPhysicsUpdate: (height: number, fallen: boolean, settled: boolean) => void;
  currentHeight: number;
  dropEffect: DropEffect | null;
  flyingItems?: FlyingItem[];
  onFlyingComplete?: () => void;
  activeEffect?: ActiveEffect | null;
  chestOpenEffect?: { position: [number, number, number]; type: 'gold' | 'red' | 'super' | 'cat'; key: number } | null;
  wateringCanActive?: boolean;
  onWateringCanComplete?: () => void;
  catAttackActive?: boolean;
  onCatAttackComplete?: () => void;
  onPlaneCrash?: () => void;
}

// ═══════ SHAPE GEOMETRY HELPER ═══════
const ShapeGeometry = ({ type, args }: { type: ShapeType; args: number[] }) => {
  switch (type) {
    case 'box': return <boxGeometry args={args as any} />;
    case 'sphere': return <sphereGeometry args={args as any} />;
    case 'cylinder': return <cylinderGeometry args={args as any} />;
    case 'cone': return <coneGeometry args={args as any} />;
    case 'torus': return <torusGeometry args={args as any} />;
    default: return <boxGeometry args={[1, 1, 1]} />;
  }
};

// ═══════ GROUND ═══════
const Ground = () => {
  const ref = usePlaneBody(() => ({
    rotation: [-Math.PI / 2, 0, 0],
    position: [0, -0.5, 0],
    type: 'Static' as const,
  }));
  return (
    <group>
      <mesh ref={ref as any} receiveShadow position={[0, -0.5, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[200, 200]} />
        <meshStandardMaterial color="#1a0033" roughness={0.8} metalness={0.2} />
      </mesh>
      <NeonGrid />
    </group>
  );
};

const NeonGrid = () => {
  const geometry = useMemo(() => {
    const points: number[] = [];
    const size = 100;
    const step = 2.5;
    for (let i = -size; i <= size; i += step) {
      points.push(-size, 0, i, size, 0, i);
      points.push(i, 0, -size, i, 0, size);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    return geo;
  }, []);

  return (
    <lineSegments geometry={geometry} position={[0, -0.48, 0]}>
      <lineBasicMaterial color="#660088" transparent opacity={0.4} />
    </lineSegments>
  );
};

// ═══════ SPAWN SPARKLES (particles that burst on object appear) ═══════
const SpawnSparkles = ({ position }: { position: [number, number, number] }) => {
  const meshRef = useRef<THREE.InstancedMesh>(null!);
  const startTime = useRef(Date.now());
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const count = 12;

  const particles = useMemo(() =>
    Array.from({ length: count }, () => {
      const angle = Math.random() * Math.PI * 2;
      const speed = 1.0 + Math.random() * 2.0;
      return {
        dx: Math.cos(angle) * speed,
        dy: 1.5 + Math.random() * 2.5,
        dz: Math.sin(angle) * speed,
        scale: 0.06 + Math.random() * 0.12,
        color: Math.random() > 0.5 ? 0xffff00 : Math.random() > 0.5 ? 0xff69b4 : 0x00ffff,
      };
    })
  , []);

  useFrame(() => {
    if (!meshRef.current) return;
    const elapsed = (Date.now() - startTime.current) / 1000;
    if (elapsed > 1.2) {
      particles.forEach((_, i) => {
        dummy.scale.set(0, 0, 0);
        dummy.updateMatrix();
        meshRef.current.setMatrixAt(i, dummy.matrix);
      });
      meshRef.current.instanceMatrix.needsUpdate = true;
      return;
    }

    const fade = Math.max(0, 1 - elapsed / 1.2);
    particles.forEach((p, i) => {
      const gravity = -3 * elapsed * elapsed;
      dummy.position.set(
        position[0] + p.dx * elapsed * 0.5,
        position[1] + p.dy * elapsed + gravity * 0.3,
        position[2] + p.dz * elapsed * 0.5
      );
      const s = p.scale * fade * (1 + elapsed);
      dummy.scale.set(s, s, s);
      dummy.updateMatrix();
      meshRef.current.setMatrixAt(i, dummy.matrix);
    });
    meshRef.current.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh ref={meshRef} args={[undefined as any, undefined as any, count]}>
      <dodecahedronGeometry args={[1, 0]} />
      <meshBasicMaterial color="#ffdd44" transparent opacity={0.8} />
    </instancedMesh>
  );
};

// ═══════ FLOOR OBJECT (clickable, non-physics) ═══════
const FloorObjectMesh = ({ object, onClick, interactive }: {
  object: FloorObject;
  onClick: () => void;
  interactive: boolean;
}) => {
  const [hovered, setHovered] = useState(false);
  const groupRef = useRef<THREE.Group>(null!);
  const spawnTime = useRef(Date.now());
  const [showSparkles] = useState(true);
  const materialsRef = useRef<THREE.MeshPhongMaterial[]>([]);

  // Spawn-in animation: scale up + fade in over 0.6s
  useFrame(({ clock }) => {
    if (!groupRef.current) return;
    const age = (Date.now() - spawnTime.current) / 1000;
    const spawnProgress = Math.min(1, age / 0.6);
    // Ease-out cubic
    const eased = 1 - Math.pow(1 - spawnProgress, 3);

    // Scale animation
    const baseScale = eased;
    groupRef.current.scale.setScalar(baseScale);

    // Opacity fade-in
    materialsRef.current.forEach(mat => {
      if (spawnProgress < 1) {
        mat.transparent = true;
        mat.opacity = eased;
      } else {
        mat.transparent = false;
        mat.opacity = 1;
      }
    });

    // Hover bob (only after spawn completes)
    if (spawnProgress >= 1) {
      if (hovered && interactive) {
        groupRef.current.position.y = object.floorPosition[1] + Math.sin(clock.elapsedTime * 4) * 0.15 + 0.2;
      } else {
        groupRef.current.position.y = object.floorPosition[1];
      }
    } else {
      // During spawn: slight float-up
      groupRef.current.position.y = object.floorPosition[1] + (1 - eased) * 0.5;
    }
  });

  return (
    <>
      {/* Spawn sparkle burst */}
      {showSparkles && <SpawnSparkles key={`sparkle-${object.id}`} position={object.floorPosition} />}
      <group
        ref={groupRef}
        position={object.floorPosition}
        rotation={[0, object.floorRotation, 0]}
        onClick={interactive ? (e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); onClick(); } : undefined}
        onPointerOver={interactive ? (e: ThreeEvent<PointerEvent>) => { e.stopPropagation(); setHovered(true); document.body.style.cursor = 'grab'; } : undefined}
        onPointerOut={interactive ? () => { setHovered(false); document.body.style.cursor = 'auto'; } : undefined}
      >
        {object.parts.map((part, i) => (
          <mesh key={i} position={part.position} rotation={part.rotation} castShadow>
            <ShapeGeometry type={part.type} args={part.args} />
            <meshPhongMaterial
              ref={(mat: THREE.MeshPhongMaterial | null) => { if (mat) materialsRef.current[i] = mat; }}
              color={hovered ? '#ffffff' : part.color}
              emissive={hovered ? '#ff00ff' : part.color}
              emissiveIntensity={hovered ? 0.5 : 0.1}
              shininess={80}
              flatShading
            />
          </mesh>
        ))}
        {/* Name label — positioned dynamically above tallest part */}
        {hovered && interactive && (
          <>
            <Html position={[0, getLabelY(object.parts), 0]} center zIndexRange={[1, 0]} style={{ pointerEvents: 'none' }}>
              <div style={{
                color: '#ffffff',
                fontSize: '14px',
                fontFamily: "'Courier New', Courier, monospace",
                textTransform: 'uppercase',
                textShadow: '0 0 6px #ff00ff, 0 0 12px #ff00ff, 1px 1px 0 #000',
                whiteSpace: 'nowrap',
                userSelect: 'none',
              }}>
                {object.name}
              </div>
            </Html>
            <pointLight color="#ff00ff" intensity={3} distance={5} />
          </>
        )}
        {/* Chest glow — pulsing light + floating icon with hint */}
        {object.isChest && <ChestGlow chestType={object.chestType!} goldEffect={object.goldEffect} />}
        {/* Holder glow — green pulse */}
        {object.isHolder && <HolderGlow />}
      </group>
    </>
  );
};

// ═══════ HOLDER GLOW (green pulsing light for support holders) ═══════
const HolderGlow = () => {
  const lightRef = useRef<THREE.PointLight>(null!);
  useFrame(({ clock }) => {
    if (!lightRef.current) return;
    lightRef.current.intensity = 2 + Math.sin(clock.elapsedTime * 2) * 1;
  });
  return (
    <>
      <pointLight ref={lightRef} color="#4ade80" intensity={3} distance={8} position={[0, 2, 0]} />
      <Html position={[0, 3.0, 0]} center zIndexRange={[1, 0]} style={{ pointerEvents: 'none' }}>
        <div style={{
          fontSize: '18px',
          color: '#4ade80',
          textShadow: '0 0 8px #4ade80, 0 0 16px #4ade80',
          userSelect: 'none',
          fontWeight: 'bold',
          fontFamily: "'Courier New', monospace",
        }}>
          SUPPORT
        </div>
      </Html>
    </>
  );
};

// ═══════ CHEST GLOW (pulsing light + floating icon above chests) ═══════
// Gold chests show a vague hint symbol for strategic opening:
//   bonus_points → coin symbol, time_bonus → clock, freeze → snowflake, auto_stack → blocks
const GOLD_HINT_ICONS: Record<string, string> = {
  bonus_points: '\u25C9', // ◉ (coin-like)
  time_bonus: '\u29D7',   // ⧗ (hourglass-like)
  freeze: '\u2744',       // ❄ (snowflake)
  auto_stack: '\u25A6',   // ▦ (grid/blocks)
};

const ChestGlow = ({ chestType, goldEffect }: { chestType: 'gold' | 'red' | 'super' | 'cat'; goldEffect?: string }) => {
  const lightRef = useRef<THREE.PointLight>(null!);
  const light2Ref = useRef<THREE.PointLight>(null!);
  const color = chestType === 'super' ? '#fde68a' : chestType === 'cat' ? '#c084fc' : chestType === 'gold' ? '#fbbf24' : '#ef4444';

  useFrame(({ clock }) => {
    if (lightRef.current) {
      lightRef.current.intensity = (chestType === 'super' ? 4 : 2) + Math.sin(clock.elapsedTime * 3) * 1.5;
    }
    if (light2Ref.current) {
      light2Ref.current.intensity = 2 + Math.sin(clock.elapsedTime * 5) * 2;
    }
  });

  const hintIcon = chestType === 'gold' && goldEffect ? GOLD_HINT_ICONS[goldEffect] || '?' : '!';

  return (
    <>
      <pointLight ref={lightRef} color={color} intensity={3} distance={chestType === 'super' ? 14 : 8} position={[0, 1.5, 0]} />
      {chestType === 'super' && (
        <pointLight ref={light2Ref} color="#ffffff" intensity={3} distance={10} position={[0, 2.5, 0]} />
      )}
      <Html position={[0, chestType === 'super' ? 2.6 : 2.0, 0]} center zIndexRange={[1, 0]} style={{ pointerEvents: 'none' }}>
        <div style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '2px',
          userSelect: 'none',
        }}>
          {chestType === 'super' ? (
            <div style={{
              fontSize: '26px',
              textShadow: '0 0 12px #fde68a, 0 0 24px #fbbf24, 0 0 40px #f59e0b',
              animation: 'pulse 1s ease-in-out infinite',
              color: '#fde68a',
            }}>
              {'\u2B50\uFE0F'}
            </div>
          ) : chestType === 'cat' ? (
            <div style={{
              fontSize: '24px',
              textShadow: '0 0 10px #c084fc, 0 0 20px #c084fc',
              animation: 'pulse 1.2s ease-in-out infinite',
            }}>
              {'\u{1F43E}'}
            </div>
          ) : (
            <>
              <div style={{
                fontSize: '22px',
                textShadow: `0 0 10px ${color}, 0 0 20px ${color}`,
                animation: 'pulse 1.5s ease-in-out infinite',
              }}>
                {chestType === 'red' ? '!' : '?'}
              </div>
              {chestType === 'gold' && hintIcon !== '?' && (
                <div style={{
                  fontSize: '14px',
                  color: '#fbbf24',
                  textShadow: '0 0 6px #fbbf24',
                  opacity: 0.7,
                }}>
                  {hintIcon}
                </div>
              )}
            </>
          )}
        </div>
      </Html>
    </>
  );
};

// ═══════ FLYING OBJECTS (auto-stack animation) ═══════
interface FlyingItem {
  id: string;
  parts: import('../types').ShapeData[];
  startPos: [number, number, number];
  endPos: [number, number, number];
}

const FlyingObjects = ({ items, onComplete }: {
  items: FlyingItem[];
  onComplete: () => void;
}) => {
  const startTime = useRef(Date.now());
  const completed = useRef(false);
  const duration = 1.2; // seconds

  useFrame(() => {
    const elapsed = (Date.now() - startTime.current) / 1000;
    if (elapsed >= duration && !completed.current) {
      completed.current = true;
      onComplete();
    }
  });

  return (
    <>
      {items.map((item) => (
        <FlyingSingleObject key={item.id} item={item} duration={duration} startTime={startTime.current} />
      ))}
    </>
  );
};

const FlyingSingleObject = ({ item, duration, startTime }: {
  item: FlyingItem;
  duration: number;
  startTime: number;
}) => {
  const groupRef = useRef<THREE.Group>(null!);

  useFrame(() => {
    if (!groupRef.current) return;
    const elapsed = (Date.now() - startTime) / 1000;
    const t = Math.min(1, elapsed / duration);
    // Ease-in-out cubic
    const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

    // Arc trajectory: lerp XZ, arc Y upward then down
    const x = item.startPos[0] + (item.endPos[0] - item.startPos[0]) * eased;
    const z = item.startPos[2] + (item.endPos[2] - item.startPos[2]) * eased;
    const baseY = item.startPos[1] + (item.endPos[1] - item.startPos[1]) * eased;
    const arcHeight = 8 * Math.sin(t * Math.PI); // arc peaks at midpoint
    groupRef.current.position.set(x, baseY + arcHeight, z);
    groupRef.current.rotation.y = t * Math.PI * 2; // spin as they fly
    const scale = 0.5 + eased * 0.5;
    groupRef.current.scale.setScalar(scale);
  });

  return (
    <group ref={groupRef}>
      {item.parts.map((part, i) => (
        <mesh key={i} position={part.position} rotation={part.rotation}>
          <ShapeGeometry type={part.type} args={part.args} />
          <meshPhongMaterial color={part.color} emissive={part.color} emissiveIntensity={0.3} transparent opacity={0.8} />
        </mesh>
      ))}
      <pointLight color="#00ffff" intensity={2} distance={4} />
    </group>
  );
};

// ═══════ GHOST PREVIEW (follows mouse when holding) ═══════
const GhostPreview = ({ heldObject, dropHeight }: { heldObject: FloorObject; dropHeight: number }) => {
  const groupRef = useRef<THREE.Group>(null!);
  const { camera } = useThree();
  const plane = useMemo(() => new THREE.Plane(new THREE.Vector3(0, 1, 0), -dropHeight), [dropHeight]);
  const raycaster = useMemo(() => new THREE.Raycaster(), []);
  const intersection = useMemo(() => new THREE.Vector3(), []);
  const mouseNDC = useRef(new THREE.Vector2(0, 0));

  // Track mouse/touch position
  React.useEffect(() => {
    const updateNDC = (clientX: number, clientY: number) => {
      mouseNDC.current.x = (clientX / window.innerWidth) * 2 - 1;
      mouseNDC.current.y = -(clientY / window.innerHeight) * 2 + 1;
    };
    const onMouseMove = (e: MouseEvent) => updateNDC(e.clientX, e.clientY);
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length > 0) {
        updateNDC(e.touches[0].clientX, e.touches[0].clientY);
      }
    };
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('touchmove', onTouchMove);
    };
  }, []);

  useFrame(() => {
    if (!groupRef.current) return;
    raycaster.setFromCamera(mouseNDC.current, camera);
    const hit = raycaster.ray.intersectPlane(plane, intersection);
    if (hit) {
      const x = Math.max(-15, Math.min(15, intersection.x));
      const z = Math.max(-15, Math.min(15, intersection.z));
      groupRef.current.position.set(x, dropHeight, z);
    }
  });

  return (
    <group ref={groupRef}>
      {heldObject.parts.map((part, i) => (
        <mesh key={i} position={part.position} rotation={part.rotation}>
          <ShapeGeometry type={part.type} args={part.args} />
          <meshPhongMaterial
            color={part.color}
            emissive={part.color}
            emissiveIntensity={0.3}
            transparent
            opacity={0.55}
            flatShading
          />
        </mesh>
      ))}
      {/* Drop shadow on the ground */}
      <DropShadow dropHeight={dropHeight} />
      {/* Glow */}
      <pointLight color="#ff00ff" intensity={2} distance={8} />
    </group>
  );
};

// ═══════ DROP SHADOW ═══════
const DropShadow = ({ dropHeight }: { dropHeight: number }) => {
  return (
    <mesh position={[0, -dropHeight + 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
      <circleGeometry args={[2, 32]} />
      <meshBasicMaterial color="#ff00ff" transparent opacity={0.25} />
    </mesh>
  );
};

// ═══════ DROP PLANE (invisible, captures clicks to place objects) ═══════
const DropPlane = ({ dropHeight, onDrop }: { dropHeight: number; onDrop: (pos: [number, number, number]) => void }) => {
  const { camera } = useThree();
  const plane = useMemo(() => new THREE.Plane(new THREE.Vector3(0, 1, 0), -dropHeight), [dropHeight]);
  const raycaster = useMemo(() => new THREE.Raycaster(), []);
  const intersection = useMemo(() => new THREE.Vector3(), []);

  React.useEffect(() => {
    const doDrop = (clientX: number, clientY: number) => {
      const ndc = new THREE.Vector2(
        (clientX / window.innerWidth) * 2 - 1,
        -(clientY / window.innerHeight) * 2 + 1
      );
      raycaster.setFromCamera(ndc, camera);
      const hit = raycaster.ray.intersectPlane(plane, intersection);
      if (hit) {
        const x = Math.max(-15, Math.min(15, intersection.x));
        const z = Math.max(-15, Math.min(15, intersection.z));
        onDrop([x, dropHeight, z]);
      }
    };

    // Only place when clicking/tapping the 3D canvas itself — not HUD buttons
    const isCanvasClick = (target: EventTarget | null): boolean => {
      if (!target) return false;
      const el = target as HTMLElement;
      return el.tagName === 'CANVAS' || el.closest('canvas') !== null;
    };

    const onClick = (e: MouseEvent) => {
      if (e.button !== 0) return;
      if (!isCanvasClick(e.target)) return;
      doDrop(e.clientX, e.clientY);
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (!isCanvasClick(e.target)) return;
      if (e.changedTouches.length > 0) {
        const touch = e.changedTouches[0];
        doDrop(touch.clientX, touch.clientY);
      }
    };

    // Use a slight delay so the same click/tap that picked up doesn't immediately drop
    const timer = setTimeout(() => {
      window.addEventListener('click', onClick);
      window.addEventListener('touchend', onTouchEnd);
    }, 250);

    return () => {
      clearTimeout(timer);
      window.removeEventListener('click', onClick);
      window.removeEventListener('touchend', onTouchEnd);
    };
  }, [camera, plane, raycaster, intersection, onDrop, dropHeight]);

  return null;
};

// ═══════ FLOATING PLANETS ═══════
const Planet = ({ position, radius, color, ringColor, speed }: {
  position: [number, number, number];
  radius: number;
  color: string;
  ringColor?: string;
  speed: number;
}) => {
  const ref = useRef<THREE.Group>(null!);

  useFrame(({ clock }) => {
    if (!ref.current) return;
    ref.current.rotation.y = clock.elapsedTime * speed;
    ref.current.position.y = position[1] + Math.sin(clock.elapsedTime * speed * 0.5) * 2;
  });

  return (
    <group ref={ref} position={position}>
      <mesh>
        <sphereGeometry args={[radius, 12, 12]} />
        <meshPhongMaterial color={color} emissive={color} emissiveIntensity={0.3} flatShading />
      </mesh>
      {ringColor && (
        <mesh rotation={[Math.PI * 0.35, 0, 0.3]}>
          <torusGeometry args={[radius * 1.6, radius * 0.15, 8, 32]} />
          <meshBasicMaterial color={ringColor} transparent opacity={0.7} />
        </mesh>
      )}
      <mesh>
        <sphereGeometry args={[radius * 1.15, 12, 12]} />
        <meshBasicMaterial color={color} transparent opacity={0.08} />
      </mesh>
      <pointLight color={color} intensity={1} distance={radius * 8} />
    </group>
  );
};

// ═══════ SHOOTING STARS ═══════
const ShootingStars = () => {
  const count = 6;
  const meshRef = useRef<THREE.InstancedMesh>(null!);
  const dummy = useMemo(() => new THREE.Object3D(), []);

  const stars = useMemo(() => {
    return Array.from({ length: count }, () => ({
      x: (Math.random() - 0.5) * 300,
      y: 40 + Math.random() * 80,
      z: (Math.random() - 0.5) * 300,
      vx: -(2 + Math.random() * 4),
      vy: -(0.5 + Math.random() * 1.5),
      vz: -(1 + Math.random() * 2),
      life: Math.random() * 200,
      speed: 0.5 + Math.random() * 1.5,
      brightness: 0.5 + Math.random() * 0.5,
    }));
  }, []);

  useFrame(({ clock }) => {
    if (!meshRef.current) return;
    const t = clock.elapsedTime;

    stars.forEach((star, i) => {
      const progress = ((t * star.speed + star.life) % 120);
      const x = star.x + star.vx * progress;
      const y = star.y + star.vy * progress;
      const z = star.z + star.vz * progress;
      const fade = progress < 10 ? progress / 10 : progress > 100 ? (120 - progress) / 20 : 1;

      dummy.position.set(x, y, z);
      const s = 0.3 * fade * star.brightness;
      dummy.scale.set(s * 3, s, s);
      dummy.lookAt(x + star.vx, y + star.vy, z + star.vz);
      dummy.updateMatrix();
      meshRef.current.setMatrixAt(i, dummy.matrix);
    });
    meshRef.current.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh ref={meshRef} args={[undefined as any, undefined as any, count]}>
      <boxGeometry args={[1, 0.15, 0.15]} />
      <meshBasicMaterial color="#ffffff" transparent opacity={0.9} />
    </instancedMesh>
  );
};

// ═══════ FLOATING SPACE DEBRIS ═══════
const SpaceDebris = () => {
  const count = 20;
  const meshRef = useRef<THREE.InstancedMesh>(null!);
  const dummy = useMemo(() => new THREE.Object3D(), []);

  const debris = useMemo(() => {
    return Array.from({ length: count }, () => ({
      x: (Math.random() - 0.5) * 200,
      y: 15 + Math.random() * 60,
      z: (Math.random() - 0.5) * 200,
      rotSpeed: (Math.random() - 0.5) * 2,
      orbitSpeed: 0.1 + Math.random() * 0.3,
      orbitRadius: 0.5 + Math.random() * 2,
      phase: Math.random() * Math.PI * 2,
      scale: 0.2 + Math.random() * 0.6,
    }));
  }, []);

  useFrame(({ clock }) => {
    if (!meshRef.current) return;
    const t = clock.elapsedTime;

    debris.forEach((d, i) => {
      dummy.position.set(
        d.x + Math.sin(t * d.orbitSpeed + d.phase) * d.orbitRadius,
        d.y + Math.cos(t * d.orbitSpeed * 0.7 + d.phase) * d.orbitRadius * 0.5,
        d.z + Math.cos(t * d.orbitSpeed + d.phase) * d.orbitRadius
      );
      dummy.rotation.set(t * d.rotSpeed, t * d.rotSpeed * 1.3, 0);
      dummy.scale.setScalar(d.scale);
      dummy.updateMatrix();
      meshRef.current.setMatrixAt(i, dummy.matrix);
    });
    meshRef.current.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh ref={meshRef} args={[undefined as any, undefined as any, count]}>
      <octahedronGeometry args={[1, 0]} />
      <meshPhongMaterial color="#9966cc" emissive="#6633aa" emissiveIntensity={0.3} flatShading />
    </instancedMesh>
  );
};

// ═══════ TOWERSPHERE ═══════
const TOWERSPHERE_HEIGHT = 30;

const Towersphere = ({ height }: { height: number }) => {
  const ref = useRef<THREE.Group>(null!);
  const ringRef = useRef<THREE.Mesh>(null!);

  useFrame(({ clock }) => {
    if (ringRef.current) {
      (ringRef.current.material as THREE.MeshBasicMaterial).opacity =
        0.08 + Math.sin(clock.elapsedTime * 0.8) * 0.03;
    }
    if (ref.current) {
      ref.current.rotation.y = clock.elapsedTime * 0.05;
    }
  });

  const pierced = height > TOWERSPHERE_HEIGHT;

  return (
    <group position={[0, TOWERSPHERE_HEIGHT, 0]} ref={ref}>
      <mesh rotation={[Math.PI / 2, 0, 0]} ref={ringRef}>
        <cylinderGeometry args={[120, 120, 0.5, 64, 1, true]} />
        <meshBasicMaterial
          color={pierced ? '#00ff88' : '#00aaff'}
          transparent
          opacity={0.08}
          side={2}
        />
      </mesh>

      <mesh rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[80, 0.3, 8, 64]} />
        <meshBasicMaterial
          color={pierced ? '#00ff88' : '#0088ff'}
          transparent
          opacity={0.25}
        />
      </mesh>
      <mesh rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[50, 0.2, 8, 64]} />
        <meshBasicMaterial color="#00ccff" transparent opacity={0.15} />
      </mesh>

      <Html position={[0, 2, 0]} center zIndexRange={[1, 0]} style={{ pointerEvents: 'none' }}>
        <div style={{
          color: pierced ? '#00ff88' : '#00aaff',
          fontSize: '22px',
          fontWeight: 'bold',
          fontFamily: "'Courier New', Courier, monospace",
          textTransform: 'uppercase',
          textShadow: `0 0 8px ${pierced ? '#00ff88' : '#00aaff'}, 0 0 16px ${pierced ? '#00ff88' : '#00aaff'}`,
          whiteSpace: 'nowrap',
          userSelect: 'none',
        }}>
          {pierced ? '\u2605 TOWERSPHERE PIERCED \u2605' : '~ TOWERSPHERE ~'}
        </div>
      </Html>

      <pointLight
        color={pierced ? '#00ff88' : '#0066ff'}
        intensity={pierced ? 3 : 1}
        distance={40}
      />
    </group>
  );
};

// ═══════ DROP SMOKE (puff at impact point when object lands) ═══════
const DropSmoke = ({ position }: { position: [number, number, number] }) => {
  const meshRef = useRef<THREE.InstancedMesh>(null!);
  const startTime = useRef(Date.now());
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const count = 8;

  // Particles radiate outward from the impact point at object's Y
  const particles = useMemo(() =>
    Array.from({ length: count }, () => {
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.8 + Math.random() * 1.5;
      return {
        dx: Math.cos(angle) * speed,
        dy: Math.random() * 0.8 + 0.2,   // slight upward drift
        dz: Math.sin(angle) * speed,
        scale: 0.15 + Math.random() * 0.3,
      };
    })
  , []);

  useFrame(() => {
    if (!meshRef.current) return;
    const elapsed = (Date.now() - startTime.current) / 1000;
    if (elapsed > 1.0) {
      particles.forEach((_, i) => {
        dummy.scale.set(0, 0, 0);
        dummy.updateMatrix();
        meshRef.current.setMatrixAt(i, dummy.matrix);
      });
      meshRef.current.instanceMatrix.needsUpdate = true;
      return;
    }

    const fade = Math.max(0, 1 - elapsed / 1.0);
    particles.forEach((p, i) => {
      dummy.position.set(
        position[0] + p.dx * elapsed,
        position[1] + p.dy * elapsed,
        position[2] + p.dz * elapsed
      );
      const s = p.scale * fade * (1 + elapsed * 0.5);
      dummy.scale.set(s, s, s);
      dummy.updateMatrix();
      meshRef.current.setMatrixAt(i, dummy.matrix);
    });
    meshRef.current.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh ref={meshRef} args={[undefined as any, undefined as any, count]}>
      <sphereGeometry args={[1, 6, 6]} />
      <meshBasicMaterial color="#aa88cc" transparent opacity={0.3} />
    </instancedMesh>
  );
};

// ═══════ EXPLOSION BURST (big colorful blast for red chest) ═══════
const ExplosionBurst = ({ position }: { position: [number, number, number] }) => {
  const meshRef = useRef<THREE.InstancedMesh>(null!);
  const startTime = useRef(Date.now());
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const count = 40;
  const COLORS = [0xff0000, 0xff6600, 0xffff00, 0xff00ff, 0x00ffff, 0xff3366, 0xffaa00];

  const particles = useMemo(() =>
    Array.from({ length: count }, () => {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.random() * Math.PI;
      const speed = 3 + Math.random() * 8;
      return {
        dx: Math.sin(phi) * Math.cos(theta) * speed,
        dy: Math.cos(phi) * speed * 0.8 + 2, // bias upward
        dz: Math.sin(phi) * Math.sin(theta) * speed,
        scale: 0.2 + Math.random() * 0.5,
        color: COLORS[Math.floor(Math.random() * COLORS.length)],
      };
    })
  , []);

  useFrame(() => {
    if (!meshRef.current) return;
    const elapsed = (Date.now() - startTime.current) / 1000;
    if (elapsed > 2.0) {
      particles.forEach((_, i) => {
        dummy.scale.set(0, 0, 0);
        dummy.updateMatrix();
        meshRef.current.setMatrixAt(i, dummy.matrix);
      });
      meshRef.current.instanceMatrix.needsUpdate = true;
      return;
    }

    const fade = Math.max(0, 1 - elapsed / 2.0);
    const gravity = -6 * elapsed * elapsed;
    particles.forEach((p, i) => {
      dummy.position.set(
        position[0] + p.dx * elapsed * 0.5,
        position[1] + p.dy * elapsed + gravity * 0.15,
        position[2] + p.dz * elapsed * 0.5
      );
      const s = p.scale * fade * (1 + elapsed * 0.8);
      dummy.scale.set(s, s, s);
      dummy.updateMatrix();
      meshRef.current.setMatrixAt(i, dummy.matrix);
    });
    meshRef.current.instanceMatrix.needsUpdate = true;
  });

  return (
    <>
      <instancedMesh ref={meshRef} args={[undefined as any, undefined as any, count]}>
        <dodecahedronGeometry args={[1, 0]} />
        <meshBasicMaterial color="#ff4400" transparent opacity={0.7} />
      </instancedMesh>
      {/* Central flash */}
      <pointLight position={position} color="#ff4400" intensity={20} distance={30} decay={2} />
    </>
  );
};

// ═══════ WATERING CAN ANIMATION (superchest effect) ═══════
interface WateringCanProps {
  towerHeight: number;
  onComplete: () => void;
}

const WateringCan: React.FC<WateringCanProps> = ({ towerHeight, onComplete }) => {
  const groupRef = useRef<THREE.Group>(null!);
  const waterRef = useRef<THREE.InstancedMesh>(null!);
  const startTime = useRef(Date.now());
  const completedRef = useRef(false);
  const dummy = useMemo(() => new THREE.Object3D(), []);

  const DURATION = 4.5; // total animation time in seconds
  const WATER_COUNT = 60;
  const canStartY = towerHeight + 12;

  // Water droplet data — each one falls from the spout
  const droplets = useMemo(() =>
    Array.from({ length: WATER_COUNT }, (_, i) => ({
      delay: 0.8 + (i / WATER_COUNT) * 2.5, // staggered start
      speed: 3 + Math.random() * 4,
      offsetX: (Math.random() - 0.5) * 2.5,
      offsetZ: (Math.random() - 0.5) * 2.5,
      scale: 0.08 + Math.random() * 0.12,
    }))
  , []);

  useFrame(() => {
    if (!groupRef.current) return;
    const elapsed = (Date.now() - startTime.current) / 1000;

    // Phase 1: Can descends & tilts (0-1s)
    if (elapsed < 1.0) {
      const t = elapsed / 1.0;
      groupRef.current.position.set(3, canStartY - t * 3, 3);
      groupRef.current.rotation.set(0, elapsed * 0.5, -t * 0.6);
    }
    // Phase 2: Pouring (1s - 3.5s)
    else if (elapsed < 3.5) {
      groupRef.current.position.set(3, canStartY - 3, 3);
      groupRef.current.rotation.set(0, elapsed * 0.5, -0.6 - Math.sin(elapsed * 2) * 0.05);
    }
    // Phase 3: Can rises & disappears (3.5-4.5s)
    else if (elapsed < DURATION) {
      const t = (elapsed - 3.5) / 1.0;
      groupRef.current.position.set(3, canStartY - 3 + t * 8, 3);
      groupRef.current.rotation.set(0, elapsed * 0.5, -0.6 + t * 0.6);
      const s = 1 - t;
      groupRef.current.scale.set(s, s, s);
    } else {
      groupRef.current.visible = false;
    }

    // Animate water droplets
    if (waterRef.current) {
      droplets.forEach((d, i) => {
        const dropElapsed = elapsed - d.delay;
        if (dropElapsed < 0 || dropElapsed > 2.5) {
          dummy.scale.set(0, 0, 0);
        } else {
          // Spout position (tip of tilted can)
          const spoutX = 3 + 1.5;
          const spoutY = canStartY - 3 - 0.5;
          const spoutZ = 3;

          const fallT = dropElapsed;
          const x = spoutX + d.offsetX * fallT * 0.3 - fallT * 1.2; // drift toward center
          const y = spoutY - d.speed * fallT - 4.9 * fallT * fallT * 0.3;
          const z = spoutZ + d.offsetZ * fallT * 0.3 - fallT * 1.2;

          dummy.position.set(x, Math.max(0.1, y), z);
          const fade = Math.max(0, 1 - dropElapsed / 2.5);
          const s = d.scale * fade * 2;
          dummy.scale.set(s, s, s);
        }
        dummy.updateMatrix();
        waterRef.current.setMatrixAt(i, dummy.matrix);
      });
      waterRef.current.instanceMatrix.needsUpdate = true;
    }

    // Trigger callback once at the right moment
    if (elapsed > 2.0 && !completedRef.current) {
      completedRef.current = true;
      onComplete();
    }
  });

  return (
    <>
      {/* Watering Can model (simple geometric approximation) */}
      <group ref={groupRef} position={[3, canStartY, 3]}>
        {/* Body — main cylinder */}
        <mesh position={[0, 0, 0]}>
          <cylinderGeometry args={[0.6, 0.8, 1.8, 8]} />
          <meshStandardMaterial color="#4ade80" metalness={0.6} roughness={0.3} />
        </mesh>
        {/* Handle — torus arc on the back */}
        <mesh position={[-0.5, 0.8, 0]} rotation={[0, 0, Math.PI / 4]}>
          <torusGeometry args={[0.5, 0.08, 8, 16, Math.PI]} />
          <meshStandardMaterial color="#22c55e" metalness={0.6} roughness={0.3} />
        </mesh>
        {/* Spout — tilted cylinder pointing forward-down */}
        <mesh position={[0.8, 0.2, 0]} rotation={[0, 0, -0.8]}>
          <cylinderGeometry args={[0.08, 0.15, 1.2, 6]} />
          <meshStandardMaterial color="#22c55e" metalness={0.6} roughness={0.3} />
        </mesh>
        {/* Rose (sprinkler head) */}
        <mesh position={[1.4, -0.3, 0]}>
          <sphereGeometry args={[0.2, 6, 6]} />
          <meshStandardMaterial color="#86efac" metalness={0.4} roughness={0.4} />
        </mesh>
        {/* Glow */}
        <pointLight color="#4ade80" intensity={8} distance={15} />
      </group>

      {/* Water droplets */}
      <instancedMesh ref={waterRef} args={[undefined as any, undefined as any, WATER_COUNT]}>
        <sphereGeometry args={[1, 6, 6]} />
        <meshBasicMaterial color="#60a5fa" transparent opacity={0.6} />
      </instancedMesh>

      {/* Ground splash ring — appears during pouring */}
      <mesh position={[0, 0.05, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[1, 3.5, 32]} />
        <meshBasicMaterial color="#60a5fa" transparent opacity={0.15} side={2} />
      </mesh>
    </>
  );
};

// ═══════ STACKING GUIDE (center marker) ═══════
const StackingGuide = () => {
  const ref = useRef<THREE.Group>(null!);

  useFrame(({ clock }) => {
    if (ref.current) {
      ref.current.rotation.y = clock.elapsedTime * 0.3;
    }
  });

  return (
    <group ref={ref} position={[0, 0.02, 0]}>
      {/* Center marker ring */}
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[3, 3.3, 32]} />
        <meshBasicMaterial color="#ff00ff" transparent opacity={0.3} side={2} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[5, 5.2, 32]} />
        <meshBasicMaterial color="#00ffff" transparent opacity={0.15} side={2} />
      </mesh>
      {/* Small glowing center dot */}
      <mesh position={[0, 0.1, 0]}>
        <sphereGeometry args={[0.15, 8, 8]} />
        <meshBasicMaterial color="#ff00ff" />
      </mesh>
      <pointLight color="#ff00ff" intensity={0.5} distance={5} position={[0, 0.5, 0]} />
    </group>
  );
};

// ═══════ MOON WITH WAVING GNOME ═══════
const MoonGnome = () => {
  const gnomeArmRef = useRef<THREE.Group>(null!);
  const groupRef = useRef<THREE.Group>(null!);

  useFrame(({ clock }) => {
    // Gnome arm waves back and forth
    if (gnomeArmRef.current) {
      gnomeArmRef.current.rotation.z = Math.sin(clock.elapsedTime * 3) * 0.6 - 0.3;
    }
    // Gentle float
    if (groupRef.current) {
      groupRef.current.position.y = 22 + Math.sin(clock.elapsedTime * 0.4) * 0.5;
    }
  });

  return (
    <group ref={groupRef} position={[12, 22, -8]}>
      {/* Moon surface */}
      <mesh>
        <sphereGeometry args={[3, 16, 16]} />
        <meshPhongMaterial color="#e8e0cc" emissive="#e8e0cc" emissiveIntensity={0.15} flatShading />
      </mesh>
      {/* Moon craters */}
      <mesh position={[-0.8, 1.2, 2]}>
        <sphereGeometry args={[0.5, 8, 8]} />
        <meshPhongMaterial color="#ccc4aa" flatShading />
      </mesh>
      <mesh position={[1.2, 0.5, 2.2]}>
        <sphereGeometry args={[0.35, 8, 8]} />
        <meshPhongMaterial color="#ccc4aa" flatShading />
      </mesh>
      {/* Moon glow */}
      <pointLight color="#fffbe6" intensity={2} distance={15} />

      {/* Gnome sitting on top */}
      <group position={[0, 3.2, 0.5]}>
        {/* Body */}
        <mesh position={[0, 0.4, 0]}>
          <cylinderGeometry args={[0.25, 0.35, 0.8, 6]} />
          <meshPhongMaterial color="#3b82f6" flatShading />
        </mesh>
        {/* Head */}
        <mesh position={[0, 1.05, 0]}>
          <sphereGeometry args={[0.28, 8, 8]} />
          <meshPhongMaterial color="#fcd5b0" flatShading />
        </mesh>
        {/* Pointy hat */}
        <mesh position={[0, 1.5, 0]}>
          <coneGeometry args={[0.25, 0.6, 6]} />
          <meshPhongMaterial color="#ef4444" flatShading />
        </mesh>
        {/* Hat tip ball */}
        <mesh position={[0, 1.85, 0]}>
          <sphereGeometry args={[0.08, 6, 6]} />
          <meshPhongMaterial color="#ffffff" flatShading />
        </mesh>
        {/* Eyes (tiny dark spheres) */}
        <mesh position={[-0.1, 1.1, 0.22]}>
          <sphereGeometry args={[0.04, 6, 6]} />
          <meshBasicMaterial color="#000000" />
        </mesh>
        <mesh position={[0.1, 1.1, 0.22]}>
          <sphereGeometry args={[0.04, 6, 6]} />
          <meshBasicMaterial color="#000000" />
        </mesh>
        {/* Legs dangling */}
        <mesh position={[-0.15, -0.15, 0.15]} rotation={[0.3, 0, 0]}>
          <cylinderGeometry args={[0.08, 0.08, 0.5, 4]} />
          <meshPhongMaterial color="#1e3a5f" flatShading />
        </mesh>
        <mesh position={[0.15, -0.15, 0.15]} rotation={[0.3, 0, 0]}>
          <cylinderGeometry args={[0.08, 0.08, 0.5, 4]} />
          <meshPhongMaterial color="#1e3a5f" flatShading />
        </mesh>
        {/* Waving arm (animated) */}
        <group ref={gnomeArmRef} position={[0.35, 0.7, 0]}>
          <mesh position={[0, 0.25, 0]}>
            <cylinderGeometry args={[0.06, 0.06, 0.5, 4]} />
            <meshPhongMaterial color="#3b82f6" flatShading />
          </mesh>
          {/* Hand */}
          <mesh position={[0, 0.55, 0]}>
            <sphereGeometry args={[0.08, 6, 6]} />
            <meshPhongMaterial color="#fcd5b0" flatShading />
          </mesh>
        </group>
      </group>
    </group>
  );
};

// ═══════ ORBITING SPACE SHUTTLE / SPUTNIK ═══════
const SHUTTLE_ORBIT_HEIGHT = 42;
const SHUTTLE_ORBIT_RADIUS = 35;

const SpaceShuttle = ({ height }: { height: number }) => {
  const groupRef = useRef<THREE.Group>(null!);
  const crossed = height > SHUTTLE_ORBIT_HEIGHT;

  useFrame(({ clock }) => {
    if (!groupRef.current) return;
    const t = clock.elapsedTime * 0.15; // slow orbit
    groupRef.current.position.set(
      Math.cos(t) * SHUTTLE_ORBIT_RADIUS,
      SHUTTLE_ORBIT_HEIGHT + Math.sin(t * 0.7) * 3,
      Math.sin(t) * SHUTTLE_ORBIT_RADIUS
    );
    // Face direction of travel
    groupRef.current.rotation.y = -t + Math.PI / 2;
  });

  return (
    <group ref={groupRef}>
      {/* Fuselage */}
      <mesh rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.3, 0.6, 3.5, 6]} />
        <meshPhongMaterial color={crossed ? '#00ff88' : '#cccccc'} emissive={crossed ? '#00ff88' : '#888888'} emissiveIntensity={0.2} flatShading />
      </mesh>
      {/* Nose cone */}
      <mesh position={[1.8, 0, 0]} rotation={[0, 0, -Math.PI / 2]}>
        <coneGeometry args={[0.3, 0.8, 6]} />
        <meshPhongMaterial color="#ff6644" flatShading />
      </mesh>
      {/* Wings */}
      <mesh position={[-0.5, 0, 0]} rotation={[0, 0, 0]} scale={[1, 0.1, 1]}>
        <boxGeometry args={[1.5, 1, 3]} />
        <meshPhongMaterial color={crossed ? '#00cc66' : '#999999'} flatShading />
      </mesh>
      {/* Tail fin */}
      <mesh position={[-1.5, 0.5, 0]} rotation={[0, 0, 0]} scale={[1, 1, 0.1]}>
        <boxGeometry args={[0.8, 1.2, 1]} />
        <meshPhongMaterial color="#ff6644" flatShading />
      </mesh>
      {/* Engine glow */}
      <mesh position={[-2, 0, 0]}>
        <sphereGeometry args={[0.25, 6, 6]} />
        <meshBasicMaterial color="#ff8800" transparent opacity={0.7} />
      </mesh>
      <pointLight position={[-2, 0, 0]} color="#ff8800" intensity={3} distance={8} />
      {/* Main glow */}
      <pointLight color={crossed ? '#00ff88' : '#ffffff'} intensity={1.5} distance={12} />
      {/* Label */}
      <Html position={[0, 1.5, 0]} center zIndexRange={[1, 0]} style={{ pointerEvents: 'none' }}>
        <div style={{
          color: crossed ? '#00ff88' : '#aaaaaa',
          fontSize: '12px',
          fontFamily: "'Courier New', monospace",
          textShadow: `0 0 6px ${crossed ? '#00ff88' : '#666'}`,
          whiteSpace: 'nowrap',
          userSelect: 'none',
        }}>
          {crossed ? '\u2605 SHUTTLE CROSSED \u2605' : '\u{1F680} SPACE SHUTTLE'}
        </div>
      </Html>
    </group>
  );
};

// ═══════ FLYING PLANE (star-trail, crashes tower on contact) ═══════
const PLANE_MIN_Y = 8;
const PLANE_MAX_Y = 26;
const PLANE_CRASH_COOLDOWN = 15; // seconds between crashes

const FlyingPlane: React.FC<{ towerHeight: number; onCrash: () => void }> = ({ towerHeight, onCrash }) => {
  const groupRef = useRef<THREE.Group>(null!);
  const trailRef = useRef<THREE.InstancedMesh>(null!);
  const lastCrashTime = useRef(-PLANE_CRASH_COOLDOWN); // allow crash immediately
  const dummy = useMemo(() => new THREE.Object3D(), []);

  // Trail particles — ring buffer
  const TRAIL_COUNT = 60;
  const trailData = useRef<{ x: number; y: number; z: number; born: number }[]>(
    Array.from({ length: TRAIL_COUNT }, () => ({ x: 0, y: -999, z: 0, born: 0 }))
  );
  const trailIdx = useRef(0);

  // Random flight params — uses refs so they persist across frames
  const phaseX = useRef(Math.random() * Math.PI * 2);
  const phaseZ = useRef(Math.random() * Math.PI * 2);
  const phaseY = useRef(Math.random() * Math.PI * 2);
  const speedX = useRef(0.15 + Math.random() * 0.1);
  const speedZ = useRef(0.12 + Math.random() * 0.1);
  const speedY = useRef(0.08 + Math.random() * 0.06);
  const radiusXZ = useRef(18 + Math.random() * 8);

  useFrame(({ clock }) => {
    if (!groupRef.current) return;
    const t = clock.elapsedTime;

    // Lissajous-like path — plane always keeps flying
    const x = Math.sin(t * speedX.current + phaseX.current) * radiusXZ.current;
    const z = Math.cos(t * speedZ.current + phaseZ.current) * radiusXZ.current;
    const y = PLANE_MIN_Y + (PLANE_MAX_Y - PLANE_MIN_Y) * (0.5 + 0.5 * Math.sin(t * speedY.current + phaseY.current));

    groupRef.current.position.set(x, y, z);

    // Face direction of travel (velocity = derivative of position)
    const vx = Math.cos(t * speedX.current + phaseX.current) * speedX.current * radiusXZ.current;
    const vz = -Math.sin(t * speedZ.current + phaseZ.current) * speedZ.current * radiusXZ.current;
    // The plane model nose points along local +Z, so atan2(vx, vz) is correct
    groupRef.current.rotation.y = Math.atan2(vx, vz);
    // Gentle banking into turns
    groupRef.current.rotation.z = -vx * 0.015;
    // Slight pitch from climbing/descending
    const vy = (PLANE_MAX_Y - PLANE_MIN_Y) * 0.5 * Math.cos(t * speedY.current + phaseY.current) * speedY.current;
    groupRef.current.rotation.x = vy * 0.04;

    // Star trail — drop a star every few frames
    if (Math.floor(t * 20) % 2 === 0) {
      const idx = trailIdx.current % TRAIL_COUNT;
      trailData.current[idx] = { x, y: y - 0.5, z, born: t };
      trailIdx.current++;
    }

    // Update trail instanced mesh
    if (trailRef.current) {
      trailData.current.forEach((p, i) => {
        const age = t - p.born;
        if (age > 2 || p.born === 0) {
          dummy.scale.set(0, 0, 0);
        } else {
          const fade = 1 - age / 2;
          const s = 0.12 * fade;
          dummy.position.set(p.x, p.y, p.z);
          dummy.scale.set(s, s, s);
          dummy.rotation.set(age * 3, age * 2, 0);
        }
        dummy.updateMatrix();
        trailRef.current.setMatrixAt(i, dummy.matrix);
      });
      trailRef.current.instanceMatrix.needsUpdate = true;
    }

    // ── Tower collision check (with cooldown so it doesn't fire repeatedly) ──
    if (towerHeight > 3 && (t - lastCrashTime.current) > PLANE_CRASH_COOLDOWN) {
      const distFromCenter = Math.sqrt(x * x + z * z);
      if (distFromCenter < 3.5 && y < towerHeight + 1 && y > 0) {
        lastCrashTime.current = t;
        onCrash();
      }
    }
  });

  return (
    <>
      <group ref={groupRef}>
        {/* Inner group rotated so the model's nose faces local +Z */}
        <group rotation={[0, -Math.PI / 2, 0]}>
          {/* Fuselage (cylinder along X via Z-rotation) */}
          <mesh rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.12, 0.2, 1.4, 5]} />
            <meshPhongMaterial color="#ff6699" flatShading />
          </mesh>
          {/* Nose cone */}
          <mesh position={[0.8, 0, 0]} rotation={[0, 0, -Math.PI / 2]}>
            <coneGeometry args={[0.12, 0.4, 5]} />
            <meshPhongMaterial color="#ff3366" flatShading />
          </mesh>
          {/* Wings (spread along Z) */}
          <mesh scale={[0.6, 0.05, 1]}>
            <boxGeometry args={[1, 1, 2]} />
            <meshPhongMaterial color="#ffaacc" flatShading />
          </mesh>
          {/* Tail fin (vertical) */}
          <mesh position={[-0.7, 0.25, 0]} scale={[0.3, 0.5, 0.06]}>
            <boxGeometry args={[0.6, 0.8, 1]} />
            <meshPhongMaterial color="#ff3366" flatShading />
          </mesh>
          {/* Propeller ring */}
          <mesh position={[1.0, 0, 0]}>
            <torusGeometry args={[0.15, 0.02, 4, 8]} />
            <meshBasicMaterial color="#ffffff" />
          </mesh>
          {/* Engine glow */}
          <pointLight position={[-0.8, 0, 0]} color="#ff6699" intensity={2} distance={6} />
          {/* Headlight */}
          <pointLight position={[1.0, 0, 0]} color="#ffffee" intensity={1.5} distance={8} />
        </group>
      </group>

      {/* Star trail */}
      <instancedMesh ref={trailRef} args={[undefined as any, undefined as any, TRAIL_COUNT]}>
        <octahedronGeometry args={[1, 0]} />
        <meshBasicMaterial color="#ffee88" transparent opacity={0.8} />
      </instancedMesh>
    </>
  );
};

// ═══════ CAT ATTACK (runs across the field, messes up shapes) ═══════
interface CatAttackProps {
  onComplete: () => void;
}

const CatAttack: React.FC<CatAttackProps> = ({ onComplete }) => {
  const groupRef = useRef<THREE.Group>(null!);
  const startTime = useRef(Date.now());
  const completedRef = useRef(false);
  const pushedRef = useRef(false);

  const DURATION = 3.5; // seconds
  // Random start/end edges
  const startX = useRef(-20 + Math.random() * 5);
  const endX = useRef(20 + Math.random() * 5);
  const startZ = useRef((Math.random() - 0.5) * 10);
  const endZ = useRef((Math.random() - 0.5) * 10);

  useFrame(() => {
    if (!groupRef.current) return;
    const elapsed = (Date.now() - startTime.current) / 1000;
    const t = Math.min(1, elapsed / DURATION);

    // Ease-in-out
    const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;

    const x = startX.current + (endX.current - startX.current) * eased;
    const z = startZ.current + (endZ.current - startZ.current) * eased;
    const bounce = Math.abs(Math.sin(elapsed * 8)) * 0.5; // bouncy run
    groupRef.current.position.set(x, bounce + 0.5, z);
    // Face direction of movement
    groupRef.current.rotation.y = Math.atan2(endZ.current - startZ.current, endX.current - startX.current);

    // Fade out in last 20%
    const fade = t > 0.8 ? (1 - t) / 0.2 : 1;
    groupRef.current.scale.setScalar(fade);

    // Push bodies when cat passes through the center area (~40% to 70% of path)
    if (t > 0.3 && t < 0.7 && !pushedRef.current) {
      pushedRef.current = true;
      // Apply lateral impulse to all bodies from cat's position
      applyPhysicsExplosion([x, 1, z], 6);
    }

    if (elapsed >= DURATION && !completedRef.current) {
      completedRef.current = true;
      onComplete();
    }
  });

  return (
    <group ref={groupRef} position={[startX.current, 0.5, startZ.current]}>
      {/* Cat body */}
      <mesh position={[0, 0.4, 0]}>
        <boxGeometry args={[1.6, 0.8, 0.9]} />
        <meshPhongMaterial color="#ff8c42" flatShading />
      </mesh>
      {/* Head */}
      <mesh position={[0.9, 0.8, 0]}>
        <sphereGeometry args={[0.45, 8, 8]} />
        <meshPhongMaterial color="#ff8c42" flatShading />
      </mesh>
      {/* Ears */}
      <mesh position={[1.0, 1.3, -0.2]}>
        <coneGeometry args={[0.12, 0.3, 4]} />
        <meshPhongMaterial color="#ff6b20" flatShading />
      </mesh>
      <mesh position={[1.0, 1.3, 0.2]}>
        <coneGeometry args={[0.12, 0.3, 4]} />
        <meshPhongMaterial color="#ff6b20" flatShading />
      </mesh>
      {/* Eyes */}
      <mesh position={[1.25, 0.9, -0.15]}>
        <sphereGeometry args={[0.08, 6, 6]} />
        <meshBasicMaterial color="#00ff00" />
      </mesh>
      <mesh position={[1.25, 0.9, 0.15]}>
        <sphereGeometry args={[0.08, 6, 6]} />
        <meshBasicMaterial color="#00ff00" />
      </mesh>
      {/* Tail (curved up) */}
      <mesh position={[-1.0, 0.8, 0]} rotation={[0, 0, 0.8]}>
        <cylinderGeometry args={[0.06, 0.06, 1.0, 4]} />
        <meshPhongMaterial color="#ff8c42" flatShading />
      </mesh>
      <mesh position={[-1.3, 1.3, 0]} rotation={[0, 0, 1.5]}>
        <cylinderGeometry args={[0.06, 0.04, 0.5, 4]} />
        <meshPhongMaterial color="#ff6b20" flatShading />
      </mesh>
      {/* Legs */}
      {[[-0.5, -0.15, -0.35], [-0.5, -0.15, 0.35], [0.4, -0.15, -0.35], [0.4, -0.15, 0.35]].map((pos, i) => (
        <mesh key={i} position={pos as [number, number, number]}>
          <cylinderGeometry args={[0.08, 0.08, 0.5, 4]} />
          <meshPhongMaterial color="#ff8c42" flatShading />
        </mesh>
      ))}
      {/* Mischief glow */}
      <pointLight color="#ff6600" intensity={4} distance={10} />
      {/* Label */}
      <Html position={[0, 2, 0]} center zIndexRange={[1, 0]} style={{ pointerEvents: 'none' }}>
        <div style={{
          fontSize: '24px',
          userSelect: 'none',
          textShadow: '0 0 10px #ff6600',
        }}>
          {'\u{1F63C}'}
        </div>
      </Html>
    </group>
  );
};

// ═══════ PHYSICS MONITOR ═══════
const PhysicsMonitor: React.FC<{ onUpdate: (h: number, f: boolean, s: boolean) => void }> = ({ onUpdate }) => {
  const lastUpdate = useRef(0);

  useFrame(({ clock }) => {
    if (clock.elapsedTime - lastUpdate.current < 0.1) return;
    lastUpdate.current = clock.elapsedTime;
    onUpdate(getMaxHeight(), hasAnyFallen(), isSettled());
  });

  return null;
};

// ═══════ MAIN SCENE ═══════
const GameScene: React.FC<GameSceneProps> = ({
  floorObjects,
  stackedObjects,
  heldObject,
  onPickUp,
  onPickUpStacked,
  onDrop,
  crumbleEffect,
  onPhysicsUpdate,
  currentHeight,
  dropEffect,
  flyingItems,
  onFlyingComplete,
  activeEffect,
  chestOpenEffect,
  wateringCanActive,
  onWateringCanComplete,
  catAttackActive,
  onCatAttackComplete,
  onPlaneCrash,
}) => {
  const handleUpdate = useCallback((h: number, f: boolean, s: boolean) => {
    onPhysicsUpdate(h, f, s);
  }, [onPhysicsUpdate]);

  // Object hovers just above the tower top for gentle placement by default
  const dropHeight = Math.max(2, currentHeight + 1.5);

  return (
    <SceneErrorBoundary>
    <Canvas
      shadows
      gl={{ preserveDrawingBuffer: true }}
      camera={{ position: [18, 15, 18], fov: 55 }}
      style={{ width: '100vw', height: '100vh', background: '#050010' }}
    >
      <color attach="background" args={['#050010']} />
      <fog attach="fog" args={['#050010', 60, 250]} />

      {/* Lighting */}
      <ambientLight intensity={0.8} color="#6633aa" />
      <directionalLight position={[15, 30, 15]} intensity={2} castShadow color="#ffffff" />
      <pointLight position={[-15, 20, -15]} intensity={1.5} color="#ff69b4" />
      <pointLight position={[15, 20, -15]} intensity={1} color="#00ffff" />
      <pointLight position={[0, 5, 15]} intensity={0.8} color="#9b59b6" />

      {/* Physics world (main-thread cannon-es, no Workers) */}
      <Physics gravity={[0, -9.81, 0]}>
        <Ground />
        {stackedObjects.map((obj) => (
          <PhysicsObject
            key={obj.id}
            id={obj.id}
            name={obj.name}
            parts={obj.parts}
            position={obj.position}
            mass={obj.mass}
            isHolder={obj.isHolder}
            onPickUp={!heldObject ? onPickUpStacked : undefined}
          />
        ))}
      </Physics>

      <PhysicsMonitor onUpdate={handleUpdate} />

      {/* Center stacking guide */}
      <StackingGuide />

      {/* Floor objects (clickable, non-physics) */}
      {floorObjects.map((obj) => (
        <FloorObjectMesh
          key={obj.id}
          object={obj}
          onClick={() => onPickUp(obj.id)}
          interactive={!heldObject}
        />
      ))}

      {/* Ghost preview + drop logic when holding an object */}
      {heldObject && (
        <>
          <GhostPreview heldObject={heldObject} dropHeight={dropHeight} />
          <DropPlane dropHeight={dropHeight} onDrop={onDrop} />
        </>
      )}

      {/* ═══ COSMIC BACKGROUND ═══ */}
      <Stars radius={200} depth={60} count={6000} factor={5} saturation={1} fade speed={1.5} />

      {/* Planets */}
      <Planet position={[-80, 50, -100]} radius={8} color="#ff69b4" ringColor="#ffaacc" speed={0.08} />
      <Planet position={[100, 70, -80]} radius={12} color="#9b59b6" ringColor="#cc88ff" speed={0.05} />
      <Planet position={[-60, 90, 80]} radius={6} color="#00ccff" speed={0.12} />
      <Planet position={[70, 35, 90]} radius={5} color="#ff4444" ringColor="#ff8866" speed={0.1} />

      {/* Shooting stars */}
      <ShootingStars />

      {/* Small floating asteroids / debris */}
      <SpaceDebris />

      {/* Moon with waving gnome */}
      <MoonGnome />

      {/* Little plane flying around — crashes tower on contact */}
      {onPlaneCrash && <FlyingPlane towerHeight={currentHeight} onCrash={onPlaneCrash} />}

      {/* Orbiting space shuttle */}
      <SpaceShuttle height={currentHeight} />

      {/* TOWERSPHERE */}
      <Towersphere height={currentHeight} />

      {/* Drop smoke puff */}
      {dropEffect && <DropSmoke key={dropEffect.key} position={dropEffect.position} />}

      {/* Chest explosion burst */}
      {chestOpenEffect?.type === 'red' && (
        <ExplosionBurst key={chestOpenEffect.key} position={chestOpenEffect.position} />
      )}
      {chestOpenEffect?.type === 'gold' && (
        <SpawnSparkles key={chestOpenEffect.key} position={chestOpenEffect.position} />
      )}
      {chestOpenEffect?.type === 'super' && (
        <SpawnSparkles key={chestOpenEffect.key} position={chestOpenEffect.position} />
      )}
      {chestOpenEffect?.type === 'cat' && (
        <SpawnSparkles key={chestOpenEffect.key} position={chestOpenEffect.position} />
      )}

      {/* Flying objects (auto-stack animation) */}
      {flyingItems && flyingItems.length > 0 && onFlyingComplete && (
        <FlyingObjects items={flyingItems} onComplete={onFlyingComplete} />
      )}

      {/* Watering can animation (superchest effect) */}
      {wateringCanActive && onWateringCanComplete && (
        <WateringCan towerHeight={currentHeight} onComplete={onWateringCanComplete} />
      )}

      {/* Cat attack animation */}
      {catAttackActive && onCatAttackComplete && (
        <CatAttack onComplete={onCatAttackComplete} />
      )}

      {/* Freeze visual — blue tint on all stacked objects */}
      {activeEffect?.type === 'freeze' && (
        <pointLight position={[0, currentHeight / 2, 0]} color="#00ccff" intensity={4} distance={50} />
      )}

      {/* Crumble effects */}
      <CrumbleEffects active={crumbleEffect} height={currentHeight} />

      <OrbitControls
        makeDefault
        enabled={!heldObject}
        minPolarAngle={0.2}
        maxPolarAngle={Math.PI / 1.8}
        minDistance={8}
        maxDistance={80}
      />
    </Canvas>
    </SceneErrorBoundary>
  );
};

export default GameScene;
export type { FlyingItem };
