export type ShapeType = 'box' | 'sphere' | 'cylinder' | 'cone' | 'torus';

export interface ShapeData {
  type: ShapeType;
  args: number[];
  position: [number, number, number];
  rotation: [number, number, number];
  color: string;
}

export interface StackerObject {
  id: string;
  parts: ShapeData[];
  prompt: string;
  mass: number;
  creativityScore: number;
  spawnY: number;
}

export interface GameState {
  height: number;
  stabilityTime: number;
  totalPoints: number;
  creativityPoints: number;
  heightPoints: number;
  stabilityPoints: number;
  isCrumbling: boolean;
  status: 'idle' | 'playing' | 'stacking' | 'crumbling' | 'gameover';
  objectCount: number;
}
