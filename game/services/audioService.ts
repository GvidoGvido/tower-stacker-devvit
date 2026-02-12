// ═══════ CUTE SYNTH MUSIC ENGINE ═══════
// Pre-composed pentatonic melodies, steady bouncy tempo,
// triangle-wave melody, square-wave bass, light hi-hats.
// Sounds like a PS2/Katamari toy-piano soundtrack.

const BPM = 138;
const EIGHTH = 60 / BPM / 2; // duration of one 8th note in seconds

// C pentatonic frequencies
const N = {
  C3: 130.81, E3: 164.81, G3: 196.00, A3: 220.00,
  C4: 261.63, D4: 293.66, E4: 329.63, G4: 392.00, A4: 440.00,
  C5: 523.25, D5: 587.33, E5: 659.25,
  _: 0, // rest
};

// Pre-composed cute melody bars (8 eighth-notes each)
const MELODY_BARS: number[][] = [
  [N.E4, N.G4, N.A4, N.C5, N.D5, N.C5, N.A4, N.G4],
  [N.C5, N.A4, N.G4, N.E4, N.G4, N.A4, N.C5, N.D5],
  [N.G4, N.A4, N.C5, N.A4, N.G4, N.E4, N.D4, N.E4],
  [N.A4, N.G4, N.E4, N.G4, N.C5, N.D5, N.C5, N.A4],
];

// Alternate melody set (plays every other 4-bar cycle for variety)
const MELODY_BARS_B: number[][] = [
  [N.C5, N.D5, N.C5, N.A4, N.G4, N.A4, N.G4, N.E4],
  [N.E4, N.G4, N.A4, N.G4, N.C5, N.A4, N.G4, N.A4],
  [N.D5, N.C5, N.A4, N.G4, N.A4, N.C5, N.D5, N.E5],
  [N.C5, N.A4, N.G4, N.E4, N.D4, N.E4, N.G4, N.C5],
];

// Bass root per bar (half-note feel — plays on beat 1 and beat 5)
const BASS_ROOTS = [N.C3, N.G3, N.A3, N.E3];

// Hi-hat pattern: 1 = hit, 0 = skip (8 eighth-notes)
const HAT_PATTERN = [1, 0, 1, 1, 1, 0, 1, 0];

class AudioService {
  private ctx: AudioContext | null = null;

  // Music state
  private musicPlaying = false;
  private musicInterval: any = null;
  private musicGain: GainNode | null = null;
  private nextNoteTime = 0;
  private currentStep = 0;
  private currentBar = 0;
  private cycleCount = 0; // toggles between melody set A and B

  private init() {
    if (!this.ctx) {
      this.ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
    }
  }

  // ───────── MUSIC CONTROL ─────────

  startMusic() {
    this.init();
    if (this.musicPlaying) return;
    this.musicPlaying = true;

    const ctx = this.ctx!;
    this.musicGain = ctx.createGain();
    this.musicGain.gain.setValueAtTime(0.08, ctx.currentTime);
    this.musicGain.connect(ctx.destination);

    this.nextNoteTime = ctx.currentTime + 0.05;
    this.currentStep = 0;
    this.currentBar = 0;
    this.cycleCount = 0;

    // Lookahead scheduler — runs every 50ms, schedules 200ms ahead
    this.musicInterval = setInterval(() => this.schedulerTick(), 50);
  }

  stopMusic() {
    this.musicPlaying = false;
    if (this.musicInterval) {
      clearInterval(this.musicInterval);
      this.musicInterval = null;
    }
    if (this.musicGain && this.ctx) {
      this.musicGain.gain.linearRampToValueAtTime(0, this.ctx.currentTime + 0.5);
    }
  }

  toggleMusic(): boolean {
    if (this.musicPlaying) { this.stopMusic(); return false; }
    this.startMusic();
    return true;
  }

  private schedulerTick() {
    if (!this.ctx || !this.musicGain || !this.musicPlaying) return;

    const LOOKAHEAD = 0.2;
    while (this.nextNoteTime < this.ctx.currentTime + LOOKAHEAD) {
      this.scheduleStep(this.nextNoteTime, this.currentStep, this.currentBar);

      this.currentStep++;
      if (this.currentStep >= 8) {
        this.currentStep = 0;
        this.currentBar++;
        if (this.currentBar >= 4) {
          this.currentBar = 0;
          this.cycleCount++;
        }
      }
      this.nextNoteTime += EIGHTH;
    }
  }

