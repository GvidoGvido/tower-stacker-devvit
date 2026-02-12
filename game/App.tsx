import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import GameScene from './components/GameScene';
import type { FlyingItem } from './components/GameScene';
import { audioService } from './services/audioService';
import { clearStore, physicsState, applyExplosion, freezeAllBodies, unfreezeAllBodies } from './services/physicsStore';
import { generateFloorObjects, generateSingleFloorObject, generateHolderObject, generateSuperChest, generateCatChest, dailyLabel } from './services/objectGenerator';
import { FloorObject, StackerObject, GameState, ActiveEffect, GoldEffect, RedEffect } from './types';

const GRACE_PERIOD_MS = 4000;
const CRUMBLE_THRESHOLD = 3.5;
const STABILITY_TARGET = 10;
const GAME_DURATION = 300; // 5 minutes
const INITIAL_FLOOR_COUNT = 20;
const TOWERSPHERE_HEIGHT = 30;

interface LeaderboardEntry {
  member: string;
  score: number;
}

interface CommunityData {
  username: string;
  personalBest: number;
  streak: number;
  rank: number;           // -1 means unranked
  newHighScore: boolean;
  postLeaderboard: LeaderboardEntry[];
  globalLeaderboard: LeaderboardEntry[];
  dailyLeaderboard: LeaderboardEntry[];
}

interface DropEffect {
  position: [number, number, number];
  key: number;
}

