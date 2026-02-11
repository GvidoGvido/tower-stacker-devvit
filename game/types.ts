export type ShapeType = 'box' | 'sphere' | 'cylinder' | 'cone' | 'torus';

export interface ShapeData {
  type: ShapeType;
  args: number[];
  position: [number, number, number];
  rotation: [number, number, number];
  color: string;
}

/** Compute the top-Y extent of a single part (used for label positioning). */
function partTopY(part: ShapeData): number {
  const py = part.position[1];
  switch (part.type) {
    case 'box':      return py + (part.args[1] ?? 1) / 2;
    case 'sphere':   return py + (part.args[0] ?? 0.5);
    case 'cylinder': return py + (part.args[2] ?? 1) / 2;
    case 'cone':     return py + (part.args[1] ?? 1) / 2;
    case 'torus':    return py + (part.args[1] ?? 0.2);
    default:         return py + 1;
  }
}

/** Returns a suitable Y position for a floating label above the given parts. */
export function getLabelY(parts: ShapeData[], buffer = 1.2): number {
  if (parts.length === 0) return 3;
  const maxY = Math.max(...parts.map(partTopY));
  return maxY + buffer;
}

export interface StackerObject {
  id: string;
  name: string;
  parts: ShapeData[];
  mass: number;
  position: [number, number, number];
}

export interface FloorObject {
  id: string;
  name: string;
  parts: ShapeData[];
  floorPosition: [number, number, number];
  floorRotation: number;
}

export interface GameState {
  height: number;
  stabilityTime: number;
  totalPoints: number;
  stackingPoints: number;
  heightPoints: number;
  stabilityPoints: number;
  isCrumbling: boolean;
  status: 'idle' | 'playing' | 'stacking' | 'crumbling' | 'gameover';
  objectCount: number;
}
