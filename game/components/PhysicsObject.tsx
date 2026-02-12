import React, { useEffect, useState, useMemo } from 'react';
import { useCompoundBody } from '../services/mainThreadPhysics';
import { ThreeEvent } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import { ShapeData, getLabelY } from '../types';
import { physicsState, registerBody, unregisterBody, rotateBodyY } from '../services/physicsStore';

interface PhysicsObjectProps {
  id: string;
  name: string;
  parts: ShapeData[];
  position: [number, number, number];
  mass?: number;
  isHolder?: boolean;
  onPickUp?: (id: string) => void;
}

function mapShapeToPhysics(part: ShapeData) {
  switch (part.type) {
    case 'box':
      return {
        type: 'Box' as const,
        args: part.args.slice(0, 3) as number[],
        position: part.position,
        rotation: part.rotation,
      };
    case 'sphere':
      return {
        type: 'Sphere' as const,
        args: [part.args[0]] as number[],
        position: part.position,
        rotation: part.rotation,
      };
    case 'cylinder':
      return {
        type: 'Cylinder' as const,
        args: part.args.slice(0, 4) as number[],
        position: part.position,
        rotation: part.rotation,
      };
    case 'cone':
      return {
        type: 'Cylinder' as const,
        args: [0.05, part.args[0] || 0.5, part.args[1] || 1, part.args[2] || 8] as number[],
        position: part.position,
        rotation: part.rotation,
      };
    case 'torus': {
      // Torus visual is rotated [PI/2,0,0] to lay flat, but the physics
      // Cylinder is already aligned along Y (flat disc) — do NOT rotate it.
      const torusR = part.args[0] || 0.5;
      const tubeR = part.args[1] || 0.2;
      const outerR = torusR + tubeR;
      const torusH = tubeR * 2;
      return {
        type: 'Cylinder' as const,
        args: [outerR, outerR, torusH, 12] as number[],
        position: part.position,
        rotation: [0, 0, 0] as [number, number, number],
      };
    }
    default:
      return {
        type: 'Box' as const,
        args: [1, 1, 1] as number[],
        position: part.position,
        rotation: part.rotation,
      };
  }
}

