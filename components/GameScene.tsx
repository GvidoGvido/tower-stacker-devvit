import React, { useRef, useCallback, useMemo } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { Physics, usePlane } from '@react-three/cannon';
import { OrbitControls, Stars, Float, Text } from '@react-three/drei';
import * as THREE from 'three';
import PhysicsObject from './PhysicsObject';
import { StackerObject } from '../types';
import { CrumbleEffects } from './CrumbleEffects';
import { getMaxHeight, hasAnyFallen, isSettled } from '../services/physicsStore';

const OZONE_HEIGHT = 30;

interface GameSceneProps {
  objects: StackerObject[];
  onStarClick: () => void;
  crumbleEffect: boolean;
  onPhysicsUpdate: (height: number, fallen: boolean, settled: boolean) => void;
  currentHeight: number;
}

// ═══════ GROUND ═══════
const Ground = () => {
  const [ref] = usePlane(() => ({
    rotation: [-Math.PI / 2, 0, 0],
    position: [0, -0.5, 0],
    type: 'Static' as const,
  }));
  return (
    <group>
      <mesh ref={ref as any} receiveShadow>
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
    // Gentle bob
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
      {/* Atmosphere glow */}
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
      // Animate along path
      const progress = ((t * star.speed + star.life) % 120);
      const x = star.x + star.vx * progress;
      const y = star.y + star.vy * progress;
      const z = star.z + star.vz * progress;

      // Fade in/out based on progress
      const fade = progress < 10 ? progress / 10 : progress > 100 ? (120 - progress) / 20 : 1;

      dummy.position.set(x, y, z);
      const s = 0.3 * fade * star.brightness;
      dummy.scale.set(s * 3, s, s); // elongated = streaky
      // Point in direction of movement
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

// ═══════ FLOATING SPACE DEBRIS (small asteroids) ═══════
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

// ═══════ OZONE LAYER ═══════
const OzoneLayer = ({ height }: { height: number }) => {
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

  // Whether tower has pierced the ozone
  const pierced = height > OZONE_HEIGHT;

  return (
    <group position={[0, OZONE_HEIGHT, 0]} ref={ref}>
      {/* Main ozone disc */}
      <mesh rotation={[Math.PI / 2, 0, 0]} ref={ringRef}>
        <cylinderGeometry args={[120, 120, 0.5, 64, 1, true]} />
        <meshBasicMaterial
          color={pierced ? '#00ff88' : '#00aaff'}
          transparent
          opacity={0.08}
          side={2}
        />
      </mesh>

      {/* Glowing ring edge */}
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

      {/* Label */}
      <Text
        position={[0, 2, 0]}
        fontSize={1.5}
        color={pierced ? '#00ff88' : '#00aaff'}
        anchorX="center"
        anchorY="middle"
        fontWeight="bold"
      >
        {pierced ? '★ OZONE PIERCED ★' : '~ OZONE LAYER ~'}
      </Text>

      {/* Glow light */}
      <pointLight
        color={pierced ? '#00ff88' : '#0066ff'}
        intensity={pierced ? 3 : 1}
        distance={40}
      />
    </group>
  );
};

// ═══════ PHYSICS MONITOR ═══════
const PhysicsMonitor: React.FC<{ onUpdate: (h: number, f: boolean, s: boolean) => void }> = ({ onUpdate }) => {
  const lastUpdate = useRef(0);

  useFrame(({ clock }) => {
    if (clock.elapsedTime - lastUpdate.current < 0.3) return;
    lastUpdate.current = clock.elapsedTime;
    onUpdate(getMaxHeight(), hasAnyFallen(), isSettled());
  });

  return null;
};

// ═══════ GEMINI STARS ═══════
const GeminiStars = ({ onClick, height }: { onClick: () => void; height: number }) => {
  const targetY = Math.max(8, height + 5);

  return (
    <group position={[0, targetY, 0]} onClick={(e) => { e.stopPropagation(); onClick(); }}>
      <Float speed={4} rotationIntensity={2} floatIntensity={3}>
        <mesh position={[-1.5, 0, 0]} castShadow>
          <octahedronGeometry args={[0.7, 0]} />
          <meshStandardMaterial color="#00ffff" emissive="#00ffff" emissiveIntensity={4} />
        </mesh>
        <mesh position={[0, 1.5, 0]} castShadow>
          <octahedronGeometry args={[0.7, 0]} />
          <meshStandardMaterial color="#ff00ff" emissive="#ff00ff" emissiveIntensity={4} />
        </mesh>
        <mesh position={[1.5, 0, 0]} castShadow>
          <octahedronGeometry args={[0.7, 0]} />
          <meshStandardMaterial color="#ffff00" emissive="#ffff00" emissiveIntensity={4} />
        </mesh>
        <mesh position={[0, 0.75, 0]}>
          <ringGeometry args={[1.8, 2, 3]} />
          <meshBasicMaterial color="#ff00ff" transparent opacity={0.3} side={2} />
        </mesh>
      </Float>

      <Text
        position={[0, 3.5, 0]}
        fontSize={0.5}
        color="#ffffff"
        anchorX="center"
        anchorY="middle"
        fontWeight="bold"
      >
        CLICK TO BUILD!
      </Text>

      <pointLight color="#ff00ff" intensity={5} distance={15} />
      <pointLight color="#00ffff" intensity={3} distance={10} />
    </group>
  );
};

// ═══════ MAIN SCENE ═══════
const GameScene: React.FC<GameSceneProps> = ({ objects, onStarClick, crumbleEffect, onPhysicsUpdate, currentHeight }) => {
  const handleUpdate = useCallback((h: number, f: boolean, s: boolean) => {
    onPhysicsUpdate(h, f, s);
  }, [onPhysicsUpdate]);

  return (
    <Canvas
      shadows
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

      {/* Physics */}
      <Physics gravity={[0, -9.81, 0]} defaultContactMaterial={{ friction: 0.6, restitution: 0.1 }}>
        <Ground />
        {objects.map((obj) => (
          <PhysicsObject
            key={obj.id}
            id={obj.id}
            parts={obj.parts}
            position={[0, obj.spawnY, 0]}
            mass={obj.mass}
          />
        ))}
      </Physics>

      <PhysicsMonitor onUpdate={handleUpdate} />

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

      {/* OZONE LAYER */}
      <OzoneLayer height={currentHeight} />

      {/* Gemini stars */}
      <GeminiStars onClick={onStarClick} height={currentHeight} />

      {/* Crumble effects */}
      <CrumbleEffects active={crumbleEffect} height={currentHeight} />

      <OrbitControls
        makeDefault
        minPolarAngle={0.2}
        maxPolarAngle={Math.PI / 1.8}
        minDistance={8}
        maxDistance={80}
      />
    </Canvas>
  );
};

export default GameScene;
