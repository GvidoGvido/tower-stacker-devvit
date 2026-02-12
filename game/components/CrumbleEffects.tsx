import React, { useRef, useMemo, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { Float, Html } from '@react-three/drei';

interface ParticleSystemProps {
  count: number;
  color: string;
  type: 'star' | 'smoke' | 'spark';
  spread?: number;
}

const ParticleSystem: React.FC<ParticleSystemProps> = ({ count, color, type, spread = 40 }) => {
  const mesh = useRef<THREE.InstancedMesh>(null!);
  const startTime = useRef(Date.now());

  const particles = useMemo(() => {
    return Array.from({ length: count }, () => ({
      speed: 0.02 + Math.random() * 0.05,
      xFactor: (Math.random() - 0.5) * spread,
      yFactor: Math.random() * spread * 0.5,
      zFactor: (Math.random() - 0.5) * spread,
      phase: Math.random() * Math.PI * 2,
      scale: 0.3 + Math.random() * 0.8,
    }));
  }, [count, spread]);

  const dummy = useMemo(() => new THREE.Object3D(), []);

  useFrame(() => {
    if (!mesh.current) return;
    const elapsed = (Date.now() - startTime.current) / 1000;

    particles.forEach((particle, i) => {
      const { speed, xFactor, yFactor, zFactor, phase, scale } = particle;
      const t = elapsed * speed + phase;

      if (type === 'star') {
        dummy.position.set(
          xFactor + Math.sin(t * 3) * 5,
          yFactor + Math.abs(Math.sin(t * 2)) * 10 + elapsed * 2,
          zFactor + Math.cos(t * 3) * 5
        );
        dummy.rotation.set(t * 4, t * 4, t * 2);
      } else if (type === 'smoke') {
        dummy.position.set(
          xFactor + Math.sin(t) * 3,
          yFactor + elapsed * 3 + Math.sin(t) * 2,
          zFactor + Math.cos(t) * 3
        );
        dummy.rotation.set(t, t * 0.5, 0);
      } else {
        const outward = elapsed * 6;
        dummy.position.set(
          xFactor * outward * 0.3,
          yFactor + elapsed * 5 - elapsed * elapsed * 2,
          zFactor * outward * 0.3
        );
        dummy.rotation.set(t * 10, t * 10, t * 10);
      }

      const fadeOut = Math.max(0, 1 - elapsed * 0.25);
      const s = scale * fadeOut;
      dummy.scale.set(s, s, s);
      dummy.updateMatrix();
      mesh.current.setMatrixAt(i, dummy.matrix);
    });
    mesh.current.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh ref={mesh} args={[undefined as any, undefined as any, count]}>
      {type === 'star' ? (
        <octahedronGeometry args={[0.4, 0]} />
      ) : type === 'spark' ? (
        <boxGeometry args={[0.15, 0.15, 0.15]} />
      ) : (
        <sphereGeometry args={[0.6, 4, 4]} />
      )}
      <meshBasicMaterial
        color={color}
        transparent
        opacity={type === 'smoke' ? 0.4 : 0.9}
      />
    </instancedMesh>
  );
};

// Text that pops in then fades out over ~1.5s
const FadingCrashText = () => {
  const startTime = useRef(Date.now());
  const [opacity, setOpacity] = useState(1);

  useFrame(() => {
    const elapsed = (Date.now() - startTime.current) / 1000;
    setOpacity(Math.max(0, 1 - elapsed / 1.5));
  });

  if (opacity <= 0) return null;

  return (
    <>
      <Float speed={8} rotationIntensity={3} floatIntensity={4}>
        <Html position={[0, 5, 0]} center zIndexRange={[1, 0]} style={{ pointerEvents: 'none' }}>
          <div style={{
            color: '#ff00ff',
            fontSize: '48px',
            fontWeight: 'bold',
            fontFamily: "'Courier New', Courier, monospace",
            textShadow: '0 0 10px #ff00ff, 0 0 20px #ff00ff, 2px 2px 0 #000',
            whiteSpace: 'nowrap',
            userSelect: 'none',
            opacity,
            transform: `scale(${0.5 + opacity * 0.5})`,
            transition: 'none',
          }}>
            CRASH!
          </div>
        </Html>
      </Float>
      <Float speed={6} rotationIntensity={2} floatIntensity={3}>
        <Html position={[0, 2.5, 0]} center zIndexRange={[1, 0]} style={{ pointerEvents: 'none' }}>
          <div style={{
            color: '#00ffff',
            fontSize: '24px',
            fontWeight: 'bold',
            fontFamily: "'Courier New', Courier, monospace",
            textShadow: '0 0 8px #00ffff, 0 0 16px #00ffff, 1px 1px 0 #000',
            whiteSpace: 'nowrap',
            userSelect: 'none',
            opacity,
            transform: `scale(${0.5 + opacity * 0.5})`,
            transition: 'none',
          }}>
            OH NO!
          </div>
        </Html>
      </Float>
    </>
  );
};

export const CrumbleEffects: React.FC<{ active: boolean; height?: number }> = ({ active, height = 5 }) => {
  if (!active) return null;

  const centerY = Math.max(3, height * 0.5);

  return (
    <group position={[0, centerY, 0]}>
      {/* Stars flying outward - pink and cyan */}
      <ParticleSystem count={30} color="#ff00ff" type="star" spread={35} />
      <ParticleSystem count={25} color="#00ffff" type="star" spread={30} />
      <ParticleSystem count={20} color="#ffff00" type="spark" spread={30} />

      {/* Smoke clouds */}
      <ParticleSystem count={35} color="#8866aa" type="smoke" spread={20} />
      <ParticleSystem count={20} color="#ff88cc" type="smoke" spread={15} />

      {/* Big dramatic floating text — fades out quickly */}
      <FadingCrashText />

      {/* Glow light for dramatic effect */}
      <pointLight color="#ff0066" intensity={10} distance={30} />
      <pointLight color="#ff00ff" intensity={5} distance={20} />
    </group>
  );
};