const PhysicsObject: React.FC<PhysicsObjectProps> = ({ id, name, parts, position, mass = 1, isHolder, onPickUp }) => {
  const [hovered, setHovered] = useState(false);

  if (!parts || parts.length === 0) return null;

  // Compute centroid of all parts to center the compound body at its geometric center.
  // Without this, tall objects (pillars, towers) have their center of mass far below
  // the actual shape, causing them to self-right when knocked sideways.
  const centroid = useMemo(() => {
    const cx = parts.reduce((s, p) => s + p.position[0], 0) / parts.length;
    const cy = parts.reduce((s, p) => s + p.position[1], 0) / parts.length;
    const cz = parts.reduce((s, p) => s + p.position[2], 0) / parts.length;
    return [cx, cy, cz] as [number, number, number];
  }, [parts]);

  // Shift visual part positions by centroid so they stay relative to group origin
  const centeredParts = useMemo(() =>
    parts.map(p => ({
      ...p,
      position: [
        p.position[0] - centroid[0],
        p.position[1] - centroid[1],
        p.position[2] - centroid[2],
      ] as [number, number, number],
    }))
  , [parts, centroid]);

  const labelY = useMemo(() => getLabelY(centeredParts), [centeredParts]);

  const shapes = centeredParts.map(mapShapeToPhysics);

  // Body position is shifted by centroid so center of mass = geometric center
  const [ref, api, bodyRef] = useCompoundBody(() => ({
    mass,
    position: [
      position[0] + centroid[0],
      position[1] + centroid[1],
      position[2] + centroid[2],
    ] as [number, number, number],
    shapes,
    linearDamping: 0.55,
    angularDamping: 0.7,
  }));

  // Register body for chest effects (explosion, freeze)
  useEffect(() => {
    if (bodyRef.current) registerBody(id, bodyRef.current);
    return () => unregisterBody(id);
  }, [id, bodyRef]);

  // Subscribe to position & velocity, write into shared physics store
  useEffect(() => {
    const unsubPos = api.position.subscribe(([x, y, z]) => {
      physicsState.bodyPositions[id] = y;
      physicsState.bodyPositions3D[id] = [x, y, z];
    });
    const unsubVel = api.velocity.subscribe(([_vx, vy, _vz]) => {
      physicsState.bodyVelocities[id] = Math.abs(vy);
    });

    return () => {
      unsubPos();
      unsubVel();
      delete physicsState.bodyPositions[id];
      delete physicsState.bodyVelocities[id];
      delete physicsState.bodyPositions3D[id];
    };
  }, [api, id]);

  // Rotation button style (shared between CW and CCW)
  const rotBtnStyle: React.CSSProperties = {
    width: '26px',
    height: '26px',
    borderRadius: '50%',
    border: '2px solid #ff69b4',
    background: 'rgba(192, 132, 252, 0.85)',
    color: '#fff',
    fontSize: '14px',
    fontWeight: 'bold',
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    textShadow: '0 0 6px #c084fc',
    boxShadow: '0 0 8px rgba(192, 132, 252, 0.6), 0 0 14px rgba(255, 105, 180, 0.3)',
    userSelect: 'none',
    WebkitTapHighlightColor: 'transparent',
  };

  return (
    <group
      ref={ref as any}
      onClick={onPickUp ? (e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); onPickUp(id); } : undefined}
      onPointerOver={onPickUp ? (e: ThreeEvent<PointerEvent>) => { e.stopPropagation(); setHovered(true); document.body.style.cursor = 'grab'; } : undefined}
      onPointerOut={onPickUp ? () => { setHovered(false); document.body.style.cursor = 'auto'; } : undefined}
    >
      {centeredParts.map((part, i) => (
        <mesh key={i} position={part.position} rotation={part.rotation} castShadow receiveShadow>
          {part.type === 'box' && <boxGeometry args={part.args as any} />}
          {part.type === 'sphere' && <sphereGeometry args={part.args as any} />}
          {part.type === 'cylinder' && <cylinderGeometry args={part.args as any} />}
          {part.type === 'cone' && <coneGeometry args={part.args as any} />}
          {part.type === 'torus' && <torusGeometry args={part.args as any} />}
          <meshPhongMaterial
            color={hovered ? '#ffffff' : part.color}
            shininess={80}
            flatShading={true}
            emissive={hovered ? '#ff00ff' : part.color}
            emissiveIntensity={hovered ? 0.4 : 0.1}
          />
        </mesh>
      ))}
      {hovered && onPickUp && (
        <>
          <Html position={[0, labelY, 0]} center zIndexRange={[1, 0]} style={{ pointerEvents: 'none' }}>
            <div style={{
              color: '#ffffff',
              fontSize: '14px',
              fontFamily: "'Courier New', Courier, monospace",
              textTransform: 'uppercase',
              textShadow: '0 0 6px #ff00ff, 0 0 12px #ff00ff, 1px 1px 0 #000',
              whiteSpace: 'nowrap',
              userSelect: 'none',
            }}>
              {name}
            </div>
          </Html>
          <pointLight color="#ff00ff" intensity={3} distance={5} />
        </>
      )}
      {/* Rotation controls for support holders — rendered as HTML overlay buttons.
          DOM clicks are completely separate from R3F's raycast event system,
          so these can NEVER accidentally trigger the 3D mesh pickup handler. */}
      {isHolder && (
        <>
          <Html position={[0, labelY + 0.3, 0]} center zIndexRange={[4, 2]}
            distanceFactor={8}
            style={{ pointerEvents: 'auto' }}
          >
            <div
              style={{ display: 'flex', gap: '14px', userSelect: 'none' }}
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
            >
              <button
                style={rotBtnStyle}
                onClick={(e) => { e.stopPropagation(); e.preventDefault(); rotateBodyY(id, -Math.PI / 6); }}
                onPointerDown={(e) => e.stopPropagation()}
                onTouchStart={(e) => e.stopPropagation()}
              >
                {'\u21BA'}
              </button>
              <button
                style={rotBtnStyle}
                onClick={(e) => { e.stopPropagation(); e.preventDefault(); rotateBodyY(id, Math.PI / 6); }}
                onPointerDown={(e) => e.stopPropagation()}
                onTouchStart={(e) => e.stopPropagation()}
              >
                {'\u21BB'}
              </button>
            </div>
          </Html>
          {/* Green glow to indicate it's a support */}
          <pointLight color="#4ade80" intensity={2} distance={6} position={[0, 1, 0]} />
        </>
      )}
    </group>
  );
};

export default PhysicsObject;
