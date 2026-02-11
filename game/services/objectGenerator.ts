import { ShapeData, FloorObject } from '../types';

const VIBRANT_COLORS = [
  '#ff00ff', '#00ffff', '#ff69b4', '#9b59b6', '#ffff00',
  '#00ff88', '#ff1493', '#8b5cf6', '#f472b6', '#fbbf24',
  '#f43f5e', '#a855f7', '#06b6d4', '#84cc16', '#ef4444',
];

// ── Seeded PRNG (mulberry32) ──
// Produces deterministic results from a 32-bit seed so that
// all players on the same day get the same initial objects.
function mulberry32(seed: number) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Derive a numeric seed from today's UTC date string (YYYY-MM-DD). */
export function dailySeed(): number {
  const dateStr = new Date().toISOString().slice(0, 10); // "2026-02-11"
  let hash = 0;
  for (let i = 0; i < dateStr.length; i++) {
    hash = ((hash << 5) - hash + dateStr.charCodeAt(i)) | 0;
  }
  return hash;
}

/** Today's date label for the HUD (e.g., "Feb 11"). */
export function dailyLabel(): string {
  const d = new Date();
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

const pick = () => VIBRANT_COLORS[Math.floor(Math.random() * VIBRANT_COLORS.length)];
const pickSeeded = (rng: () => number) => VIBRANT_COLORS[Math.floor(rng() * VIBRANT_COLORS.length)];

interface ObjectTemplate {
  name: string;
  parts: ShapeData[];
}

const TEMPLATES: ObjectTemplate[] = [
  {
    name: 'Chunky Block',
    parts: [
      { type: 'box', args: [1.5, 1.5, 1.5], position: [0, 0.75, 0], rotation: [0, 0, 0], color: '#ff00ff' },
    ],
  },
  {
    name: 'Flat Platform',
    parts: [
      { type: 'box', args: [2.5, 0.5, 2.5], position: [0, 0.25, 0], rotation: [0, 0, 0], color: '#00ffff' },
    ],
  },
  {
    name: 'Tall Pillar',
    parts: [
      { type: 'cylinder', args: [0.5, 0.5, 3, 8], position: [0, 1.5, 0], rotation: [0, 0, 0], color: '#ff69b4' },
    ],
  },
  {
    name: 'Cosmic Sphere',
    parts: [
      { type: 'sphere', args: [1, 8, 8], position: [0, 1, 0], rotation: [0, 0, 0], color: '#9b59b6' },
    ],
  },
  {
    name: 'Pyramid',
    parts: [
      { type: 'cone', args: [1.2, 2, 4], position: [0, 1, 0], rotation: [0, 0, 0], color: '#ffff00' },
    ],
  },
  {
    name: 'The Donut',
    parts: [
      { type: 'torus', args: [0.8, 0.35, 8, 16], position: [0, 0.35, 0], rotation: [1.57, 0, 0], color: '#f472b6' },
    ],
  },
  {
    name: 'L-Block',
    parts: [
      { type: 'box', args: [1, 2, 1], position: [0, 1, 0], rotation: [0, 0, 0], color: '#06b6d4' },
      { type: 'box', args: [1, 1, 1], position: [1, 0.5, 0], rotation: [0, 0, 0], color: '#06b6d4' },
    ],
  },
  {
    name: 'T-Block',
    parts: [
      { type: 'box', args: [3, 1, 1], position: [0, 0.5, 0], rotation: [0, 0, 0], color: '#a855f7' },
      { type: 'box', args: [1, 1, 1], position: [0, 1.5, 0], rotation: [0, 0, 0], color: '#a855f7' },
    ],
  },
  {
    name: 'Wide Step',
    parts: [
      { type: 'box', args: [2.5, 0.8, 1.5], position: [0, 0.4, 0], rotation: [0, 0, 0], color: '#84cc16' },
    ],
  },
  {
    name: 'Mushroom',
    parts: [
      { type: 'cylinder', args: [0.4, 0.5, 1.5, 8], position: [0, 0.75, 0], rotation: [0, 0, 0], color: '#fbbf24' },
      { type: 'sphere', args: [1, 8, 8], position: [0, 1.8, 0], rotation: [0, 0, 0], color: '#ef4444' },
    ],
  },
  {
    name: 'Twin Pillars',
    parts: [
      { type: 'cylinder', args: [0.4, 0.4, 2.5, 6], position: [-0.7, 1.25, 0], rotation: [0, 0, 0], color: '#ff1493' },
      { type: 'cylinder', args: [0.4, 0.4, 2.5, 6], position: [0.7, 1.25, 0], rotation: [0, 0, 0], color: '#ff1493' },
      { type: 'box', args: [2, 0.3, 0.8], position: [0, 2.65, 0], rotation: [0, 0, 0], color: '#00ffff' },
    ],
  },
  {
    name: 'Tiny Castle',
    parts: [
      { type: 'box', args: [2, 1, 2], position: [0, 0.5, 0], rotation: [0, 0, 0], color: '#8b5cf6' },
      { type: 'cone', args: [0.5, 1, 4], position: [-0.6, 1.5, -0.6], rotation: [0, 0, 0], color: '#f43f5e' },
      { type: 'cone', args: [0.5, 1, 4], position: [0.6, 1.5, 0.6], rotation: [0, 0, 0], color: '#f43f5e' },
    ],
  },
  {
    name: 'Big Slab',
    parts: [
      { type: 'box', args: [3, 0.4, 2], position: [0, 0.2, 0], rotation: [0, 0, 0], color: '#00ff88' },
    ],
  },
  {
    name: 'Bowling Pin',
    parts: [
      { type: 'sphere', args: [0.6, 8, 8], position: [0, 0.6, 0], rotation: [0, 0, 0], color: '#ffffff' },
      { type: 'cylinder', args: [0.3, 0.5, 1.2, 8], position: [0, 1.5, 0], rotation: [0, 0, 0], color: '#ffffff' },
      { type: 'sphere', args: [0.4, 8, 8], position: [0, 2.3, 0], rotation: [0, 0, 0], color: '#ff0000' },
    ],
  },
  {
    name: 'Arch',
    parts: [
      { type: 'box', args: [0.6, 2, 0.6], position: [-1, 1, 0], rotation: [0, 0, 0], color: '#fbbf24' },
      { type: 'box', args: [0.6, 2, 0.6], position: [1, 1, 0], rotation: [0, 0, 0], color: '#fbbf24' },
      { type: 'box', args: [2.6, 0.5, 0.6], position: [0, 2.25, 0], rotation: [0, 0, 0], color: '#f43f5e' },
    ],
  },
  {
    name: 'UFO',
    parts: [
      { type: 'sphere', args: [0.6, 8, 8], position: [0, 0.8, 0], rotation: [0, 0, 0], color: '#00ffff' },
      { type: 'torus', args: [1, 0.2, 8, 16], position: [0, 0.5, 0], rotation: [1.57, 0, 0], color: '#ff00ff' },
    ],
  },
  {
    name: 'Dumbbell',
    parts: [
      { type: 'sphere', args: [0.7, 8, 8], position: [-1.2, 0.7, 0], rotation: [0, 0, 0], color: '#ef4444' },
      { type: 'cylinder', args: [0.2, 0.2, 2, 8], position: [0, 0.7, 0], rotation: [0, 0, 1.57], color: '#666666' },
      { type: 'sphere', args: [0.7, 8, 8], position: [1.2, 0.7, 0], rotation: [0, 0, 0], color: '#ef4444' },
    ],
  },
  {
    name: 'Wedge',
    parts: [
      { type: 'box', args: [2, 1.5, 1.5], position: [0, 0.75, 0], rotation: [0, 0, 0.3], color: '#a855f7' },
    ],
  },
  {
    name: 'Cross Block',
    parts: [
      { type: 'box', args: [3, 0.8, 0.8], position: [0, 0.4, 0], rotation: [0, 0, 0], color: '#06b6d4' },
      { type: 'box', args: [0.8, 0.8, 3], position: [0, 0.4, 0], rotation: [0, 0, 0], color: '#06b6d4' },
    ],
  },
  {
    name: 'Mini Stairs',
    parts: [
      { type: 'box', args: [1.5, 0.5, 1.5], position: [0, 0.25, 0], rotation: [0, 0, 0], color: '#ff69b4' },
      { type: 'box', args: [1, 0.5, 1.5], position: [0.25, 0.75, 0], rotation: [0, 0, 0], color: '#ff69b4' },
      { type: 'box', args: [0.5, 0.5, 1.5], position: [0.5, 1.25, 0], rotation: [0, 0, 0], color: '#ff69b4' },
    ],
  },
  {
    name: 'Thick Ring',
    parts: [
      { type: 'torus', args: [1.2, 0.5, 8, 16], position: [0, 0.5, 0], rotation: [1.57, 0, 0], color: '#ff00ff' },
    ],
  },
  {
    name: 'Skinny Tower',
    parts: [
      { type: 'box', args: [0.6, 4, 0.6], position: [0, 2, 0], rotation: [0, 0, 0], color: '#00ff88' },
    ],
  },
  {
    name: 'Squat Drum',
    parts: [
      { type: 'cylinder', args: [1.5, 1.5, 1, 12], position: [0, 0.5, 0], rotation: [0, 0, 0], color: '#f472b6' },
    ],
  },
  {
    name: 'Rocket',
    parts: [
      { type: 'cylinder', args: [0.6, 0.6, 2, 8], position: [0, 1, 0], rotation: [0, 0, 0], color: '#9b59b6' },
      { type: 'cone', args: [0.6, 1, 8], position: [0, 2.5, 0], rotation: [0, 0, 0], color: '#f43f5e' },
      { type: 'box', args: [0.3, 0.6, 1.2], position: [0.6, 0.3, 0], rotation: [0, 0, 0.3], color: '#ffff00' },
      { type: 'box', args: [0.3, 0.6, 1.2], position: [-0.6, 0.3, 0], rotation: [0, 0, -0.3], color: '#ffff00' },
    ],
  },
];

function randomizeColors(parts: ShapeData[]): ShapeData[] {
  return parts.map(p => ({ ...p, color: pick() }));
}

function randomizeColorsSeeded(parts: ShapeData[], rng: () => number): ShapeData[] {
  return parts.map(p => ({ ...p, color: pickSeeded(rng) }));
}

function randomFloorPosition(
  existingPositions: [number, number][],
  minRadius: number = 10,
  maxRadius: number = 22,
  minDistance: number = 3,
): [number, number, number] {
  let x: number, z: number;
  let attempts = 0;
  do {
    const angle = Math.random() * Math.PI * 2;
    const radius = minRadius + Math.random() * (maxRadius - minRadius);
    x = Math.cos(angle) * radius;
    z = Math.sin(angle) * radius;
    attempts++;
  } while (
    attempts < 50 &&
    existingPositions.some(([px, pz]) => Math.hypot(px - x, pz - z) < minDistance)
  );
  return [x, 0, z];
}

function randomFloorPositionSeeded(
  existingPositions: [number, number][],
  rng: () => number,
  minRadius: number = 10,
  maxRadius: number = 22,
  minDistance: number = 3,
): [number, number, number] {
  let x: number, z: number;
  let attempts = 0;
  do {
    const angle = rng() * Math.PI * 2;
    const radius = minRadius + rng() * (maxRadius - minRadius);
    x = Math.cos(angle) * radius;
    z = Math.sin(angle) * radius;
    attempts++;
  } while (
    attempts < 50 &&
    existingPositions.some(([px, pz]) => Math.hypot(px - x, pz - z) < minDistance)
  );
  return [x, 0, z];
}

/**
 * Generate the initial floor objects using today's daily seed.
 * All players on the same UTC day get the same starting layout.
 */
export function generateFloorObjects(count: number): FloorObject[] {
  const rng = mulberry32(dailySeed());
  const objects: FloorObject[] = [];
  const usedPositions: [number, number][] = [];

  for (let i = 0; i < count; i++) {
    const templateIndex = Math.floor(rng() * TEMPLATES.length);
    const template = TEMPLATES[templateIndex];
    const pos = randomFloorPositionSeeded(usedPositions, rng);
    usedPositions.push([pos[0], pos[2]]);

    objects.push({
      id: `floor-${i}-${Math.floor(rng() * 1000000).toString(36)}`,
      name: template.name,
      parts: randomizeColorsSeeded(template.parts, rng),
      floorPosition: pos,
      floorRotation: rng() * Math.PI * 2,
    });
  }

  return objects;
}

/** Generate a single replacement object (random, not seeded). */
export function generateSingleFloorObject(existingPositions: [number, number][]): FloorObject {
  const templateIndex = Math.floor(Math.random() * TEMPLATES.length);
  const template = TEMPLATES[templateIndex];
  const pos = randomFloorPosition(existingPositions);

  return {
    id: `floor-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
    name: template.name,
    parts: randomizeColors(template.parts),
    floorPosition: pos,
    floorRotation: Math.random() * Math.PI * 2,
  };
}
