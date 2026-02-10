import React, { useState, useEffect, useCallback, useRef } from 'react';
import GameScene from './components/GameScene';
import { generateObjectFromPrompt, generateRandomInitialFigure } from './services/geminiService';
import { audioService } from './services/audioService';
import { clearStore } from './services/physicsStore';
import { StackerObject, GameState } from './types';

const GRACE_PERIOD_MS = 4000;
const CRUMBLE_THRESHOLD = 2.5;
const STABILITY_TARGET = 10;
const GAME_DURATION = 300; // 5 minutes in seconds

const App: React.FC = () => {
  const [objects, setObjects] = useState<StackerObject[]>([]);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [promptValue, setPromptValue] = useState('');
  const [loading, setLoading] = useState(false);
  const [lastFact, setLastFact] = useState("The Cosmos awaits! Click the Gemini stars above to begin!");
  const [currentHeight, setCurrentHeight] = useState(0);
  const [timeRemaining, setTimeRemaining] = useState(GAME_DURATION);
  const [musicOn, setMusicOn] = useState(false);
  const [gameState, setGameState] = useState<GameState>({
    height: 0,
    stabilityTime: 0,
    totalPoints: 0,
    creativityPoints: 0,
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
  const objectsRef = useRef(objects);
  objectsRef.current = objects;
  const gameOverTriggeredRef = useRef(false);
  const peakHeightRef = useRef(0);

  const isGameOver = gameState.status === 'gameover';

  // ── Generate initial random figure on mount ──
  useEffect(() => {
    if (initializedRef.current) return;
    initializedRef.current = true;

    const initial = generateRandomInitialFigure();
    const initialObj: StackerObject = {
      id: 'initial-' + Math.random().toString(36).substr(2, 6),
      parts: initial.parts,
      prompt: initial.name,
      mass: 3,
      creativityScore: 0,
      spawnY: 4,
    };
    setObjects([initialObj]);
    setLastFact(`"${initial.name}" has materialized! Click the stars above to add more!`);
    setGameState(prev => ({ ...prev, status: 'playing', objectCount: 1 }));
    stabilityActiveRef.current = false;
    stabilityStartRef.current = 0;
    graceUntilRef.current = Date.now() + 5000;
  }, []);

  // ── 5-minute game countdown ──
  useEffect(() => {
    if (gameState.status === 'idle' || isGameOver) return;

    const interval = setInterval(() => {
      setTimeRemaining(prev => {
        if (prev <= 1) {
          // TIME'S UP
          if (!gameOverTriggeredRef.current) {
            gameOverTriggeredRef.current = true;
            audioService.playGameOver();
            setGameState(gs => ({ ...gs, status: 'gameover' }));
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [gameState.status, isGameOver]);

  // ── Stability timer ──
  useEffect(() => {
    if (gameState.status !== 'playing' || objects.length === 0) return;

    const interval = setInterval(() => {
      if (!stabilityActiveRef.current || stabilityStartRef.current === 0) return;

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
        const totalPoints = prev.creativityPoints + heightPoints + stabilityPoints;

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
  }, [objects.length, gameState.status]);

  // ── Track peak height for game-over screen ──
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

    if (now > graceUntilRef.current && objectsRef.current.length > 1 && stabilityActiveRef.current) {
      if (roundedHeight > settledHeightRef.current) {
        settledHeightRef.current = roundedHeight;
      }

      if (settledHeightRef.current - roundedHeight > CRUMBLE_THRESHOLD) {
        audioService.playCrumble();
        settledHeightRef.current = roundedHeight;
        graceUntilRef.current = now + GRACE_PERIOD_MS;
        stabilityStartRef.current = now;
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
        return;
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
        stabilityStartRef.current = Date.now();
        hasAwardedStabilityRef.current = false;
      }, 3500);
    }
    return () => {
      if (crumbleTimeoutRef.current) clearTimeout(crumbleTimeoutRef.current);
    };
  }, [gameState.isCrumbling, isGameOver]);

  // ── Add object via Gemini prompt ──
  const handleAddObject = async () => {
    if (!promptValue.trim() || isGameOver) return;
    setLoading(true);
    audioService.playOpen();

    // Start music on first interaction
    if (!musicOn) {
      audioService.startMusic();
      setMusicOn(true);
    }

    try {
      const data = await generateObjectFromPrompt(promptValue);
      const spawnY = Math.max(currentHeight + 6, 8);

      const newObj: StackerObject = {
        id: Math.random().toString(36).substr(2, 9),
        parts: data.parts,
        prompt: promptValue,
        mass: 1,
        creativityScore: data.creativityScore || 50,
        spawnY,
      };

      setObjects(prev => [...prev, newObj]);
      setGameState(prev => ({
        ...prev,
        creativityPoints: prev.creativityPoints + (data.creativityScore || 50) * 3,
        status: 'playing',
        isCrumbling: false,
        objectCount: prev.objectCount + 1,
        totalPoints: prev.totalPoints + (data.creativityScore || 50) * 3,
      }));

      stabilityActiveRef.current = true;
      stabilityStartRef.current = Date.now();
      hasAwardedStabilityRef.current = false;
      graceUntilRef.current = Date.now() + GRACE_PERIOD_MS;

      setLastFact(data.funFact);
      setPromptValue('');
      setIsDialogOpen(false);
      setTimeout(() => audioService.playBoing(), 300);
    } catch (err) {
      console.error(err);
      setLastFact("The cosmos rejected that one... Try again!");
    }

    setLoading(false);
  };

  // ── Reset entire game ──
  const resetGame = () => {
    clearStore();
    setObjects([]);
    setCurrentHeight(0);
    settledHeightRef.current = 0;
    peakHeightRef.current = 0;
    gameOverTriggeredRef.current = false;

    stabilityActiveRef.current = false;
    stabilityStartRef.current = 0;
    hasAwardedStabilityRef.current = false;

    setTimeRemaining(GAME_DURATION);
    setGameState({
      height: 0,
      stabilityTime: 0,
      totalPoints: 0,
      creativityPoints: 0,
      heightPoints: 0,
      stabilityPoints: 0,
      isCrumbling: false,
      status: 'idle',
      objectCount: 0,
    });

    setTimeout(() => {
      const initial = generateRandomInitialFigure();
      const initialObj: StackerObject = {
        id: 'initial-' + Math.random().toString(36).substr(2, 6),
        parts: initial.parts,
        prompt: initial.name,
        mass: 3,
        creativityScore: 0,
        spawnY: 4,
      };
      setObjects([initialObj]);
      setLastFact(`"${initial.name}" rises again! Build higher this time!`);
      setGameState(prev => ({ ...prev, status: 'playing', objectCount: 1 }));
      graceUntilRef.current = Date.now() + 5000;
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
  const pierceBonus = peakHeightRef.current >= 30 ? 500 : 0;

  return (
    <div className="relative w-screen h-screen">
      <GameScene
        objects={objects}
        onStarClick={() => { if (!isGameOver) { setIsDialogOpen(true); audioService.playOpen(); if (!musicOn) { audioService.startMusic(); setMusicOn(true); } } }}
        crumbleEffect={gameState.isCrumbling}
        onPhysicsUpdate={handlePhysicsUpdate}
        currentHeight={currentHeight}
      />

      {/* ══════════ TIMER — Top Center ══════════ */}
      <div className="absolute top-4 left-1/2 -translate-x-1/2 pointer-events-none select-none z-10">
        <div className={`ps2-dialog ps2-dialog-animated px-6 py-3 text-center ${timeUrgent ? 'border-red-500' : ''}`}>
          <div className="retro-text text-[8px] text-gray-400 mb-1">TIME REMAINING</div>
          <div className={`retro-text text-2xl font-black ${timeUrgent ? 'text-red-400 timer-glow' : 'text-white'}`}>
            {formatTime(timeRemaining)}
          </div>
        </div>
      </div>

      {/* ══════════ HUD — Top Left: Stats ══════════ */}
      <div className="absolute top-4 left-4 pointer-events-none select-none">
        <div className="ps2-dialog ps2-dialog-animated p-4 text-white space-y-2 min-w-[250px]">
          <div className="retro-text text-[10px] text-yellow-300 border-b border-yellow-300/30 pb-1 tracking-wider">
            COSMIC STATS
          </div>

          <div className="flex justify-between items-center">
            <span className="text-sm text-gray-400">TOWER</span>
            <span className="text-pink-400 font-black text-lg">{gameState.height.toFixed(1)}m</span>
          </div>
          <div className="flex justify-between items-center">
            <span className="text-sm text-gray-400">OBJECTS</span>
            <span className="text-purple-400 font-black text-lg">{gameState.objectCount}</span>
          </div>

          {/* Stability */}
          <div className="pt-1">
            <div className="flex justify-between items-center mb-1">
              <span className="text-sm text-gray-400">STABILITY</span>
              <span className={`font-black text-lg ${isStable ? 'text-green-400 timer-glow' : 'text-cyan-400'}`}>
                {stabilityActiveRef.current ? `${gameState.stabilityTime}s` : '--'} {isStable ? '★' : ''}
              </span>
            </div>
            <div className="w-full h-2.5 bg-black/50 rounded-full overflow-hidden border border-purple-500/30">
              <div
                className={`h-full rounded-full transition-all duration-700 ${
                  isStable ? 'bg-green-400 shadow-[0_0_10px_#00ff00]' : 'bg-gradient-to-r from-cyan-500 to-pink-500'
                }`}
                style={{ width: `${stabilityPercent}%` }}
              />
            </div>
            {!stabilityActiveRef.current && (
              <div className="retro-text text-[7px] text-cyan-300/50 mt-1">ADD A FIGURE TO START</div>
            )}
            {stabilityActiveRef.current && !isStable && (
              <div className="retro-text text-[7px] text-cyan-300/50 mt-1">SURVIVE 10s FOR BONUS</div>
            )}
            {isStable && (
              <div className="retro-text text-[7px] text-green-300 animate-pulse mt-1">★ STABLE TOWER BONUS ★</div>
            )}
          </div>
        </div>
      </div>

      {/* ══════════ HUD — Top Right: Score ══════════ */}
      <div className="absolute top-4 right-4 pointer-events-none select-none">
        <div className="ps2-dialog ps2-dialog-animated p-4 text-white space-y-1.5 min-w-[200px]">
          <div className="retro-text text-[10px] text-pink-300 border-b border-pink-300/30 pb-1 tracking-wider">
            SCORE
          </div>
          <div className="flex justify-between items-center text-sm">
            <span className="text-gray-400">Creativity</span>
            <span className="text-pink-400 font-bold">{gameState.creativityPoints}</span>
          </div>
          <div className="flex justify-between items-center text-sm">
            <span className="text-gray-400">Height</span>
            <span className="text-cyan-400 font-bold">{gameState.heightPoints}</span>
          </div>
          <div className="flex justify-between items-center text-sm">
            <span className="text-gray-400">Stability</span>
            <span className="text-green-400 font-bold">{gameState.stabilityPoints}</span>
          </div>
          <div className="border-t border-white/20 pt-1.5 flex justify-between items-center">
            <span className="retro-text text-[9px] text-yellow-300">TOTAL</span>
            <span className="text-yellow-300 font-black text-xl">{gameState.totalPoints}</span>
          </div>
        </div>

        <div className="flex gap-2 mt-2 pointer-events-auto">
          <button
            onClick={() => { const on = audioService.toggleMusic(); setMusicOn(on); }}
            className="ps2-dialog flex-1 px-3 py-2 text-white font-bold hover:bg-purple-900/50 transition-all border-b-4 border-purple-900/50 active:border-b-0 active:translate-y-1 retro-text text-[8px] text-center cursor-pointer"
          >
            {musicOn ? '♪ ON' : '♪ OFF'}
          </button>
          <button
            onClick={resetGame}
            className="ps2-dialog flex-1 px-3 py-2 text-white font-bold hover:bg-red-900/50 transition-all border-b-4 border-red-900/50 active:border-b-0 active:translate-y-1 retro-text text-[8px] text-center cursor-pointer"
          >
            PURGE
          </button>
        </div>
      </div>

      {/* ══════════ Bottom: System Message ══════════ */}
      {!isDialogOpen && !loading && !isGameOver && (
        <div className="absolute bottom-5 left-1/2 -translate-x-1/2 w-[90%] max-w-xl pointer-events-none select-none float-in">
          <div className="ps2-dialog p-4 text-white relative flex items-center gap-4">
            <div className="w-12 h-12 bg-gradient-to-br from-pink-500 to-purple-800 rounded-lg flex-shrink-0 border-2 border-white/70 flex items-center justify-center shadow-[0_0_12px_rgba(255,0,255,0.5)]">
              <span className="text-xl animate-bounce">✦</span>
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-pink-300 font-bold mb-0.5 retro-text text-[8px] tracking-widest">COSMOS ADVISOR</div>
              <div className="text-sm leading-snug font-bold">{lastFact}</div>
            </div>
            <div className="absolute bottom-1.5 right-4 animate-bounce text-cyan-400 text-[10px]">▼</div>
          </div>
        </div>
      )}

      {/* ══════════ Prompt Dialog ══════════ */}
      {isDialogOpen && !isGameOver && (
        <div className="absolute inset-0 flex items-center justify-center z-50 bg-black/50 backdrop-blur-sm">
          <div className="ps2-dialog w-full max-w-md p-7 m-4 relative float-in">
            <div className="absolute -top-2.5 -left-2.5 w-8 h-8 bg-cyan-500 rotate-45 border-2 border-white shadow-[0_0_10px_rgba(0,255,255,0.5)]" />
            <div className="absolute -top-2.5 -right-2.5 w-8 h-8 bg-pink-500 rotate-45 border-2 border-white shadow-[0_0_10px_rgba(255,0,255,0.5)]" />
            <div className="absolute -bottom-2.5 -left-2.5 w-8 h-8 bg-yellow-400 rotate-45 border-2 border-white shadow-[0_0_10px_rgba(255,255,0,0.5)]" />
            <div className="absolute -bottom-2.5 -right-2.5 w-8 h-8 bg-purple-500 rotate-45 border-2 border-white shadow-[0_0_10px_rgba(128,0,255,0.5)]" />

            <div className="retro-text text-cyan-400 mb-5 text-center text-sm">MATERIALIZE OBJECT</div>
            <p className="text-pink-300 text-xs mb-3 italic text-center">
              "Describe the next piece for your cosmic tower..."
            </p>

            <textarea
              className="w-full bg-black/60 border-2 border-pink-500/60 rounded-lg p-3 text-white text-sm placeholder-pink-900/50 focus:outline-none focus:border-cyan-400 transition-colors mb-5 h-28 resize-none"
              placeholder="A chunky cat, a retro boombox, a wobbly penguin, a giant donut..."
              value={promptValue}
              onChange={(e) => setPromptValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && promptValue.trim() && !loading) {
                  e.preventDefault();
                  handleAddObject();
                }
              }}
              autoFocus
              disabled={loading}
            />

            <div className="flex gap-3">
              <button
                className="flex-[2] bg-gradient-to-r from-pink-600 to-purple-700 hover:from-pink-500 hover:to-purple-600 text-white font-black py-3 rounded-lg border-b-4 border-black/40 active:border-b-0 active:translate-y-1 transition-all disabled:opacity-40 retro-text text-[11px] shadow-lg"
                onClick={handleAddObject}
                disabled={loading || !promptValue.trim()}
              >
                {loading ? 'SUMMONING...' : 'SUMMON'}
              </button>
              <button
                className="flex-1 bg-gray-800/80 hover:bg-gray-700 text-white font-bold py-3 rounded-lg border-b-4 border-black/40 active:border-b-0 active:translate-y-1 transition-all text-xs"
                onClick={() => setIsDialogOpen(false)}
                disabled={loading}
              >
                EXIT
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ══════════ GAME OVER SCREEN ══════════ */}
      {isGameOver && (
        <div className="absolute inset-0 flex items-center justify-center z-50 bg-black/70 backdrop-blur-md">
          <div className="ps2-dialog w-full max-w-lg p-10 m-4 relative float-in text-center">
            {/* Corner jewels */}
            <div className="absolute -top-3 -left-3 w-10 h-10 bg-yellow-400 rotate-45 border-2 border-white shadow-[0_0_15px_rgba(255,255,0,0.6)]" />
            <div className="absolute -top-3 -right-3 w-10 h-10 bg-yellow-400 rotate-45 border-2 border-white shadow-[0_0_15px_rgba(255,255,0,0.6)]" />
            <div className="absolute -bottom-3 -left-3 w-10 h-10 bg-pink-500 rotate-45 border-2 border-white shadow-[0_0_15px_rgba(255,0,255,0.6)]" />
            <div className="absolute -bottom-3 -right-3 w-10 h-10 bg-pink-500 rotate-45 border-2 border-white shadow-[0_0_15px_rgba(255,0,255,0.6)]" />

            <div className="retro-text text-yellow-300 text-xl mb-2">TIME'S UP!</div>
            <div className="retro-text text-pink-400 text-sm mb-8">THE COSMOS HAS SPOKEN</div>

            <div className="space-y-3 mb-8 text-left">
              <div className="flex justify-between items-center ps2-dialog p-3">
                <span className="text-gray-300 font-bold">Peak Height</span>
                <span className="text-pink-400 font-black text-lg">{peakHeightRef.current.toFixed(1)}m</span>
              </div>
              <div className="flex justify-between items-center ps2-dialog p-3">
                <span className="text-gray-300 font-bold">Objects Built</span>
                <span className="text-purple-400 font-black text-lg">{gameState.objectCount}</span>
              </div>
              <div className="flex justify-between items-center ps2-dialog p-3">
                <span className="text-gray-300 font-bold">Creativity</span>
                <span className="text-pink-400 font-black text-lg">{gameState.creativityPoints}</span>
              </div>
              <div className="flex justify-between items-center ps2-dialog p-3">
                <span className="text-gray-300 font-bold">Stability</span>
                <span className="text-green-400 font-black text-lg">{gameState.stabilityPoints}</span>
              </div>
              {pierceBonus > 0 && (
                <div className="flex justify-between items-center ps2-dialog p-3 border-cyan-400">
                  <span className="text-cyan-300 font-bold">★ Ozone Pierced!</span>
                  <span className="text-cyan-400 font-black text-lg">+{pierceBonus}</span>
                </div>
              )}
            </div>

            <div className="ps2-dialog p-4 mb-8">
              <div className="retro-text text-[10px] text-yellow-300 mb-2">FINAL SCORE</div>
              <div className="retro-text text-yellow-300 text-4xl font-black">
                {gameState.totalPoints + pierceBonus}
              </div>
            </div>

            <button
              onClick={resetGame}
              className="w-full bg-gradient-to-r from-pink-600 to-purple-700 hover:from-pink-500 hover:to-purple-600 text-white font-black py-4 rounded-lg border-b-6 border-black/40 active:border-b-0 active:translate-y-1 transition-all retro-text text-sm shadow-lg pointer-events-auto"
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

      {/* Loading overlay */}
      {loading && (
        <div className="absolute inset-0 bg-black/30 flex flex-col items-center justify-center pointer-events-none z-[100]">
          <div className="w-16 h-16 border-4 border-pink-500 border-t-cyan-400 rounded-full animate-spin mb-3" />
          <div className="retro-text text-white text-xs animate-pulse">CRAFTING REALITY...</div>
          <div className="text-pink-300/50 text-[10px] mt-1.5">Gemini is shaping the cosmos...</div>
        </div>
      )}
    </div>
  );
};

export default App;