  private scheduleStep(time: number, step: number, bar: number) {
    const dest = this.musicGain!;

    // Pick melody set based on cycle (alternates every 4 bars)
    const melodySet = this.cycleCount % 2 === 0 ? MELODY_BARS : MELODY_BARS_B;
    const freq = melodySet[bar][step];

    // ─ Melody (triangle wave — soft, cute) ─
    if (freq > 0) {
      // Slight random detune for warm toy-piano feel (±3 cents)
      const detune = (Math.random() - 0.5) * 6;
      this.playTone(time, freq, 'triangle', EIGHTH * 0.75, 0.1, dest, detune);

      // Soft octave-up shimmer on downbeats for sparkle
      if (step === 0) {
        this.playTone(time, freq * 2, 'sine', EIGHTH * 0.4, 0.025, dest, 0);
      }
    }

    // ─ Bass (square wave — chunky retro) ─
    if (step === 0 || step === 4) {
      const bassFreq = BASS_ROOTS[bar];
      this.playTone(time, bassFreq, 'square', EIGHTH * 3.5, 0.045, dest, 0);
    }

    // ─ Hi-hat (filtered noise) ─
    if (HAT_PATTERN[step]) {
      this.playHat(time, 0.03, 0.02, dest);
    }

    // ─ Kick-like thump on beats 1 and 5 ─
    if (step === 0 || step === 4) {
      this.playKick(time, 0.04, dest);
    }
  }