const App: React.FC = () => {
  const [floorObjects, setFloorObjects] = useState<FloorObject[]>([]);
  const [heldObject, setHeldObject] = useState<FloorObject | null>(null);
  const [stackedObjects, setStackedObjects] = useState<StackerObject[]>([]);
  const [currentHeight, setCurrentHeight] = useState(0);
  const [timeRemaining, setTimeRemaining] = useState(GAME_DURATION);
  const [musicOn, setMusicOn] = useState(false);
  const musicUserMutedRef = useRef(false); // true if user explicitly toggled music OFF
  const [tipMessage, setTipMessage] = useState('Tap any object on the floor to pick it up!');
  const [communityData, setCommunityData] = useState<CommunityData | null>(null);
  const [leaderboardTab, setLeaderboardTab] = useState<'daily' | 'post' | 'global'>('daily');
  const [dropShaking, setDropShaking] = useState(false);
  const [dropEffect, setDropEffect] = useState<DropEffect | null>(null);
  const [screenshotUrl, setScreenshotUrl] = useState<string | null>(null);
  const [activeEffect, setActiveEffect] = useState<ActiveEffect | null>(null);
  const [flyingItems, setFlyingItems] = useState<FlyingItem[]>([]);
  const [chestOpenEffect, setChestOpenEffect] = useState<{ position: [number, number, number]; type: 'gold' | 'red' | 'super' | 'cat'; key: number } | null>(null);
  const [wateringCanActive, setWateringCanActive] = useState(false);
  const [catAttackActive, setCatAttackActive] = useState(false);
  const [gameState, setGameState] = useState<GameState>({
    height: 0,
    stabilityTime: 0,
    totalPoints: 0,
    stackingPoints: 0,
    heightPoints: 0,
    stabilityPoints: 0,
    isCrumbling: false,
    status: 'idle',
    objectCount: 0,
  });

  // Refs
  const initializedRef = useRef(false);
  const stabilityStartRef = useRef(0);
  const hasAwardedStabilityRef = useRef(false);
  const stabilityActiveRef = useRef(false);
  const graceUntilRef = useRef(Date.now() + 5000);
  const settledHeightRef = useRef(0);
  const crumbleTimeoutRef = useRef<any>(null);
  const gameOverTriggeredRef = useRef(false);
  const peakHeightRef = useRef(0);
  const stackedObjectsRef = useRef(stackedObjects);
  stackedObjectsRef.current = stackedObjects;
  const heldObjectRef = useRef(heldObject);
  heldObjectRef.current = heldObject;
  const currentHeightRef = useRef(currentHeight);
  currentHeightRef.current = currentHeight;
  // Track whether the most recent drop actually grew the tower
  const pendingDropCheckRef = useRef(false);
  const preDropHeightRef = useRef(0);
  // Track last dropped object for impact smoke detection
  const lastDroppedIdRef = useRef<string | null>(null);
  const lastDroppedWasFallingRef = useRef(false);
  const floorObjectsRef = useRef(floorObjects);
  floorObjectsRef.current = floorObjects;
  const freezeTimerRef = useRef<any>(null);
  const holdersSpawnedRef = useRef(0);
  const nextHolderAtRef = useRef(60); // first holder spawns at 4:00 remaining (60s played)
  const superChestsSpawnedRef = useRef(0);
  const nextSuperChestAtRef = useRef(90); // first superchest at ~1:30 played
  const catChestsSpawnedRef = useRef(0);
  const nextCatChestAtRef = useRef(45); // first cat chest at ~45s played

  const isGameOver = gameState.status === 'gameover';

  // ── Creativity score (derived from stacked objects) ──
  const creativityPoints = useMemo(() => {
    if (stackedObjects.length < 3) return 0;

    const positions = stackedObjects.map(o => [o.position[0], o.position[2]] as [number, number]);

    // 1. XZ spread — reward spreading objects across the base
    let maxDist = 0;
    for (let i = 0; i < positions.length; i++) {
      for (let j = i + 1; j < positions.length; j++) {
        const d = Math.hypot(positions[i][0] - positions[j][0], positions[i][1] - positions[j][1]);
        maxDist = Math.max(maxDist, d);
      }
    }
    const spreadBonus = Math.min(200, Math.floor(maxDist * 15));

    // 2. Shape variety — reward using different object types
    const uniqueNames = new Set(stackedObjects.map(o => o.name));
    const varietyBonus = Math.min(150, (uniqueNames.size - 1) * 25);

    // 3. Multi-base detection — cluster objects by XZ proximity
    const clusters: number[][] = [];
    const assigned = new Set<number>();
    for (let i = 0; i < positions.length; i++) {
      if (assigned.has(i)) continue;
      const cluster = [i];
      assigned.add(i);
      for (let j = i + 1; j < positions.length; j++) {
        if (assigned.has(j)) continue;
        const near = cluster.some(k =>
          Math.hypot(positions[k][0] - positions[j][0], positions[k][1] - positions[j][1]) < 3
        );
        if (near) {
          cluster.push(j);
          assigned.add(j);
        }
      }
      clusters.push(cluster);
    }
    const multiBaseBonus = clusters.length >= 2 ? Math.min(200, (clusters.length - 1) * 75) : 0;

    return spreadBonus + varietyBonus + multiBaseBonus;
  }, [stackedObjects]);

  const creativityRef = useRef(0);
  creativityRef.current = creativityPoints;

  // ── Generate floor objects on mount ──
  useEffect(() => {
    if (initializedRef.current) return;
    initializedRef.current = true;

    setFloorObjects(generateFloorObjects(INITIAL_FLOOR_COUNT));
    setGameState(prev => ({ ...prev, status: 'playing' }));
    graceUntilRef.current = Date.now() + 5000;
  }, []);

  // ── 5-minute game countdown ──
  useEffect(() => {
    if (gameState.status === 'idle' || isGameOver) return;

    const interval = setInterval(() => {
      setTimeRemaining(prev => {
        if (prev <= 1) {
          if (!gameOverTriggeredRef.current) {
            gameOverTriggeredRef.current = true;
            audioService.playGameOver();
            // Capture tower screenshot — crop to center for a zoomed-in look
            try {
              const srcCanvas = document.querySelector('canvas');
              if (srcCanvas) {
                const sw = srcCanvas.width;
                const sh = srcCanvas.height;
                // Crop center 50% width, 70% height (shifted slightly up to focus on tower)
                const cropW = Math.round(sw * 0.5);
                const cropH = Math.round(sh * 0.7);
                const cropX = Math.round((sw - cropW) / 2);
                const cropY = Math.round((sh - cropH) / 2 - sh * 0.05); // shift up a bit
                const offscreen = document.createElement('canvas');
                offscreen.width = cropW;
                offscreen.height = cropH;
                const ctx = offscreen.getContext('2d');
                if (ctx) {
                  ctx.drawImage(srcCanvas, cropX, Math.max(0, cropY), cropW, cropH, 0, 0, cropW, cropH);
                  setScreenshotUrl(offscreen.toDataURL('image/png'));
                }
              }
            } catch (_e) { /* ignore capture errors */ }
            setGameState(gs => {
              const finalScore = gs.totalPoints + creativityRef.current + (peakHeightRef.current >= TOWERSPHERE_HEIGHT ? 500 : 0);
              // Send score to Devvit
              try {
                window.parent?.postMessage({
                  type: 'gameOver',
                  data: {
                    score: finalScore,
                    height: peakHeightRef.current,
                    objects: gs.objectCount,
                  },
                }, '*');
              } catch (_e) {
                // Not in Devvit context
              }
              return { ...gs, status: 'gameover' as const };
            });
          }
          return 0;
        }
        // Spawn support holders periodically (max 4 per game)
        const elapsed = GAME_DURATION - (prev - 1);
        if (holdersSpawnedRef.current < 4 && elapsed >= nextHolderAtRef.current) {
          holdersSpawnedRef.current++;
          nextHolderAtRef.current += 70; // ~every 70 seconds
          setFloorObjects(fo => {
            const existingPositions = fo.map(o => [o.floorPosition[0], o.floorPosition[2]] as [number, number]);
            return [...fo, generateHolderObject(existingPositions)];
          });
          setTipMessage('A SUPPORT HOLDER appeared! Use it to brace your tower from the sides!');
        }

        // Spawn superchest once per game
        if (superChestsSpawnedRef.current < 1 && elapsed >= nextSuperChestAtRef.current) {
          superChestsSpawnedRef.current++;
          setFloorObjects(fo => {
            const existingPositions = fo.map(o => [o.floorPosition[0], o.floorPosition[2]] as [number, number]);
            return [...fo, generateSuperChest(existingPositions)];
          });
          setTipMessage('\u2B50 A SUPER CHEST appeared! Open it for a massive boost! \u2B50');
        }

        // Spawn cat chests (max 2 per game)
        if (catChestsSpawnedRef.current < 2 && elapsed >= nextCatChestAtRef.current) {
          catChestsSpawnedRef.current++;
          nextCatChestAtRef.current += 100; // ~every 100 seconds
          setFloorObjects(fo => {
            const existingPositions = fo.map(o => [o.floorPosition[0], o.floorPosition[2]] as [number, number]);
            return [...fo, generateCatChest(existingPositions)];
          });
          setTipMessage('\u{1F43E} A mysterious CAT CHEST appeared! Dare to open it?');
        }

        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [gameState.status, isGameOver]);

  // ── Deactivate stability when stacked count drops below 2 ──
  useEffect(() => {
    if (stackedObjects.length < 2 && stabilityActiveRef.current) {
      stabilityActiveRef.current = false;
      stabilityStartRef.current = 0;
      hasAwardedStabilityRef.current = false;
    }
  }, [stackedObjects.length]);

  // ── Stability timer ──
  useEffect(() => {
    if (gameState.status !== 'playing' || stackedObjects.length < 2) return;

    const interval = setInterval(() => {
      if (!stabilityActiveRef.current || stabilityStartRef.current === 0) return;

      // ── Continuous vertical stacking guard ──
      const ys = Object.values(physicsState.bodyPositions);
      if (ys.length >= 2) {
        const minY = Math.min(...ys);
        const maxY = Math.max(...ys);
        if (maxY - minY < 1.0) {
          stabilityStartRef.current = Date.now();
          hasAwardedStabilityRef.current = false;
          setGameState(prev => ({ ...prev, stabilityTime: 0 }));
          return;
        }
      }

      const elapsed = Math.floor((Date.now() - stabilityStartRef.current) / 1000);

      setGameState(prev => {
        if (prev.status !== 'playing') return prev;

        let stabilityPoints = prev.stabilityPoints;
        if (elapsed >= STABILITY_TARGET && !hasAwardedStabilityRef.current) {
          hasAwardedStabilityRef.current = true;
          stabilityPoints += 150 * prev.objectCount;
          audioService.playFanfare();
        }

        const heightPoints = Math.floor(prev.height * 10);
        const totalPoints = prev.stackingPoints + heightPoints + stabilityPoints;

        return {
          ...prev,
          stabilityTime: elapsed,
          stabilityPoints,
          heightPoints,
          totalPoints,
        };
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [stackedObjects.length, gameState.status]);

  // ── Track peak height ──
  useEffect(() => {
    if (currentHeight > peakHeightRef.current) {
      peakHeightRef.current = currentHeight;
    }
  }, [currentHeight]);

  // ── Physics update callback ──
  const handlePhysicsUpdate = useCallback((height: number, _fallen: boolean, _settled: boolean) => {
    const roundedHeight = Math.round(height * 10) / 10;
    setCurrentHeight(roundedHeight);

    const now = Date.now();
    const pastGrace = now > graceUntilRef.current;

    // ─── Tower-wide crumble detection ───
    if (pastGrace && stackedObjectsRef.current.length > 1 && stabilityActiveRef.current) {
      if (roundedHeight > settledHeightRef.current) {
        settledHeightRef.current = roundedHeight;
      }

      if (settledHeightRef.current - roundedHeight > CRUMBLE_THRESHOLD) {
        audioService.playCrumble();
        settledHeightRef.current = roundedHeight;
        graceUntilRef.current = now + GRACE_PERIOD_MS;
        pendingDropCheckRef.current = false;

        if (roundedHeight < 2.0) {
          stabilityActiveRef.current = false;
          stabilityStartRef.current = 0;
        } else {
          stabilityStartRef.current = now;
        }
        hasAwardedStabilityRef.current = false;

        setGameState(prev => {
          if (prev.status === 'crumbling' || prev.status === 'gameover') return prev;
          return {
            ...prev,
            height: roundedHeight,
            isCrumbling: true,
            status: 'crumbling',
            stabilityTime: 0,
            stabilityPoints: Math.max(0, prev.stabilityPoints - 100),
            totalPoints: Math.max(0, prev.totalPoints - 100),
          };
        });
        setTipMessage('The tower crumbled! Careful where you place objects!');
        return;
      }
    }

    // ─── Post-drop height comparison ───
    if (pendingDropCheckRef.current && now > graceUntilRef.current + 2000) {
      pendingDropCheckRef.current = false;
      const grew = roundedHeight > preDropHeightRef.current;

      if (!grew && stabilityActiveRef.current) {
        stabilityStartRef.current = now;
        hasAwardedStabilityRef.current = false;
        setGameState(prev => ({ ...prev, stabilityTime: 0 }));
      }

      settledHeightRef.current = roundedHeight;
    }

    // ─── Impact detection (smoke + shake on landing) ───
    if (lastDroppedIdRef.current) {
      const droppedVel = physicsState.bodyVelocities[lastDroppedIdRef.current];
      const droppedPos = physicsState.bodyPositions3D[lastDroppedIdRef.current];

      if (droppedVel !== undefined) {
        // Phase 1: wait until the object is actually falling
        if (!lastDroppedWasFallingRef.current && droppedVel > 2) {
          lastDroppedWasFallingRef.current = true;
        }
        // Phase 2: once it was falling fast, detect when it suddenly slows (impact)
        if (lastDroppedWasFallingRef.current && droppedVel < 1.0 && droppedPos) {
          // All impact effects fire together: smoke, shake, sound
          setDropEffect({ position: [droppedPos[0], droppedPos[1], droppedPos[2]], key: Date.now() });
          setDropShaking(true);
          setTimeout(() => setDropShaking(false), 300);
          audioService.playBoing();
          // Clear tracking
          lastDroppedIdRef.current = null;
          lastDroppedWasFallingRef.current = false;
        }
      }
    }

    setGameState(prev => {
      if (prev.status === 'gameover') return prev;
      return { ...prev, height: roundedHeight };
    });
  }, []);

  // ── Auto-recover from crumbling ──
  useEffect(() => {
    if (gameState.isCrumbling && !isGameOver) {
      crumbleTimeoutRef.current = setTimeout(() => {
        setGameState(prev => ({
          ...prev,
          isCrumbling: false,
          status: prev.status === 'gameover' ? 'gameover' : 'playing',
        }));
        if (stabilityActiveRef.current) {
          stabilityStartRef.current = Date.now();
          hasAwardedStabilityRef.current = false;
        }
      }, 3500);
    }
    return () => {
      if (crumbleTimeoutRef.current) clearTimeout(crumbleTimeoutRef.current);
    };
  }, [gameState.isCrumbling, isGameOver]);

  // ── Chest opening logic ──
  const openChest = useCallback((chest: FloorObject) => {
    const isGold = chest.chestType === 'gold';

    // Visual + sound
    setChestOpenEffect({ position: chest.floorPosition, type: chest.chestType!, key: Date.now() });
    setDropShaking(true);
    setTimeout(() => setDropShaking(false), 400);

    if (chest.chestType === 'cat') {
      audioService.playCatMeow();
      setTipMessage('\u{1F63C} CAT ATTACK! A mischievous cat is loose!');
      setActiveEffect({ type: 'cat_attack', label: '\u{1F431} MEOW!', expiresAt: Date.now() + 4000 });
      setCatAttackActive(true);

      // Replenish a regular object
      setFloorObjects(prev => {
        const existingPositions = prev.map(o => [o.floorPosition[0], o.floorPosition[2]] as [number, number]);
        const newObj = generateSingleFloorObject(existingPositions);
        return [...prev, newObj];
      });
      return;
    }

    if (chest.chestType === 'super') {
      audioService.playSuperChest();
      setTipMessage('\u2B50 SUPER CHEST: The magic watering can grows your tower! \u2B50');
      setActiveEffect({ type: 'auto_stack', label: '\u{1F4A7} GROWING!', expiresAt: Date.now() + 5000 });
      setWateringCanActive(true);

      // Replenish a regular object to replace the chest
      setFloorObjects(prev => {
        const existingPositions = prev.map(o => [o.floorPosition[0], o.floorPosition[2]] as [number, number]);
        const newObj = generateSingleFloorObject(existingPositions);
        return [...prev, newObj];
      });
      return;
    }

    if (isGold) {
      audioService.playChestGold();
      const effect: GoldEffect = chest.goldEffect || 'bonus_points';

      switch (effect) {
        case 'bonus_points':
          setGameState(prev => ({
            ...prev,
            stackingPoints: prev.stackingPoints + 200,
            totalPoints: prev.totalPoints + 200,
          }));
          setTipMessage('Gold Chest: +200 BONUS POINTS!');
          setActiveEffect({ type: 'bonus_points', label: '+200 PTS', expiresAt: Date.now() + 3000 });
          break;

        case 'time_bonus':
          setTimeRemaining(prev => prev + 30);
          setTipMessage('Gold Chest: +30 SECONDS added to the clock!');
          setActiveEffect({ type: 'time_bonus', label: '+30 SEC', expiresAt: Date.now() + 3000 });
          break;

        case 'freeze':
          freezeAllBodies();
          audioService.playFreeze();
          setTipMessage('Gold Chest: TOWER FROZEN for 35 seconds! Build freely!');
          setActiveEffect({ type: 'freeze', label: 'FROZEN', expiresAt: Date.now() + 35000 });
          if (freezeTimerRef.current) clearTimeout(freezeTimerRef.current);
          freezeTimerRef.current = setTimeout(() => {
            unfreezeAllBodies();
            setActiveEffect(null);
            setTipMessage('Tower unfrozen! Be careful!');
          }, 35000);
          break;

        case 'auto_stack': {
          audioService.playAutoStack();
          // Build a stable pre-made tower section: 4-5 uniform blocks in a pyramid-like arrangement
          // Bottom layer: 2x2 blocks, top layer: 1 block centered
          const baseHeight = currentHeightRef.current + 1;
          const blockSize = 1.4;
          const blockParts = [
            { type: 'box' as const, args: [blockSize, blockSize, blockSize], position: [0, blockSize / 2, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], color: '#fbbf24' },
          ];

          // Positions: 2x2 base + 1 on top
          const arrangements: [number, number, number][] = [
            [-blockSize * 0.52, baseHeight, -blockSize * 0.52],
            [blockSize * 0.52, baseHeight, -blockSize * 0.52],
            [-blockSize * 0.52, baseHeight, blockSize * 0.52],
            [blockSize * 0.52, baseHeight, blockSize * 0.52],
            [0, baseHeight + blockSize * 1.05, 0], // centered on top
          ];

          // Pick random floor positions as visual start points for the fly-in
          const flyFromPositions: [number, number, number][] = [
            [-15, 0, -12], [14, 0, -10], [-12, 0, 13], [13, 0, 11], [0, 0, -16],
          ];

          const items: FlyingItem[] = arrangements.map((endPos, i) => ({
            id: `autostack-${Date.now()}-${i}`,
            parts: blockParts.map(p => ({ ...p, color: ['#fbbf24', '#f59e0b', '#d97706', '#b45309', '#fcd34d'][i] })),
            startPos: flyFromPositions[i],
            endPos,
          }));

          setFlyingItems(items);
          setTipMessage('Gold Chest: AUTO-STACK! A ready-made tower section incoming!');
          setActiveEffect({ type: 'auto_stack', label: 'AUTO-STACK', expiresAt: Date.now() + 3000 });
          break;
        }
      }
    } else {
      // Red chest
      audioService.playChestRed();
      const effects: RedEffect[] = ['explosion', 'explosion', 'explosion', 'time_penalty']; // 75% explosion, 25% time loss
      const effect = effects[Math.floor(Math.random() * effects.length)];

      switch (effect) {
        case 'explosion':
          setTipMessage('Red Chest: EXPLOSION! Your tower is under attack!');
          setActiveEffect({ type: 'explosion', label: 'BOOM!', expiresAt: Date.now() + 3000 });
          // Apply explosion from center of tower
          setTimeout(() => {
            applyExplosion([0, currentHeightRef.current / 2, 0], 15);
          }, 200);
          break;

        case 'time_penalty':
          setTimeRemaining(prev => Math.max(10, prev - 30));
          setTipMessage('Red Chest: -30 SECONDS lost from the clock!');
          setActiveEffect({ type: 'time_penalty', label: '-30 SEC', expiresAt: Date.now() + 3000 });
          break;
      }
    }

    // Replenish a regular object to replace the chest
    setFloorObjects(prev => {
      const existingPositions = prev.map(o => [o.floorPosition[0], o.floorPosition[2]] as [number, number]);
      const newObj = generateSingleFloorObject(existingPositions);
      return [...prev, newObj];
    });
  }, []);

  // ── Auto-stack flying animation complete ──
  const handleFlyingComplete = useCallback(() => {
    const items = [...flyingItems];
    setFlyingItems([]);

    // Convert flying items into stacked objects
    const newStackedObjs: StackerObject[] = items.map(item => ({
      id: item.id,
      name: 'Auto-Stack Block',
      parts: item.parts,
      mass: 1,
      position: item.endPos,
    }));

    setStackedObjects(prev => [...prev, ...newStackedObjs]);
    setGameState(gs => ({
      ...gs,
      stackingPoints: gs.stackingPoints + newStackedObjs.length * 25,
      objectCount: gs.objectCount + newStackedObjs.length,
      totalPoints: gs.totalPoints + newStackedObjs.length * 25,
    }));

    graceUntilRef.current = Date.now() + GRACE_PERIOD_MS + 2000; // extra grace for the auto-stacked section to settle
    setTipMessage('Auto-stack complete! Build on top of it!');
  }, [flyingItems]);

  // ── Watering can animation complete — grow 6 immovable foundation blocks ──
  const handleWateringCanComplete = useCallback(() => {
    setWateringCanActive(false);

    // All 6 blocks appear at once as a solid, immovable platform.
    // mass=0 in cannon-es means static body — they cannot be pushed,
    // knocked over, or affected by anything. The ultimate foundation.
    const W = 2.8, H = 1.8, D = 2.8;
    const COLORS = ['#4ade80', '#22c55e', '#16a34a', '#86efac', '#34d399', '#a7f3d0'];
    const colOffsets = [-(W * 0.98), 0, W * 0.98];
    const rowOffsets = [-(D * 0.49), D * 0.49];

    const positions: [number, number, number][] = [];
    for (const rz of rowOffsets) {
      for (const cx of colOffsets) {
        positions.push([cx, H / 2, rz]);
      }
    }

    const newBlocks: StackerObject[] = positions.map((pos, i) => ({
      id: `watercan-${Date.now()}-${i}`,
      name: 'Foundation Block',
      parts: [{
        type: 'box' as const,
        args: [W, H, D],
        position: [0, H / 2, 0] as [number, number, number],
        rotation: [0, 0, 0] as [number, number, number],
        color: COLORS[i],
      }],
      mass: 0, // static body — completely immovable, the perfect foundation
      position: pos,
    }));

    setStackedObjects(prev => [...prev, ...newBlocks]);
    setGameState(gs => ({
      ...gs,
      stackingPoints: gs.stackingPoints + 200,
      objectCount: gs.objectCount + 6,
      totalPoints: gs.totalPoints + 200,
    }));
    // Very long grace — nothing should crumble from this, it's pure support
    graceUntilRef.current = Date.now() + GRACE_PERIOD_MS + 10000;
    setTipMessage('An unbreakable foundation has grown! Build on top of it!');
  }, []);

  // ── Cat attack complete ──
  const handleCatAttackComplete = useCallback(() => {
    setCatAttackActive(false);
  }, []);

  // ── Plane crashed into the tower ──
  const handlePlaneCrash = useCallback(() => {
    if (isGameOver) return;
    audioService.playCrumble();
    setTipMessage('\u{2708}\u{FE0F} PLANE CRASH! The plane flew into your tower!');
    setActiveEffect({ type: 'explosion', label: 'PLANE CRASH!', expiresAt: Date.now() + 3500 });
    setGameState(prev => ({ ...prev, isCrumbling: true, status: 'crumbling' }));
    setDropShaking(true);
    setTimeout(() => setDropShaking(false), 600);
    setTimeout(() => {
      applyExplosion([0, currentHeightRef.current / 2, 0], 20);
    }, 200);
    // Reset crumbling after a short delay
    setTimeout(() => {
      setGameState(prev => prev.isCrumbling ? { ...prev, isCrumbling: false, status: 'playing' } : prev);
    }, 3500);
  }, [isGameOver]);

  // ── Clear expired active effects ──
  useEffect(() => {
    if (!activeEffect || activeEffect.type === 'freeze') return; // freeze has its own timer
    if (activeEffect.expiresAt <= 0) return;
    const timeout = setTimeout(() => setActiveEffect(null), activeEffect.expiresAt - Date.now());
    return () => clearTimeout(timeout);
  }, [activeEffect]);

  // ── Pick up floor object ──
  const handlePickUp = useCallback((objectId: string) => {
    if (heldObjectRef.current || isGameOver) return;

    const obj = floorObjectsRef.current.find(o => o.id === objectId);
    if (!obj) return;

    // Chests — open instead of picking up
    if (obj.isChest && (obj.chestType === 'gold' || obj.chestType === 'red' || obj.chestType === 'super' || obj.chestType === 'cat')) {
      setFloorObjects(prev => prev.filter(o => o.id !== objectId));
      openChest(obj);
      if (!musicOn && !musicUserMutedRef.current) { audioService.startMusic(); setMusicOn(true); }
      return;
    }

    // Normal pickup (holders are picked up just like any other shape)
    setFloorObjects(prev => prev.filter(o => o.id !== objectId));
    setHeldObject(obj);
    setTipMessage(obj.isHolder
      ? `Holding: ${obj.name} — Place it, then hover to rotate!`
      : `Holding: ${obj.name} — Move over tower & tap to place, or quick-tap to drop`);
    audioService.playPickup();
    if (!musicOn && !musicUserMutedRef.current) { audioService.startMusic(); setMusicOn(true); }
  }, [isGameOver, musicOn, openChest]);

  // ── Pick up a stacked (physics) object ──
  const handlePickUpStacked = useCallback((objectId: string) => {
    if (heldObjectRef.current || isGameOver) return;

    setStackedObjects(prev => {
      const obj = prev.find(o => o.id === objectId);
      if (!obj) return prev;

      const held: FloorObject = {
        id: obj.id,
        name: obj.name,
        parts: obj.parts,
        floorPosition: [0, 0, 0],
        floorRotation: 0,
        isHolder: obj.isHolder,
      };
      setHeldObject(held);
      setTipMessage(`Picked up: ${obj.name} — Tap to place!`);
      audioService.playPickup();

      setGameState(gs => ({
        ...gs,
        objectCount: Math.max(0, gs.objectCount - 1),
      }));

      if (!musicOn && !musicUserMutedRef.current) {
        audioService.startMusic();
        setMusicOn(true);
      }

      return prev.filter(o => o.id !== objectId);
    });
  }, [isGameOver, musicOn]);

  // ── Drop held object ──
  const handleDrop = useCallback((position: [number, number, number]) => {
    if (!heldObjectRef.current) return;

    const held = heldObjectRef.current;
    const newObj: StackerObject = {
      id: held.id,
      name: held.name,
      parts: held.parts,
      mass: held.isHolder ? 8 : 1, // holders are heavy solid supports
      position,
      isHolder: held.isHolder,
    };

    setStackedObjects(prev => [...prev, newObj]);
    setHeldObject(null);

    setGameState(prev => ({
      ...prev,
      stackingPoints: prev.stackingPoints + 25,
      objectCount: prev.objectCount + 1,
      totalPoints: prev.totalPoints + 25,
    }));

    // Replenish a floor object
    setFloorObjects(prev => {
      const existingPositions = prev.map(o => [o.floorPosition[0], o.floorPosition[2]] as [number, number]);
      const newFloorObj = generateSingleFloorObject(existingPositions);
      return [...prev, newFloorObj];
    });

    // Track this object for impact detection (smoke + shake happen on landing)
    lastDroppedIdRef.current = held.id;
    lastDroppedWasFallingRef.current = false; // will flip to true once falling fast

    // Record the tower height BEFORE this drop
    preDropHeightRef.current = currentHeightRef.current;
    pendingDropCheckRef.current = true;

    // Extend grace period
    graceUntilRef.current = Date.now() + GRACE_PERIOD_MS;

    const newCount = stackedObjectsRef.current.length + 1;
    if (newCount >= 2 && !stabilityActiveRef.current) {
      stabilityActiveRef.current = true;
      stabilityStartRef.current = Date.now();
      hasAwardedStabilityRef.current = false;
    }

    setTipMessage('Placed! Keep stacking for height & stability bonuses!');
  }, []);

  // ── Cancel pickup ──
  const handleCancelPickup = useCallback(() => {
    if (!heldObjectRef.current) return;
    const held = heldObjectRef.current;
    setFloorObjects(prev => [...prev, held]);
    setHeldObject(null);
    setTipMessage('Cancelled. Tap any object to pick it up!');
  }, []);

  // ── Keyboard: Escape to cancel ──
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleCancelPickup();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleCancelPickup]);

  // ── Right-click to cancel ──
  useEffect(() => {
    const handleContextMenu = (e: MouseEvent) => {
      if (heldObjectRef.current) {
        e.preventDefault();
        handleCancelPickup();
      }
    };
    window.addEventListener('contextmenu', handleContextMenu);
    return () => window.removeEventListener('contextmenu', handleContextMenu);
  }, [handleCancelPickup]);

  // ── Devvit: notify ready on mount + listen for responses ──
  useEffect(() => {
    try {
      window.parent?.postMessage({ type: 'webViewReady' }, '*');
    } catch (_e) {
      // Not in Devvit context
    }

    const onMessage = (ev: MessageEvent) => {
      if (ev.data?.type !== 'devvit-message') return;
      const msg = ev.data?.data?.message;
      if (!msg) return;

      if (msg.type === 'initialData') {
        setCommunityData(prev => ({
          username: msg.data.username,
          personalBest: msg.data.highScore,
          streak: msg.data.streak,
          rank: msg.data.rank,
          newHighScore: false,
          postLeaderboard: prev?.postLeaderboard ?? [],
          globalLeaderboard: prev?.globalLeaderboard ?? [],
          dailyLeaderboard: prev?.dailyLeaderboard ?? [],
        }));
      }

      if (msg.type === 'gameOverResult') {
        setCommunityData(prev => ({
          username: prev?.username ?? 'anonymous',
          personalBest: msg.data.personalBest,
          streak: msg.data.streak,
          rank: msg.data.rank,
          newHighScore: msg.data.newHighScore,
          postLeaderboard: msg.data.postLeaderboard,
          globalLeaderboard: msg.data.globalLeaderboard,
          dailyLeaderboard: msg.data.dailyLeaderboard ?? [],
        }));
      }
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  // ── Reset game ──
  const resetGame = () => {
    clearStore();
    setStackedObjects([]);
    setHeldObject(null);
    setCurrentHeight(0);
    settledHeightRef.current = 0;
    peakHeightRef.current = 0;
    gameOverTriggeredRef.current = false;
    stabilityActiveRef.current = false;
    stabilityStartRef.current = 0;
    hasAwardedStabilityRef.current = false;
    pendingDropCheckRef.current = false;
    preDropHeightRef.current = 0;
    lastDroppedIdRef.current = null;
    lastDroppedWasFallingRef.current = false;
    setDropEffect(null);
    setScreenshotUrl(null);
    setActiveEffect(null);
    setFlyingItems([]);
    setChestOpenEffect(null);
    if (freezeTimerRef.current) { clearTimeout(freezeTimerRef.current); freezeTimerRef.current = null; }
    try { unfreezeAllBodies(); } catch (_) {}
    holdersSpawnedRef.current = 0;
    nextHolderAtRef.current = 60;
    superChestsSpawnedRef.current = 0;
    nextSuperChestAtRef.current = 90;
    setWateringCanActive(false);
    setTimeRemaining(GAME_DURATION);

    setGameState({
      height: 0,
      stabilityTime: 0,
      totalPoints: 0,
      stackingPoints: 0,
      heightPoints: 0,
      stabilityPoints: 0,
      isCrumbling: false,
      status: 'idle',
      objectCount: 0,
    });

    setTimeout(() => {
      setFloorObjects(generateFloorObjects(INITIAL_FLOOR_COUNT));
      setGameState(prev => ({ ...prev, status: 'playing' }));
      graceUntilRef.current = Date.now() + 5000;
      setTipMessage('Fresh start! Tap any object to begin stacking!');
    }, 200);

    audioService.playDing();
  };

  // ── Formatting helpers ──
  const formatTime = (seconds: number) => {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  const stabilityPercent = stabilityActiveRef.current
    ? Math.min(100, (gameState.stabilityTime / STABILITY_TARGET) * 100)
    : 0;
  const isStable = stabilityActiveRef.current && gameState.stabilityTime >= STABILITY_TARGET;
  const timeUrgent = timeRemaining <= 60;
  const pierceBonus = peakHeightRef.current >= TOWERSPHERE_HEIGHT ? 500 : 0;
  const displayTotal = gameState.totalPoints + creativityPoints;

  return (
    <div className={`relative w-screen h-screen ${dropShaking ? 'drop-shake' : ''}`}>
      <GameScene
        floorObjects={floorObjects}
        stackedObjects={stackedObjects}
        heldObject={heldObject}
        onPickUp={handlePickUp}
        onPickUpStacked={handlePickUpStacked}
        onDrop={handleDrop}
        crumbleEffect={gameState.isCrumbling}
        onPhysicsUpdate={handlePhysicsUpdate}
        currentHeight={currentHeight}
        dropEffect={dropEffect}
        flyingItems={flyingItems.length > 0 ? flyingItems : undefined}
        onFlyingComplete={handleFlyingComplete}
        activeEffect={activeEffect}
        chestOpenEffect={chestOpenEffect}
          wateringCanActive={wateringCanActive}
          onWateringCanComplete={handleWateringCanComplete}
          catAttackActive={catAttackActive}
          onCatAttackComplete={handleCatAttackComplete}
          onPlaneCrash={handlePlaneCrash}
      />

      {/* ══════════ TIMER — Top Center ══════════ */}
      <div className="absolute top-2 sm:top-4 left-1/2 -translate-x-1/2 pointer-events-none select-none z-10">
        <div className={`ps2-dialog ps2-dialog-animated px-3 py-1.5 sm:px-6 sm:py-3 text-center ${timeUrgent ? 'border-red-500' : ''}`}>
          <div className="retro-text text-[6px] sm:text-[7px] text-orange-300 mb-0.5">{'\u2605'} DAILY CHALLENGE {'\u2022'} {dailyLabel()} {'\u2605'}</div>
          <div className={`retro-text text-base sm:text-2xl font-black ${timeUrgent ? 'text-red-400 timer-glow' : 'text-white'}`}>
            {formatTime(timeRemaining)}
          </div>
        </div>
        {/* Active effect indicator */}
        {activeEffect && (
          <div className={`mt-1 ps2-dialog px-3 py-1 text-center animate-pulse ${
            activeEffect.type === 'freeze' ? 'border-cyan-400' :
            activeEffect.type === 'explosion' || activeEffect.type === 'time_penalty' ? 'border-red-400' :
            'border-yellow-400'
          }`}>
            <div className={`retro-text text-[8px] sm:text-[10px] font-black ${
              activeEffect.type === 'freeze' ? 'text-cyan-300' :
              activeEffect.type === 'explosion' || activeEffect.type === 'time_penalty' ? 'text-red-300' :
              'text-yellow-300'
            }`}>
              {activeEffect.label}
            </div>
          </div>
        )}
      </div>

      {/* ══════════ HUD — Top Left: Stats ══════════ */}
      <div className="absolute top-2 sm:top-4 left-1 sm:left-4 pointer-events-none select-none">
        <div className="ps2-dialog ps2-dialog-animated p-1.5 sm:p-4 text-white space-y-1 sm:space-y-2 min-w-0 sm:min-w-[220px]">
          <div className="retro-text text-[7px] sm:text-[10px] text-yellow-300 border-b border-yellow-300/30 pb-0.5 sm:pb-1 tracking-wider">
            TOWER STATS
          </div>

          <div className="flex justify-between items-center">
            <span className="text-[10px] sm:text-sm text-gray-400">TOWER</span>
            <span className="text-pink-400 font-black text-sm sm:text-lg">{gameState.height.toFixed(1)}m</span>
          </div>
          <div className="flex justify-between items-center">
            <span className="text-[10px] sm:text-sm text-gray-400">STACKED</span>
            <span className="text-purple-400 font-black text-sm sm:text-lg">{gameState.objectCount}</span>
          </div>

          {/* Stability */}
          <div className="pt-0.5 sm:pt-1">
            <div className="flex justify-between items-center mb-0.5 sm:mb-1">
              <span className="text-[10px] sm:text-sm text-gray-400">STABLE</span>
              <span className={`font-black text-sm sm:text-lg ${isStable ? 'text-green-400 timer-glow' : 'text-cyan-400'}`}>
                {stabilityActiveRef.current ? `${gameState.stabilityTime}s` : '--'} {isStable ? '\u2605' : ''}
              </span>
            </div>
            <div className="w-full h-1.5 sm:h-2.5 bg-black/50 rounded-full overflow-hidden border border-purple-500/30">
              <div
                className={`h-full rounded-full transition-all duration-700 ${
                  isStable ? 'bg-green-400 shadow-[0_0_10px_#00ff00]' : 'bg-gradient-to-r from-cyan-500 to-pink-500'
                }`}
                style={{ width: `${stabilityPercent}%` }}
              />
            </div>
            {!stabilityActiveRef.current && (
              <div className="retro-text text-[6px] sm:text-[7px] text-cyan-300/50 mt-0.5">STACK 2 TO START</div>
            )}
            {stabilityActiveRef.current && !isStable && (
              <div className="retro-text text-[6px] sm:text-[7px] text-cyan-300/50 mt-0.5">SURVIVE 10s FOR BONUS</div>
            )}
            {isStable && (
              <div className="retro-text text-[6px] sm:text-[7px] text-green-300 animate-pulse mt-0.5">{'\u2605'} STABLE BONUS {'\u2605'}</div>
            )}
          </div>
        </div>
      </div>

      {/* ══════════ HUD — Top Right: Score ══════════ */}
      <div className="absolute top-2 sm:top-4 right-1 sm:right-4 pointer-events-none select-none">
        <div className="ps2-dialog ps2-dialog-animated p-1.5 sm:p-4 text-white space-y-0.5 sm:space-y-1.5 min-w-0 sm:min-w-[180px]">
          <div className="retro-text text-[7px] sm:text-[10px] text-pink-300 border-b border-pink-300/30 pb-0.5 sm:pb-1 tracking-wider">
            SCORE
          </div>
          <div className="flex justify-between items-center text-[10px] sm:text-sm">
            <span className="text-gray-400">Stack</span>
            <span className="text-pink-400 font-bold">{gameState.stackingPoints}</span>
          </div>
          <div className="flex justify-between items-center text-[10px] sm:text-sm">
            <span className="text-gray-400">Height</span>
            <span className="text-cyan-400 font-bold">{gameState.heightPoints}</span>
          </div>
          <div className="flex justify-between items-center text-[10px] sm:text-sm">
            <span className="text-gray-400">Stable</span>
            <span className="text-green-400 font-bold">{gameState.stabilityPoints}</span>
          </div>
          {creativityPoints > 0 && (
            <div className="flex justify-between items-center text-[10px] sm:text-sm">
              <span className="text-orange-300">Creative</span>
              <span className="text-orange-400 font-bold">{creativityPoints}</span>
            </div>
          )}
          <div className="border-t border-white/20 pt-0.5 sm:pt-1.5 flex justify-between items-center">
            <span className="retro-text text-[7px] sm:text-[9px] text-yellow-300">TOTAL</span>
            <span className="text-yellow-300 font-black text-base sm:text-xl">{displayTotal}</span>
          </div>
        </div>

        <div className="flex gap-1 sm:gap-2 mt-1 sm:mt-2 pointer-events-auto">
          <button
            onClick={() => { const on = audioService.toggleMusic(); setMusicOn(on); musicUserMutedRef.current = !on; }}
            className="ps2-dialog flex-1 px-2 py-1 sm:px-3 sm:py-2 text-white font-bold hover:bg-purple-900/50 transition-all border-b-2 sm:border-b-4 border-purple-900/50 active:border-b-0 active:translate-y-1 retro-text text-[7px] sm:text-[8px] text-center cursor-pointer"
          >
            {musicOn ? '\u266A ON' : '\u266A OFF'}
          </button>
          <button
            onClick={resetGame}
            className="ps2-dialog flex-1 px-2 py-1 sm:px-3 sm:py-2 text-white font-bold hover:bg-red-900/50 transition-all border-b-2 sm:border-b-4 border-red-900/50 active:border-b-0 active:translate-y-1 retro-text text-[7px] sm:text-[8px] text-center cursor-pointer"
          >
            RESET
          </button>
        </div>
      </div>

      {/* ══════════ Bottom: Tip Message ══════════ */}
      {!isGameOver && (
        <div className="absolute bottom-2 sm:bottom-5 left-1/2 -translate-x-1/2 w-[94%] max-w-xl select-none float-in z-10">
          <div className="ps2-dialog p-2 sm:p-4 text-white relative flex items-center gap-2 sm:gap-4 pointer-events-none">
            <div className={`w-7 h-7 sm:w-12 sm:h-12 rounded-lg flex-shrink-0 border-2 border-white/70 flex items-center justify-center shadow-[0_0_12px_rgba(255,0,255,0.5)] ${
              heldObject
                ? 'bg-gradient-to-br from-cyan-500 to-purple-800'
                : 'bg-gradient-to-br from-pink-500 to-purple-800'
            }`}>
              <span className="text-sm sm:text-xl animate-bounce">{heldObject ? '\u270B' : '\u261D'}</span>
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-pink-300 font-bold mb-0.5 retro-text text-[6px] sm:text-[8px] tracking-widest">
                {heldObject ? 'HOLDING OBJECT' : 'TOWER ADVISOR'}
              </div>
              <div className="text-[10px] sm:text-sm leading-snug font-bold">{tipMessage}</div>
            </div>
            {/* Cancel button — when holding an object */}
            {heldObject && (
              <button
                onClick={handleCancelPickup}
                className="pointer-events-auto flex-shrink-0 bg-red-700/80 hover:bg-red-600 text-white font-bold px-2 py-1 sm:px-4 sm:py-2 rounded-lg border-b-2 sm:border-b-4 border-black/40 active:border-b-0 active:translate-y-1 transition-all retro-text text-[7px] sm:text-[8px]"
              >
                PUT BACK
              </button>
            )}
          </div>
        </div>
      )}

      {/* ══════════ GAME OVER SCREEN ══════════ */}
      {isGameOver && (
        <div className="absolute inset-0 flex items-center justify-center z-50 bg-black/70 backdrop-blur-md overflow-y-auto">
          <div className="ps2-dialog w-full max-w-lg p-4 sm:p-8 m-2 sm:m-4 relative float-in text-center">
            {/* Corner jewels */}
            <div className="absolute -top-2 -left-2 sm:-top-3 sm:-left-3 w-6 h-6 sm:w-10 sm:h-10 bg-yellow-400 rotate-45 border-2 border-white shadow-[0_0_15px_rgba(255,255,0,0.6)]" />
            <div className="absolute -top-2 -right-2 sm:-top-3 sm:-right-3 w-6 h-6 sm:w-10 sm:h-10 bg-yellow-400 rotate-45 border-2 border-white shadow-[0_0_15px_rgba(255,255,0,0.6)]" />
            <div className="absolute -bottom-2 -left-2 sm:-bottom-3 sm:-left-3 w-6 h-6 sm:w-10 sm:h-10 bg-pink-500 rotate-45 border-2 border-white shadow-[0_0_15px_rgba(255,0,255,0.6)]" />
            <div className="absolute -bottom-2 -right-2 sm:-bottom-3 sm:-right-3 w-6 h-6 sm:w-10 sm:h-10 bg-pink-500 rotate-45 border-2 border-white shadow-[0_0_15px_rgba(255,0,255,0.6)]" />

            <div className="retro-text text-yellow-300 text-lg sm:text-xl mb-1">TIME'S UP!</div>
            {communityData?.newHighScore && (
              <div className="retro-text text-green-400 text-[10px] sm:text-xs mb-2 animate-pulse">{'\u2605'} NEW PERSONAL BEST {'\u2605'}</div>
            )}
            <div className="retro-text text-pink-400 text-[8px] sm:text-[10px] mb-4 sm:mb-6">HOW HIGH CAN YOU GO?</div>

            {/* ── Score summary ── */}
            <div className="ps2-dialog p-3 sm:p-4 mb-3 sm:mb-4">
              <div className="retro-text text-[8px] sm:text-[10px] text-yellow-300 mb-2">FINAL SCORE</div>
              <div className="retro-text text-yellow-300 text-2xl sm:text-4xl font-black">
                {displayTotal + pierceBonus}
              </div>
            </div>

            {/* ── Stats grid ── */}
            <div className="grid grid-cols-2 gap-1.5 sm:gap-2 mb-3 sm:mb-4 text-left">
              <div className="ps2-dialog p-2 sm:p-2.5 flex justify-between items-center">
                <span className="text-gray-400 text-[10px] sm:text-xs">Height</span>
                <span className="text-pink-400 font-black text-sm sm:text-base">{peakHeightRef.current.toFixed(1)}m</span>
              </div>
              <div className="ps2-dialog p-2 sm:p-2.5 flex justify-between items-center">
                <span className="text-gray-400 text-[10px] sm:text-xs">Objects</span>
                <span className="text-purple-400 font-black text-sm sm:text-base">{gameState.objectCount}</span>
              </div>
              <div className="ps2-dialog p-2 sm:p-2.5 flex justify-between items-center">
                <span className="text-gray-400 text-[10px] sm:text-xs">Stacking</span>
                <span className="text-pink-400 font-bold text-sm sm:text-base">{gameState.stackingPoints}</span>
              </div>
              <div className="ps2-dialog p-2 sm:p-2.5 flex justify-between items-center">
                <span className="text-gray-400 text-[10px] sm:text-xs">Stability</span>
                <span className="text-green-400 font-bold text-sm sm:text-base">{gameState.stabilityPoints}</span>
              </div>
              {creativityPoints > 0 && (
                <div className="ps2-dialog p-2 sm:p-2.5 col-span-2 flex justify-between items-center border-orange-400">
                  <span className="text-orange-300 font-bold text-[10px] sm:text-xs">{'\u2605'} Creativity</span>
                  <span className="text-orange-400 font-black text-sm sm:text-base">+{creativityPoints}</span>
                </div>
              )}
              {pierceBonus > 0 && (
                <div className="ps2-dialog p-2 sm:p-2.5 col-span-2 flex justify-between items-center border-cyan-400">
                  <span className="text-cyan-300 font-bold text-[10px] sm:text-xs">{'\u2605'} Towersphere Pierced</span>
                  <span className="text-cyan-400 font-black text-sm sm:text-base">+{pierceBonus}</span>
                </div>
              )}
            </div>

            {/* ── Community stats row ── */}
            {communityData && (
              <div className="flex gap-1.5 sm:gap-2 mb-3 sm:mb-4">
                <div className="ps2-dialog p-2 sm:p-2.5 flex-1 text-center">
                  <div className="retro-text text-[6px] sm:text-[7px] text-gray-400 mb-0.5 sm:mb-1">BEST</div>
                  <div className="text-yellow-300 font-black text-base sm:text-lg">{communityData.personalBest}</div>
                </div>
                <div className="ps2-dialog p-2 sm:p-2.5 flex-1 text-center">
                  <div className="retro-text text-[6px] sm:text-[7px] text-gray-400 mb-0.5 sm:mb-1">STREAK</div>
                  <div className="text-pink-400 font-black text-base sm:text-lg">{communityData.streak}d</div>
                </div>
                {communityData.rank > 0 && (
                  <div className="ps2-dialog p-2 sm:p-2.5 flex-1 text-center">
                    <div className="retro-text text-[6px] sm:text-[7px] text-gray-400 mb-0.5 sm:mb-1">RANK</div>
                    <div className="text-cyan-400 font-black text-base sm:text-lg">#{communityData.rank}</div>
                  </div>
                )}
              </div>
            )}

            {/* ── Leaderboard ── */}
            {communityData && (communityData.postLeaderboard.length > 0 || communityData.globalLeaderboard.length > 0 || communityData.dailyLeaderboard.length > 0) && (
              <div className="mb-4 sm:mb-5">
                <div className="flex gap-1 mb-2">
                  <button
                    onClick={() => setLeaderboardTab('daily')}
                    className={`flex-1 py-1 sm:py-1.5 rounded retro-text text-[6px] sm:text-[7px] transition-all cursor-pointer ${
                      leaderboardTab === 'daily'
                        ? 'bg-yellow-600/60 text-white'
                        : 'bg-black/30 text-gray-500 hover:text-gray-300'
                    }`}
                  >
                    TODAY
                  </button>
                  <button
                    onClick={() => setLeaderboardTab('post')}
                    className={`flex-1 py-1 sm:py-1.5 rounded retro-text text-[6px] sm:text-[7px] transition-all cursor-pointer ${
                      leaderboardTab === 'post'
                        ? 'bg-pink-600/60 text-white'
                        : 'bg-black/30 text-gray-500 hover:text-gray-300'
                    }`}
                  >
                    THIS POST
                  </button>
                  <button
                    onClick={() => setLeaderboardTab('global')}
                    className={`flex-1 py-1 sm:py-1.5 rounded retro-text text-[6px] sm:text-[7px] transition-all cursor-pointer ${
                      leaderboardTab === 'global'
                        ? 'bg-cyan-600/60 text-white'
                        : 'bg-black/30 text-gray-500 hover:text-gray-300'
                    }`}
                  >
                    ALL-TIME
                  </button>
                </div>
                <div className="ps2-dialog p-2 sm:p-3 max-h-32 sm:max-h-40 overflow-y-auto">
                  {(leaderboardTab === 'daily'
                    ? communityData.dailyLeaderboard
                    : leaderboardTab === 'post'
                      ? communityData.postLeaderboard
                      : communityData.globalLeaderboard
                  ).map((entry, i) => (
                    <div
                      key={`${entry.member}-${i}`}
                      className={`flex justify-between items-center py-1 sm:py-1.5 ${
                        i > 0 ? 'border-t border-white/10' : ''
                      } ${entry.member === communityData.username ? 'text-yellow-300' : 'text-white'}`}
                    >
                      <div className="flex items-center gap-1.5 sm:gap-2">
                        <span className={`font-black text-[10px] sm:text-sm w-5 sm:w-6 ${
                          i === 0 ? 'text-yellow-400' : i === 1 ? 'text-gray-300' : i === 2 ? 'text-orange-400' : 'text-gray-500'
                        }`}>
                          {i + 1}.
                        </span>
                        <span className="text-[10px] sm:text-sm font-bold truncate max-w-[100px] sm:max-w-[140px]">
                          {entry.member}{entry.member === communityData.username ? ' (you)' : ''}
                        </span>
                      </div>
                      <span className="font-black text-[10px] sm:text-sm">{entry.score}</span>
                    </div>
                  ))}
                  {(leaderboardTab === 'daily'
                    ? communityData.dailyLeaderboard
                    : leaderboardTab === 'post'
                      ? communityData.postLeaderboard
                      : communityData.globalLeaderboard
                  ).length === 0 && (
                    <div className="text-gray-500 text-[10px] sm:text-xs text-center py-2">No scores yet — you're the first!</div>
                  )}
                </div>
              </div>
            )}

            {/* Share prompt with tower screenshot */}
            <div className="ps2-dialog p-2 sm:p-3 mb-3 sm:mb-4 text-center">
              <div className="retro-text text-[7px] sm:text-[8px] text-cyan-300 mb-1">SHARE YOUR TOWER</div>
              {screenshotUrl && (
                <div className="mb-2 relative">
                  <img
                    src={screenshotUrl}
                    alt="Your tower"
                    className="w-full max-h-48 sm:max-h-64 object-contain rounded-lg border-2 border-cyan-400/40 shadow-[0_0_20px_rgba(0,255,255,0.15)]"
                  />
                  <div className="absolute bottom-1 left-0 right-0 text-center">
                    <span className="bg-black/70 text-yellow-300 retro-text text-[7px] sm:text-[8px] px-2 py-0.5 rounded">
                      {displayTotal + pierceBonus} PTS
                    </span>
                  </div>
                </div>
              )}
              {screenshotUrl && (
                <button
                  onClick={async () => {
                    try {
                      const res = await fetch(screenshotUrl);
                      const blob = await res.blob();
                      const file = new File([blob], `tower-${displayTotal + pierceBonus}pts.png`, { type: 'image/png' });
                      if (navigator.share && navigator.canShare?.({ files: [file] })) {
                        await navigator.share({ files: [file], title: `Tower Stacker — ${displayTotal + pierceBonus} pts!` });
                        return;
                      }
                    } catch (_) {}
                    // Fallback: trigger download
                    const link = document.createElement('a');
                    link.download = `tower-${displayTotal + pierceBonus}pts.png`;
                    link.href = screenshotUrl;
                    document.body.appendChild(link);
                    link.click();
                    document.body.removeChild(link);
                  }}
                  className="mt-2 mb-1 bg-cyan-600/80 hover:bg-cyan-500 text-white font-bold px-4 py-1.5 sm:py-2 rounded-lg border-b-2 border-black/40 active:border-b-0 active:translate-y-0.5 transition-all retro-text text-[8px] sm:text-[10px] pointer-events-auto"
                >
                  SAVE & SHARE
                </button>
              )}
              <div className="text-[8px] sm:text-[10px] text-gray-400 mt-1 leading-snug">
                {screenshotUrl ? 'Or long-press image to save • ' : ''}Share in the comments! Beat <span className="text-yellow-300 font-bold">{displayTotal + pierceBonus}</span> pts?
              </div>
            </div>

            <button
              onClick={resetGame}
              className="w-full bg-gradient-to-r from-pink-600 to-purple-700 hover:from-pink-500 hover:to-purple-600 text-white font-black py-3 sm:py-4 rounded-lg border-b-4 sm:border-b-6 border-black/40 active:border-b-0 active:translate-y-1 transition-all retro-text text-xs sm:text-sm shadow-lg pointer-events-auto"
            >
              PLAY AGAIN
            </button>
          </div>
        </div>
      )}

      {/* Crumble overlay */}
      {gameState.isCrumbling && (
        <div className="absolute inset-0 pointer-events-none z-40 shake">
          <div className="absolute inset-0 bg-red-900/15" />
        </div>
      )}
    </div>
  );
};

export default App;
