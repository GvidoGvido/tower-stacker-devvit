import React, { useRef, useCallback, useMemo, useState, Component, type ReactNode, type ErrorInfo } from 'react';
import { Canvas, useFrame, useThree, ThreeEvent } from '@react-three/fiber';
import { Physics, usePlaneBody } from '../services/mainThreadPhysics';
import { OrbitControls, Stars, Float, Html } from '@react-three/drei';
import * as THREE from 'three';
import PhysicsObject from './PhysicsObject';
import { FloorObject, StackerObject, ShapeType, getLabelY, ActiveEffect } from '../types';
import { CrumbleEffects } from './CrumbleEffects';
import { getMaxHeight, hasAnyFallen, isSettled } from '../services/physicsStore';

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
  chestOpenEffect?: { position: [number, number, number]; type: 'gold' | 'red' | 'super'; key: number } | null;
  wateringCanActive?: boolean;
  onWateringCanComplete?: () => void;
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

const ChestGlow = ({ chestType, goldEffect }: { chestType: 'gold' | 'red' | 'super'; goldEffect?: string }) => {
  const lightRef = useRef<THREE.PointLight>(null!);
  const light2Ref = useRef<THREE.PointLight>(null!);
  const color = chestType === 'super' ? '#fde68a' : chestType === 'gold' ? '#fbbf24' : '#ef4444';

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

      {/* Flying objects (auto-stack animation) */}
      {flyingItems && flyingItems.length > 0 && onFlyingComplete && (
        <FlyingObjects items={flyingItems} onComplete={onFlyingComplete} />
      )}

      {/* Watering can animation (superchest effect) */}
      {wateringCanActive && onWateringCanComplete && (
        <WateringCan towerHeight={currentHeight} onComplete={onWateringCanComplete} />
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
