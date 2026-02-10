import React, { useEffect } from 'react';
import { useCompoundBody } from '@react-three/cannon';
import { ShapeData } from '../types';
import { physicsState } from '../services/physicsStore';

interface PhysicsObjectProps {
  id: string;
  parts: ShapeData[];
  position: [number, number, number];
  mass?: number;
}

function mapShapeToPhysics(part: ShapeData) {
  switch (part.type) {
    case 'box':
      return {
        type: 'Box' as const,
        args: part.args.slice(0, 3) as [number, number, number],
        position: part.position,
        rotation: part.rotation,
      };
    case 'sphere':
      return {
        type: 'Sphere' as const,
        args: [part.args[0]] as [number],
        position: part.position,
        rotation: part.rotation,
      };
    case 'cylinder':
      return {
        type: 'Cylinder' as const,
        args: part.args.slice(0, 4) as [number, number, number, number],
        position: part.position,
        rotation: part.rotation,
      };
    case 'cone':
      // Approximate cone as cylinder with tiny top radius
      return {
        type: 'Cylinder' as const,
        args: [0.05, part.args[0] || 0.5, part.args[1] || 1, part.args[2] || 8] as [number, number, number, number],
        position: part.position,
        rotation: part.rotation,
      };
    case 'torus':
      // Approximate torus as sphere with outer radius
      return {
        type: 'Sphere' as const,
        args: [(part.args[0] || 0.5) + (part.args[1] || 0.2)] as [number],
        position: part.position,
        rotation: part.rotation,
      };
    default:
      return {
        type: 'Box' as const,
        args: [1, 1, 1] as [number, number, number],
        position: part.position,
        rotation: part.rotation,
      };
  }
}

const PhysicsObject: React.FC<PhysicsObjectProps> = ({ id, parts, position, mass = 1 }) => {
  if (!parts || parts.length === 0) return null;

  const shapes = parts.map(mapShapeToPhysics);

  const [ref, api] = useCompoundBody(() => ({
    mass,
    position,
    shapes,
    linearDamping: 0.3,
    angularDamping: 0.5,
  }));

  // Subscribe to position & velocity, write into shared physics store
  useEffect(() => {
    const unsubPos = api.position.subscribe(([_x, y, _z]) => {
      physicsState.bodyPositions[id] = y;
    });
    const unsubVel = api.velocity.subscribe(([_vx, vy, _vz]) => {
      physicsState.bodyVelocities[id] = Math.abs(vy);
    });

    return () => {
      unsubPos();
      unsubVel();
      delete physicsState.bodyPositions[id];
      delete physicsState.bodyVelocities[id];
    };
  }, [api, id]);

  return (
    <group ref={ref as any}>
      {parts.map((part, i) => (
        <mesh key={i} position={part.position} rotation={part.rotation} castShadow receiveShadow>
          {part.type === 'box' && <boxGeometry args={part.args as any} />}
          {part.type === 'sphere' && <sphereGeometry args={part.args as any} />}
          {part.type === 'cylinder' && <cylinderGeometry args={part.args as any} />}
          {part.type === 'cone' && <coneGeometry args={part.args as any} />}
          {part.type === 'torus' && <torusGeometry args={part.args as any} />}
          <meshPhongMaterial
            color={part.color}
            shininess={80}
            flatShading={true}
            emissive={part.color}
            emissiveIntensity={0.1}
          />
        </mesh>
      ))}
    </group>
  );
};

export default PhysicsObject;