  private playTone(time: number, freq: number, type: OscillatorType, duration: number, vol: number, dest: AudioNode, detune: number) {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, time);
    if (detune) osc.detune.setValueAtTime(detune, time);
    g.gain.setValueAtTime(vol, time);
    g.gain.setValueAtTime(vol * 0.8, time + duration * 0.6);
    g.gain.exponentialRampToValueAtTime(0.001, time + duration);
    osc.connect(g);
    g.connect(dest);
    osc.start(time);
    osc.stop(time + duration + 0.01);
  }

  private playHat(time: number, duration: number, vol: number, dest: AudioNode) {
    const ctx = this.ctx!;
    const len = Math.max(1, Math.floor(ctx.sampleRate * duration));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

    const src = ctx.createBufferSource();
    src.buffer = buf;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(9000, time);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + duration);
    src.connect(hp);
    hp.connect(g);
    g.connect(dest);
    src.start(time);
  }

  private playKick(time: number, vol: number, dest: AudioNode) {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(120, time);
    osc.frequency.exponentialRampToValueAtTime(40, time + 0.08);
    g.gain.setValueAtTime(vol, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.12);
    osc.connect(g);
    g.connect(dest);
    osc.start(time);
    osc.stop(time + 0.13);
  }

  // ───────── SOUND EFFECTS ─────────

  playPickup() {
    this.init();
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(300, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(900, ctx.currentTime + 0.1);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.15);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.15);
  }

  playBoing() {
    this.init();
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(150, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(600, ctx.currentTime + 0.08);
    osc.frequency.exponentialRampToValueAtTime(200, ctx.currentTime + 0.15);
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.3);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.3);
  }

  playCrumble() {
    this.init();
    const ctx = this.ctx!;

    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(80, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(30, ctx.currentTime + 0.8);
    oscGain.gain.setValueAtTime(0.15, ctx.currentTime);
    oscGain.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.8);
    osc.connect(oscGain);
    oscGain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.8);

    const bufferSize = ctx.sampleRate * 0.6;
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize);
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2000, ctx.currentTime);
    filter.frequency.exponentialRampToValueAtTime(100, ctx.currentTime + 0.6);
    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.25, ctx.currentTime);
    noiseGain.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.6);
    noise.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(ctx.destination);
    noise.start();

    const wahh = ctx.createOscillator();
    const wahhGain = ctx.createGain();
    wahh.type = 'triangle';
    wahh.frequency.setValueAtTime(500, ctx.currentTime + 0.1);
    wahh.frequency.exponentialRampToValueAtTime(100, ctx.currentTime + 0.7);
    wahhGain.gain.setValueAtTime(0.08, ctx.currentTime + 0.1);
    wahhGain.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.7);
    wahh.connect(wahhGain);
    wahhGain.connect(ctx.destination);
    wahh.start(ctx.currentTime + 0.1);
    wahh.stop(ctx.currentTime + 0.7);
  }

  playDing() {
    this.init();
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.25);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.25);
  }

  playFanfare() {
    this.init();
    const ctx = this.ctx!;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(freq, ctx.currentTime + i * 0.12);
      gain.gain.setValueAtTime(0, ctx.currentTime);
      gain.gain.linearRampToValueAtTime(0.08, ctx.currentTime + i * 0.12);
      gain.gain.linearRampToValueAtTime(0.08, ctx.currentTime + i * 0.12 + 0.1);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.12 + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + i * 0.12);
      osc.stop(ctx.currentTime + i * 0.12 + 0.35);
    });
  }

  playOpen() {
    this.init();
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(200, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(800, ctx.currentTime + 0.15);
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.2);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.2);
  }

  playGameOver() {
    this.init();
    this.stopMusic(); // Stop music on game over
    const ctx = this.ctx!;
    const notes = [783.99, 659.25, 523.25, 392.00, 329.63];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(freq, ctx.currentTime + i * 0.2);
      gain.gain.setValueAtTime(0, ctx.currentTime);
      gain.gain.linearRampToValueAtTime(0.07, ctx.currentTime + i * 0.2);
      gain.gain.linearRampToValueAtTime(0.06, ctx.currentTime + i * 0.2 + 0.15);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.2 + 0.4);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + i * 0.2);
      osc.stop(ctx.currentTime + i * 0.2 + 0.4);
    });
  }

  /** Sparkly ascending arpeggio for gold chest */
  playChestGold() {
    this.init();
    const ctx = this.ctx!;
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, ctx.currentTime + i * 0.08);
      gain.gain.setValueAtTime(0.1, ctx.currentTime + i * 0.08);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.08 + 0.3);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + i * 0.08);
      osc.stop(ctx.currentTime + i * 0.08 + 0.3);
    });
  }

  /** Ominous descending boom for red chest */
  playChestRed() {
    this.init();
    const ctx = this.ctx!;
    // Low rumble
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(120, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(40, ctx.currentTime + 0.5);
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.6);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + 0.6);
    // Noise burst
    const bufferSize = ctx.sampleRate * 0.3;
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) data[i] = (Math.random() * 2 - 1) * 0.3;
    const noise = ctx.createBufferSource();
    const noiseGain = ctx.createGain();
    noise.buffer = buffer;
    noiseGain.gain.setValueAtTime(0.08, ctx.currentTime);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3);
    noise.connect(noiseGain);
    noiseGain.connect(ctx.destination);
    noise.start(ctx.currentTime);
  }

  /** Crystal freeze sound */
  playFreeze() {
    this.init();
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(2000, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(4000, ctx.currentTime + 0.15);
    osc.frequency.exponentialRampToValueAtTime(1500, ctx.currentTime + 0.3);
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + 0.4);
  }

  /** Magical watering / growth sound for superchest */
  playSuperChest() {
    this.init();
    const ctx = this.ctx!;
    // Shimmery ascending notes (magical growth)
    const notes = [261.63, 329.63, 392.00, 523.25, 659.25, 783.99];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, ctx.currentTime + i * 0.15);
      gain.gain.setValueAtTime(0.08, ctx.currentTime + i * 0.15);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.15 + 0.5);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + i * 0.15);
      osc.stop(ctx.currentTime + i * 0.15 + 0.5);
    });
    // Water trickle noise
    const bufferSize = Math.floor(ctx.sampleRate * 2.0);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * 0.15 * Math.sin(i / bufferSize * Math.PI);
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(3000, ctx.currentTime);
    filter.Q.setValueAtTime(5, ctx.currentTime);
    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.04, ctx.currentTime + 0.5);
    noiseGain.gain.linearRampToValueAtTime(0.06, ctx.currentTime + 1.5);
    noiseGain.gain.linearRampToValueAtTime(0, ctx.currentTime + 3.5);
    noise.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(ctx.destination);
    noise.start(ctx.currentTime + 0.5);
  }

  /** Synthesized cat meow */
  playCatMeow() {
    this.init();
    const ctx = this.ctx!;
    // Main meow tone — sine sweeping up then down (like "meeeoow")
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(300, ctx.currentTime);
    osc.frequency.linearRampToValueAtTime(700, ctx.currentTime + 0.15);
    osc.frequency.linearRampToValueAtTime(500, ctx.currentTime + 0.35);
    osc.frequency.linearRampToValueAtTime(250, ctx.currentTime + 0.6);
    gain.gain.setValueAtTime(0, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(0.12, ctx.currentTime + 0.05);
    gain.gain.linearRampToValueAtTime(0.1, ctx.currentTime + 0.35);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.65);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + 0.65);

    // Second harmonic for "nasal" quality
    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(600, ctx.currentTime);
    osc2.frequency.linearRampToValueAtTime(1400, ctx.currentTime + 0.15);
    osc2.frequency.linearRampToValueAtTime(1000, ctx.currentTime + 0.35);
    osc2.frequency.linearRampToValueAtTime(500, ctx.currentTime + 0.6);
    gain2.gain.setValueAtTime(0, ctx.currentTime);
    gain2.gain.linearRampToValueAtTime(0.04, ctx.currentTime + 0.05);
    gain2.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.55);
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(ctx.currentTime);
    osc2.stop(ctx.currentTime + 0.55);

    // Breathy noise layer
    const bufferSize = Math.floor(ctx.sampleRate * 0.4);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * 0.08 * Math.sin(i / bufferSize * Math.PI);
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1200, ctx.currentTime);
    filter.Q.setValueAtTime(3, ctx.currentTime);
    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.06, ctx.currentTime);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
    noise.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(ctx.destination);
    noise.start(ctx.currentTime);

    // Second meow 0.5s later (double meow)
    setTimeout(() => {
      if (!this.ctx) return;
      const c = this.ctx;
      const o = c.createOscillator();
      const g = c.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(350, c.currentTime);
      o.frequency.linearRampToValueAtTime(650, c.currentTime + 0.12);
      o.frequency.linearRampToValueAtTime(200, c.currentTime + 0.45);
      g.gain.setValueAtTime(0.1, c.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + 0.5);
      o.connect(g);
      g.connect(c.destination);
      o.start(c.currentTime);
      o.stop(c.currentTime + 0.5);
    }, 500);
  }

  /** Whoosh for auto-stack */
  playAutoStack() {
    this.init();
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(200, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(800, ctx.currentTime + 0.4);
    osc.frequency.exponentialRampToValueAtTime(400, ctx.currentTime + 0.8);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.8);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + 0.8);
  }
}

export const audioService = new AudioService();
