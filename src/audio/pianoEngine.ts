import type {
  KeyboardVisualState,
  SampleEngineStatus,
  SoundPresetId,
  StudioSettings,
} from '../types/midi';
import { midiToFreq } from '../utils/midiProtocol';

/**
 * Multi-sampled Concert Grand Piano engine with progressive sample loading
 * and zero-latency acoustic physical-model fallback if offline or loading.
 */
const SALAMANDER_BASE_URL = 'https://tonejs.github.io/audio/salamander/';

/**
 * Computes damping release constant tau (seconds) from normalized damper depth (0..1).
 * - < 0.15: Dry release (0.08s * registerScale)
 * - 0.15..0.80: Continuous Half-Damper zone (smooth felt brush damping, 0.16s -> 3.2s * registerScale)
 * - >= 0.80: Open strings (free natural decay)
 */
export function computeDamperTauSeconds(
  damperNorm: number,
  halfDamperEnabled: boolean,
  halfDamperCurve: number,
  note = 60
): number {
  const clamped = Math.max(0, Math.min(1, damperNorm));
  const registerScale = 1 + Math.max(0, (72 - note) / 48) * 0.65;
  if (!halfDamperEnabled) {
    return clamped >= 0.5 ? Infinity : 0.085 * registerScale;
  }
  if (clamped >= 0.8) {
    return Infinity;
  }
  if (clamped < 0.15) {
    return 0.08 * registerScale;
  }
  const zonePos = (clamped - 0.15) / 0.65; // 0..1 across half-damper zone
  const shaped = Math.pow(
    Math.max(0, Math.min(1, zonePos)),
    1 / Math.max(0.4, halfDamperCurve)
  );
  // Exponential feel from crisp 160ms up to lush 3.2s partial ring
  return 0.16 * Math.pow(20, shaped) * registerScale;
}

const SAMPLE_MAP: Array<{ midi: number; file: string }> = [
  { midi: 21, file: 'A0.mp3' },
  { midi: 24, file: 'C1.mp3' },
  { midi: 27, file: 'Ds1.mp3' },
  { midi: 30, file: 'Fs1.mp3' },
  { midi: 33, file: 'A1.mp3' },
  { midi: 36, file: 'C2.mp3' },
  { midi: 39, file: 'Ds2.mp3' },
  { midi: 42, file: 'Fs2.mp3' },
  { midi: 45, file: 'A2.mp3' },
  { midi: 48, file: 'C3.mp3' },
  { midi: 51, file: 'Ds3.mp3' },
  { midi: 54, file: 'Fs3.mp3' },
  { midi: 57, file: 'A3.mp3' },
  { midi: 60, file: 'C4.mp3' },
  { midi: 63, file: 'Ds4.mp3' },
  { midi: 66, file: 'Fs4.mp3' },
  { midi: 69, file: 'A4.mp3' },
  { midi: 72, file: 'C5.mp3' },
  { midi: 75, file: 'Ds5.mp3' },
  { midi: 78, file: 'Fs5.mp3' },
  { midi: 81, file: 'A5.mp3' },
  { midi: 84, file: 'C6.mp3' },
  { midi: 87, file: 'Ds6.mp3' },
  { midi: 90, file: 'Fs6.mp3' },
  { midi: 93, file: 'A6.mp3' },
  { midi: 96, file: 'C7.mp3' },
  { midi: 99, file: 'Ds7.mp3' },
  { midi: 102, file: 'Fs7.mp3' },
  { midi: 105, file: 'A7.mp3' },
  { midi: 108, file: 'C8.mp3' },
];

interface ActiveVoice {
  id: number;
  note: number;
  physicallyHeld: boolean;
  sostenutoCaptured: boolean;
  damperHeld: boolean;
  dampingPhase: 'none' | 'half' | 'dry';
  gainNode: GainNode;
  filterNode: BiquadFilterNode;
  extraNodes: AudioNode[];
  stopNodes: Array<{ stop: (when?: number) => void }>;
  cleanupTimer: number | null;
  cleanupAt?: number;
  startedAt: number;
}

export class ConcertGrandEngine {
  private ctx: AudioContext | OfflineAudioContext | null = null;
  private offline = false;
  private masterGain: GainNode | null = null;
  private dryGain: GainNode | null = null;
  private wetGain: GainNode | null = null;
  private pianoBus: GainNode | null = null;

  private sampleBuffers = new Map<number, AudioBuffer>();
  private sampleStatus: SampleEngineStatus = 'synth';
  private sampleProgress = 0;
  private loadingStarted = false;

  private voices: ActiveVoice[] = [];
  private pedalResonances = new Set<AudioBufferSourceNode>();
  private nextVoiceId = 1;
  private pendingDeferredNotes = new Map<number, { released: boolean }>();

  // Pedal physics state (normalized 0..1)
  private damperValue = 0;
  private sostenutoValue = 0;
  private softValue = 0;

  // Settings
  private soundPreset: SoundPresetId = 'yamaha-c5';
  private volume = 0.85;
  private reverbMix = 0.24;
  private brightness = 0.72;
  private halfDamperEnabled = true;
  private halfDamperCurve = 1.0;
  private tuningHz = 440;

  private onSampleStatusChange?: (status: SampleEngineStatus, progress: number) => void;
  private onStateChange?: (state: KeyboardVisualState) => void;
  private onAudioStateChange?: (state: AudioContextState | 'idle') => void;

  constructor(callbacks?: {
    onSampleStatusChange?: (status: SampleEngineStatus, progress: number) => void;
    onStateChange?: (state: KeyboardVisualState) => void;
    onAudioStateChange?: (state: AudioContextState | 'idle') => void;
  }) {
    this.onSampleStatusChange = callbacks?.onSampleStatusChange;
    this.onStateChange = callbacks?.onStateChange;
    this.onAudioStateChange = callbacks?.onAudioStateChange;
  }

  /** A transport voice bank sharing the output and samples, with its own pedal and note state. */
  public createTransport(): ConcertGrandEngine | null {
    const ctx = this.ensureContext();
    if (!ctx || !this.pianoBus) return null;
    const engine = new ConcertGrandEngine();
    engine.ctx = ctx;
    engine.pianoBus = this.pianoBus;
    engine.sampleBuffers = this.sampleBuffers;
    engine.soundPreset = this.soundPreset;
    engine.brightness = this.brightness;
    engine.tuningHz = this.tuningHz;
    engine.halfDamperEnabled = this.halfDamperEnabled;
    engine.halfDamperCurve = this.halfDamperCurve;
    return engine;
  }

  public scheduleTransport(message: number[], deadline: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const when = ctx.currentTime + Math.max(0, (deadline - performance.now()) / 1000);
    this.scheduleTransportAtTime(message, when);
  }

  public scheduleTransportAtTime(message: number[], when: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const [rawStatus, key, value] = message;
    const status = rawStatus & 0xf0;
    if (status === 0x90 && value > 0) this.triggerVoice(ctx, key, value, when);
    else if (status === 0x80 || status === 0x90) this.noteOff(key, when);
    else if (status === 0xb0 && key === 64) this.setDamper(value, when);
    else if (status === 0xb0 && key === 66) this.setSostenuto(value, when);
    else if (status === 0xb0 && key === 67) this.setSoft(value, when);
  }

  /** Builds an isolated graph without starting sample downloads or changing the live output. */
  public createOfflineTransport(context: OfflineAudioContext): ConcertGrandEngine {
    const engine = new ConcertGrandEngine();
    engine.offline = true;
    engine.ctx = context;
    engine.sampleBuffers = new Map(this.sampleBuffers);
    engine.applySettings({
      soundPreset: this.soundPreset, volume: this.volume, reverb: this.reverbMix,
      brightness: this.brightness, tuningHz: this.tuningHz,
      halfDamperEnabled: this.halfDamperEnabled, halfDamperCurve: this.halfDamperCurve,
    });
    engine.attachOutputGraph(context);
    return engine;
  }

  public pruneRenderedVoices(): void {
    if (!this.offline || !this.ctx) return;
    const now = this.ctx.currentTime;
    for (const voice of this.voices.slice()) {
      if (voice.cleanupAt !== undefined && voice.cleanupAt <= now) this.killVoiceImmediate(voice);
    }
  }

  public releaseTransportAtTime(when: number): void {
    for (const note of new Set(this.voices.map(voice => voice.note))) this.noteOff(note, when);
    this.setSostenuto(0, when);
    this.setDamper(0, when);
    this.setSoft(0, when);
  }

  public cancelTransport(): void {
    for (const voice of this.voices.slice()) this.killVoiceImmediate(voice);
    for (const source of this.pedalResonances) {
      try { source.stop(); } catch { /* The source has finished. */ }
    }
    this.pedalResonances.clear();
  }

  private setPlaybackAudioSession(): void {
    try {
      const nav = navigator as unknown as { audioSession?: { type: string } };
      if (nav.audioSession && nav.audioSession.type !== 'playback') {
        nav.audioSession.type = 'playback';
      }
    } catch {
      // Ignore browsers without AudioSession API
    }
  }

  private attachOutputGraph(ctx: BaseAudioContext): void {
    const safeVol = Number.isFinite(this.volume) ? Math.max(0, Math.min(1, this.volume)) : 0.86;
    const safeReverb = Number.isFinite(this.reverbMix)
      ? Math.max(0, Math.min(1, this.reverbMix))
      : 0.24;

    const masterGain = ctx.createGain();
    masterGain.gain.value = safeVol;

    const pianoBus = ctx.createGain();
    pianoBus.gain.value = 1.0;

    const dryGain = ctx.createGain();
    dryGain.gain.value = 1.0 - safeReverb * 0.4;

    const wetGain = ctx.createGain();
    wetGain.gain.value = safeReverb * 0.72;

    pianoBus.connect(dryGain);
    dryGain.connect(masterGain);

    try {
      const convolver = ctx.createConvolver();
      convolver.buffer = this.createConcertHallImpulse(ctx, 2.5, 2.8);
      pianoBus.connect(convolver);
      convolver.connect(wetGain);
      wetGain.connect(masterGain);
    } catch {
      // Keep the dry signal when the browser cannot create the reverb path.
    }

    try {
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -10;
      compressor.knee.value = 12;
      compressor.ratio.value = 4;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.16;
      masterGain.connect(compressor);
      compressor.connect(ctx.destination);
    } catch {
      masterGain.connect(ctx.destination);
    }

    this.pianoBus = pianoBus;
    this.dryGain = dryGain;
    this.wetGain = wetGain;
    this.masterGain = masterGain;

  }

  public ensureContext(): AudioContext | null {
    if (this.offline || typeof window === 'undefined') return null;

    this.setPlaybackAudioSession();

    if (this.ctx && this.ctx.state === 'closed') {
      this.ctx = null;
      this.pianoBus = null;
      this.masterGain = null;
      this.dryGain = null;
      this.wetGain = null;
    }

    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;

      let ctx: AudioContext;
      try {
        ctx = new AudioCtx({ latencyHint: 'interactive' });
      } catch {
        ctx = new AudioCtx();
      }
      this.ctx = ctx;

      this.attachOutputGraph(ctx);

      ctx.onstatechange = () => {
        this.onAudioStateChange?.(ctx.state);
      };
      this.onAudioStateChange?.(ctx.state);

      if (!this.loadingStarted) {
        void this.loadGrandSamples();
      }
    }

    const ctxRef = this.ctx as AudioContext;
    if (ctxRef.state !== 'running') {
      void ctxRef
        .resume()
        .then(() => {
          this.onAudioStateChange?.(ctxRef.state);
        })
        .catch(() => {
          this.onAudioStateChange?.(ctxRef.state);
        });
    } else {
      this.onAudioStateChange?.(ctxRef.state);
    }

    return ctxRef;
  }

  /**
   * Synchronously unlocks hardware Web Audio output on iOS Safari, iPadOS, Chrome, and Edge.
   * Must be invoked inside a real user gesture (click / touchend / pointerdown / keydown).
   */
  public unlockAudio(): AudioContext | null {
    const ctx = this.ensureContext();
    if (!ctx) return null;

    try {
      const silentBuf = ctx.createBuffer(1, 1, Math.max(22050, ctx.sampleRate || 44100));
      const src = ctx.createBufferSource();
      src.buffer = silentBuf;
      src.connect(ctx.destination);
      src.start(0);
    } catch {
      // Ignore silent unlock errors
    }

    if (ctx.state !== 'running') {
      void ctx
        .resume()
        .then(() => {
          this.onAudioStateChange?.(ctx.state);
        })
        .catch(() => {
          this.onAudioStateChange?.(ctx.state);
        });
    }

    return ctx;
  }

  public async loadGrandSamples(): Promise<void> {
    if (this.loadingStarted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    this.loadingStarted = true;
    this.sampleStatus = 'loading';
    this.sampleProgress = 0;
    this.onSampleStatusChange?.('loading', 0);

    let loaded = 0;
    let succeeded = 0;
    const total = SAMPLE_MAP.length;

    // Fetch in small parallel batches to stay responsive
    const batchSize = 5;
    for (let i = 0; i < total; i += batchSize) {
      const batch = SAMPLE_MAP.slice(i, i + batchSize);
      await Promise.all(
        batch.map(async ({ midi, file }) => {
          try {
            const resp = await fetch(`${SALAMANDER_BASE_URL}${file}`, { mode: 'cors' });
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            const arrayBuf = await resp.arrayBuffer();
            const audioBuf = await ctx.decodeAudioData(arrayBuf);
            this.sampleBuffers.set(midi, audioBuf);
            succeeded++;
          } catch {
            // Silently fall back to acoustic synth for missing notes
          } finally {
            loaded++;
            this.sampleProgress = Math.round((loaded / total) * 100);
            this.onSampleStatusChange?.(
              loaded === total ? (succeeded >= 8 ? 'ready' : 'fallback') : 'loading',
              this.sampleProgress
            );
          }
        })
      );
    }

    this.sampleStatus = succeeded >= 8 ? 'ready' : 'fallback';
    this.onSampleStatusChange?.(this.sampleStatus, this.sampleProgress);
  }

  public applySettings(settings: Partial<StudioSettings>): void {
    if (typeof settings.volume === 'number' && Number.isFinite(settings.volume)) {
      this.volume = Math.max(0, Math.min(1, settings.volume));
      if (this.masterGain && this.ctx) {
        if (this.ctx.state === 'running') {
          this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.02);
        } else {
          this.masterGain.gain.value = this.volume;
        }
      }
    }
    if (typeof settings.reverb === 'number' && Number.isFinite(settings.reverb)) {
      this.reverbMix = Math.max(0, Math.min(1, settings.reverb));
      if (this.dryGain && this.wetGain && this.ctx) {
        const dryVal = 1.0 - this.reverbMix * 0.38;
        const wetVal = this.reverbMix * 0.72;
        if (this.ctx.state === 'running') {
          this.dryGain.gain.setTargetAtTime(dryVal, this.ctx.currentTime, 0.03);
          this.wetGain.gain.setTargetAtTime(wetVal, this.ctx.currentTime, 0.03);
        } else {
          this.dryGain.gain.value = dryVal;
          this.wetGain.gain.value = wetVal;
        }
      }
    }
    if (typeof settings.brightness === 'number' && Number.isFinite(settings.brightness)) {
      this.brightness = Math.max(0, Math.min(1, settings.brightness));
    }
    if (typeof settings.halfDamperEnabled === 'boolean') {
      this.halfDamperEnabled = settings.halfDamperEnabled;
      this.reevaluateSustainedVoices();
    }
    if (typeof settings.halfDamperCurve === 'number' && Number.isFinite(settings.halfDamperCurve)) {
      this.halfDamperCurve = settings.halfDamperCurve;
    }
    if (settings.soundPreset) {
      this.soundPreset = settings.soundPreset;
    }
    if (typeof settings.tuningHz === 'number' && Number.isFinite(settings.tuningHz)) {
      this.tuningHz = Math.max(415, Math.min(466, settings.tuningHz));
    }
  }

  /**
   * Computes current damping release constant tau (seconds) from continuous damper depth.
   * - < 0.15: Dry release (0.06s - 0.12s depending on register)
   * - 0.15..0.80: Continuous Half-Damper zone (smooth felt brush damping, 0.16s -> 2.9s)
   * - >= 0.80: Open strings (free natural decay)
   */
  public getDamperTauSeconds(note = 60): number {
    return computeDamperTauSeconds(
      this.damperValue,
      this.halfDamperEnabled,
      this.halfDamperCurve,
      note
    );
  }

  public noteOn(note: number, velocity: number): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.pianoBus) return;
    if (velocity <= 0) {
      this.noteOff(note);
      return;
    }

    if (ctx.state !== 'running') {
      const requestedAt = performance.now();
      const pendingToken = { released: false };
      this.pendingDeferredNotes.set(note, pendingToken);
      void ctx
        .resume()
        .then(() => {
          this.onAudioStateChange?.(ctx.state);
          if (this.pendingDeferredNotes.get(note) === pendingToken) {
            this.pendingDeferredNotes.delete(note);
          }
          if (ctx.state === 'running' && performance.now() - requestedAt < 450) {
            this.triggerVoice(ctx, note, velocity);
            if (pendingToken.released) {
              window.setTimeout(() => {
                this.noteOff(note);
              }, 160);
            }
          }
        })
        .catch(() => {
          if (this.pendingDeferredNotes.get(note) === pendingToken) {
            this.pendingDeferredNotes.delete(note);
          }
          this.onAudioStateChange?.(ctx.state);
        });
      return;
    }

    this.pendingDeferredNotes.delete(note);
    this.triggerVoice(ctx, note, velocity);
  }

  private triggerVoice(ctx: BaseAudioContext, note: number, velocity: number, now = ctx.currentTime): void {
    if (!this.pianoBus) return;

    // Retrigger management: gently damp older voices on the same pitch so repeated notes stay clean
    for (const v of this.voices) {
      if (v.note === note && !v.sostenutoCaptured) {
        this.dampVoice(v, 0.045, 'dry', now);
      }
    }

    // Voice polyphony cap (64 voices)
    if (this.voices.length >= 64) {
      const oldest = this.voices.find((v) => !v.physicallyHeld && !v.sostenutoCaptured) ?? this.voices[0];
      if (oldest) {
        if (this.offline && now > ctx.currentTime) {
          oldest.gainNode.gain.setTargetAtTime(0.00005, now, 0.005);
          for (const node of oldest.stopNodes) {
            try { node.stop(now + 0.02); } catch { /* The source has finished. */ }
          }
          this.voices.splice(this.voices.indexOf(oldest), 1);
        } else {
          this.killVoiceImmediate(oldest);
        }
      }
    }

    const preset = this.soundPreset;
    const velNorm = Math.max(0.05, Math.min(1, velocity / 127));
    // Una Corda soft pedal reduces hammer strike intensity and softens upper harmonics
    const softFactor = 1 - this.softValue * 0.34;

    let gainScale = 0.68;
    let attackSec = 0.004;
    let baseCutoff = 950 + velNorm * 6800 + this.brightness * 4200;
    let filterQ = 0.6;

    if (preset === 'mellow-grand') {
      gainScale = 0.62;
      attackSec = 0.014;
      baseCutoff = 480 + velNorm * 2600 + this.brightness * 2200;
      filterQ = 0.45;
    } else if (preset === 'bright-stage') {
      gainScale = 0.72;
      attackSec = 0.0025;
      baseCutoff = 1600 + velNorm * 8200 + this.brightness * 5400;
      filterQ = 0.75;
    } else if (preset === 'electric-piano') {
      gainScale = 0.64;
      attackSec = 0.003;
      baseCutoff = 900 + velNorm * 5600 + this.brightness * 4800;
      filterQ = 0.8;
    }

    const peakGain = Math.pow(velNorm, 1.55) * gainScale * softFactor;

    // Stereo soundboard imaging: bass slightly left, treble slightly right
    const pan = Math.max(-0.42, Math.min(0.42, ((note - 60) / 48) * 0.4));
    const panner = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (panner) panner.pan.value = pan;

    // Dynamic brightness / Una Corda hammer felt filter (clamped safely below Nyquist)
    const maxSafeHz = Math.max(3000, Math.min(18500, (ctx.sampleRate || 44100) * 0.45));
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    const softCutoff = baseCutoff * (1 - this.softValue * 0.56);
    filter.frequency.setValueAtTime(Math.min(maxSafeHz, softCutoff), now);
    filter.Q.value = filterQ;

    const extraNodes: AudioNode[] = [];
    if (panner) extraNodes.push(panner);

    // Source entry node (Bright Stage inserts an upper-mid presence shelf before the lowpass)
    let sourceInput: AudioNode = filter;
    if (preset === 'bright-stage') {
      const presenceEq = ctx.createBiquadFilter();
      presenceEq.type = 'highshelf';
      presenceEq.frequency.value = 2400;
      presenceEq.gain.value = 4.5 * (1 - this.softValue * 0.5);
      presenceEq.connect(filter);
      extraNodes.push(presenceEq);
      sourceInput = presenceEq;
    }

    const gainNode = ctx.createGain();
    gainNode.gain.setValueAtTime(0.0001, now);
    gainNode.gain.linearRampToValueAtTime(peakGain, now + attackSec);

    filter.connect(gainNode);
    if (panner) {
      gainNode.connect(panner);
      panner.connect(this.pianoBus);
    } else {
      gainNode.connect(this.pianoBus);
    }

    const stopNodes: Array<{ stop: (when?: number) => void }> = [];

    if (preset === 'electric-piano') {
      // Dedicated warm tine-and-bell vintage Electric Piano synthesizer
      const freq = midiToFreq(note, this.tuningHz);
      const decayTime = Math.max(1.5, 5.4 - ((note - 21) / 87) * 3.4);

      // Gentle vintage stage tremolo stage
      const tremoloGain = ctx.createGain();
      tremoloGain.gain.setValueAtTime(1.0, now);
      const tremoloLfo = ctx.createOscillator();
      const tremoloDepth = ctx.createGain();
      tremoloLfo.type = 'sine';
      tremoloLfo.frequency.value = 4.2;
      tremoloDepth.gain.value = 0.085;
      tremoloLfo.connect(tremoloDepth);
      tremoloDepth.connect(tremoloGain.gain);
      tremoloGain.connect(sourceInput);
      tremoloLfo.start(now);
      tremoloLfo.stop(now + decayTime + 1.5);
      stopNodes.push(tremoloLfo);
      extraNodes.push(tremoloGain, tremoloDepth);

      // Fundamental warm body (pure sine + subtle detuned warmth)
      const bodyPartials: Array<{
        ratio: number;
        amp: number;
        type: OscillatorType;
        detune: number;
        decayScale: number;
      }> = [
        { ratio: 1, amp: 0.62, type: 'sine', detune: -1.1, decayScale: 1.0 },
        { ratio: 1, amp: 0.24, type: 'triangle', detune: 1.3, decayScale: 0.72 },
        { ratio: 2, amp: 0.16 * (0.4 + velNorm * 0.6), type: 'sine', detune: 0.4, decayScale: 0.5 },
        { ratio: 3, amp: 0.07 * velNorm, type: 'sine', detune: -0.5, decayScale: 0.3 },
      ];

      for (const p of bodyPartials) {
        const osc = ctx.createOscillator();
        const pGain = ctx.createGain();
        osc.type = p.type;
        osc.frequency.value = freq * p.ratio;
        osc.detune.value = p.detune;
        pGain.gain.setValueAtTime(p.amp, now);
        pGain.gain.exponentialRampToValueAtTime(0.0006, now + decayTime * p.decayScale);
        osc.connect(pGain);
        pGain.connect(tremoloGain);
        osc.start(now);
        osc.stop(now + decayTime + 0.6);
        stopNodes.push(osc);
      }

      // Metallic bell/tine overtone (classic Rhodes shimmer, kept safely below Nyquist)
      const tineRatio = freq < 700 ? 6.98 : freq < 1400 ? 4.02 : 2.99;
      const tineOsc = ctx.createOscillator();
      const tineGain = ctx.createGain();
      tineOsc.type = 'sine';
      tineOsc.frequency.value = Math.min(14000, freq * tineRatio);
      const tineAmp = (0.11 + velNorm * 0.22) * softFactor;
      const tineDecay = 0.18 + (1 - velNorm) * 0.16;
      tineGain.gain.setValueAtTime(tineAmp, now);
      tineGain.gain.exponentialRampToValueAtTime(0.0001, now + tineDecay);
      tineOsc.connect(tineGain);
      tineGain.connect(tremoloGain);
      tineOsc.start(now);
      tineOsc.stop(now + tineDecay + 0.05);
      stopNodes.push(tineOsc);

      // Brief velocity-sensitive hammer/tine bark click
      if (velNorm > 0.35) {
        const barkOsc = ctx.createOscillator();
        const barkGain = ctx.createGain();
        barkOsc.type = 'triangle';
        barkOsc.frequency.value = Math.min(9500, freq * 11.4);
        barkGain.gain.setValueAtTime(0.08 * velNorm * velNorm * softFactor, now);
        barkGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.026);
        barkOsc.connect(barkGain);
        barkGain.connect(tremoloGain);
        barkOsc.start(now);
        barkOsc.stop(now + 0.04);
        stopNodes.push(barkOsc);
      }
    } else {
      const closest = this.findClosestSample(note);

      if (closest) {
        const src = ctx.createBufferSource();
        src.buffer = closest.buffer;
        const semitoneDiff = note - closest.midi;
        const tuningRatio = this.tuningHz / 440;
        src.playbackRate.value = Math.pow(2, semitoneDiff / 12) * tuningRatio;
        src.connect(sourceInput);
        src.start(now);
        stopNodes.push(src);

        // Subtle sympathetic octave bloom when damper pedal is depressed
        if (this.damperValue > 0.25) {
          const resOsc = ctx.createOscillator();
          const resGain = ctx.createGain();
          const bloomLevel =
            preset === 'mellow-grand' ? 0.022 : preset === 'bright-stage' ? 0.014 : 0.018;
          resOsc.type = 'sine';
          resOsc.frequency.value = midiToFreq(note + 12, this.tuningHz);
          resGain.gain.setValueAtTime(0.0001, now);
          resGain.gain.linearRampToValueAtTime(bloomLevel * velNorm * this.damperValue, now + 0.09);
          resGain.gain.exponentialRampToValueAtTime(0.0001, now + 2.8);
          resOsc.connect(resGain);
          resGain.connect(gainNode);
          resOsc.start(now);
          resOsc.stop(now + 2.9);
          stopNodes.push(resOsc);
        }
      } else {
        // High-grade multi-harmonic acoustic concert grand physical fallback
        const freq = midiToFreq(note, this.tuningHz);
        const decayTime = Math.max(1.2, 6.2 - ((note - 21) / 87) * 4.5);

        const partials: Array<{ ratio: number; amp: number; type: OscillatorType; detune: number }> = [
          { ratio: 1, amp: 0.56, type: 'triangle', detune: -1.4 },
          { ratio: 1, amp: 0.44, type: 'sine', detune: 1.6 },
          { ratio: 2.0018, amp: 0.26 * (0.5 + velNorm * 0.5), type: 'sine', detune: 0.5 },
          { ratio: 3.005, amp: 0.13 * velNorm, type: 'sine', detune: -0.6 },
          { ratio: 4.012, amp: 0.06 * velNorm * (1 - this.softValue * 0.5), type: 'sine', detune: 0 },
        ];

        for (const p of partials) {
          const osc = ctx.createOscillator();
          const pGain = ctx.createGain();
          osc.type = p.type;
          osc.frequency.value = freq * p.ratio;
          osc.detune.value = p.detune;
          pGain.gain.setValueAtTime(p.amp, now);
          pGain.gain.exponentialRampToValueAtTime(0.0008, now + decayTime / Math.sqrt(p.ratio));
          osc.connect(pGain);
          pGain.connect(sourceInput);
          osc.start(now);
          osc.stop(now + decayTime + 0.5);
          stopNodes.push(osc);
        }

        // Brief hammer felt attack transient
        const hammerOsc = ctx.createOscillator();
        const hammerGain = ctx.createGain();
        hammerOsc.type = 'sawtooth';
        hammerOsc.frequency.value = Math.min(4500, freq * 5.2);
        hammerGain.gain.setValueAtTime(0.08 * velNorm * softFactor, now);
        hammerGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.028);
        hammerOsc.connect(hammerGain);
        hammerGain.connect(sourceInput);
        hammerOsc.start(now);
        hammerOsc.stop(now + 0.04);
        stopNodes.push(hammerOsc);
      }
    }

    const voice: ActiveVoice = {
      id: this.nextVoiceId++,
      note,
      physicallyHeld: true,
      sostenutoCaptured: false,
      damperHeld: false,
      dampingPhase: 'none',
      gainNode,
      filterNode: filter,
      extraNodes,
      stopNodes,
      cleanupTimer: null,
      startedAt: now,
    };

    // Safety auto-cleanup for extremely long silent tails (18s)
    if (!this.offline) {
      voice.cleanupTimer = window.setTimeout(() => {
        if (!voice.physicallyHeld && !voice.sostenutoCaptured) this.killVoiceImmediate(voice);
      }, 18000 + Math.max(0, (now - ctx.currentTime) * 1000));
    }

    this.voices.push(voice);
    this.emitVisualState();
  }

  public noteOff(note: number, when = this.ctx?.currentTime ?? 0): void {
    const pending = this.pendingDeferredNotes.get(note);
    if (pending) {
      pending.released = true;
    }
    const ctx = this.ctx;
    if (!ctx) return;

    for (const voice of this.voices.slice()) {
      if (voice.note !== note || !voice.physicallyHeld) continue;
      voice.physicallyHeld = false;

      if (voice.sostenutoCaptured) {
        // Sostenuto holds string freely regardless of damper position
        continue;
      }

      const tau = this.getDamperTauSeconds(note);
      if (tau === Infinity) {
        voice.damperHeld = true;
        voice.dampingPhase = 'none';
      } else if (this.halfDamperEnabled && this.damperValue >= 0.15) {
        voice.damperHeld = true;
        this.dampVoice(voice, tau, 'half', when);
      } else {
        voice.damperHeld = false;
        this.dampVoice(voice, tau, 'dry', when);
      }
    }

    this.emitVisualState();
  }

  /**
   * Continuous Half-Damper pedal input (0..127).
   * Smoothly re-damps or re-catches ringing sustained strings in real time!
   */
  public setDamper(ccValue: number, when = this.ctx?.currentTime ?? 0): void {
    const prev = this.damperValue;
    this.damperValue = Math.max(0, Math.min(1, ccValue / 127));

    // Subtle mechanical damper lift resonance when pressing quickly
    if (this.damperValue - prev > 0.22 && this.voices.length > 0) {
      this.triggerDamperResonance(this.damperValue - prev, when);
    }

    this.reevaluateSustainedVoices(when);
  }

  /**
   * True Sostenuto (CC 66): captures ONLY keys physically held down at the
   * moment the pedal transitions from off (<64) to on (>=64).
   */
  public setSostenuto(ccValue: number, when = this.ctx?.currentTime ?? 0): void {
    const wasOn = this.sostenutoValue >= 0.5;
    this.sostenutoValue = Math.max(0, Math.min(1, ccValue / 127));
    const isOn = this.sostenutoValue >= 0.5;

    if (!wasOn && isOn) {
      for (const v of this.voices) {
        if (v.physicallyHeld) {
          v.sostenutoCaptured = true;
        }
      }
    } else if (wasOn && !isOn) {
      for (const v of this.voices.slice()) {
        if (v.sostenutoCaptured) {
          v.sostenutoCaptured = false;
          if (!v.physicallyHeld) {
            const tau = this.getDamperTauSeconds(v.note);
            if (tau === Infinity) {
              v.damperHeld = true;
            } else if (this.halfDamperEnabled && this.damperValue >= 0.15) {
              v.damperHeld = true;
              this.dampVoice(v, tau, 'half', when);
            } else {
              v.damperHeld = false;
              this.dampVoice(v, tau, 'dry', when);
            }
          }
        }
      }
    }

    this.emitVisualState();
  }

  /**
   * Una Corda Soft pedal (CC 67, 0..127).
   */
  public setSoft(ccValue: number, when = this.ctx?.currentTime ?? 0): void {
    this.softValue = Math.max(0, Math.min(1, ccValue / 127));
    // Also subtly warm currently ringing voices respecting the active preset ceiling
    if (this.ctx) {
      const now = when;
      const baseHz =
        this.soundPreset === 'mellow-grand'
          ? 2800 + this.brightness * 2200
          : this.soundPreset === 'bright-stage'
            ? 9200 + this.brightness * 5400
            : 7500 + this.brightness * 4500;
      for (const v of this.voices) {
        const targetHz = Math.max(850, baseHz * (1 - this.softValue * 0.52));
        v.filterNode.frequency.setTargetAtTime(targetHz, now, 0.04);
      }
    }
  }

  public allNotesOff(): void {
    this.damperValue = 0;
    this.sostenutoValue = 0;
    this.softValue = 0;
    for (const v of this.voices.slice()) {
      this.dampVoice(v, 0.035, 'dry');
    }
    this.emitVisualState();
  }

  public getVisualState(): KeyboardVisualState {
    const activeNotes = new Set<number>();
    const sostenutoNotes = new Set<number>();
    const sustainNotes = new Set<number>();

    for (const v of this.voices) {
      if (v.physicallyHeld) {
        activeNotes.add(v.note);
      } else if (v.sostenutoCaptured) {
        sostenutoNotes.add(v.note);
      } else if (v.damperHeld) {
        sustainNotes.add(v.note);
      }
    }

    return {
      activeNotes,
      sostenutoNotes,
      sustainNotes,
      voiceCount: this.voices.length,
    };
  }

  private reevaluateSustainedVoices(when = this.ctx?.currentTime ?? 0): void {
    const ctx = this.ctx;
    if (!ctx) {
      this.emitVisualState();
      return;
    }
    const now = when;

    for (const v of this.voices.slice()) {
      if (v.physicallyHeld || v.sostenutoCaptured) continue;
      if (!v.damperHeld && v.dampingPhase === 'dry') continue;

      const tau = this.getDamperTauSeconds(v.note);

      if (tau === Infinity) {
        // Re-catch vibrating string at current amplitude!
        if (v.dampingPhase !== 'none') {
          const currentGain = Math.max(0.001, v.gainNode.gain.value);
          v.gainNode.gain.cancelScheduledValues(now);
          v.gainNode.gain.setValueAtTime(currentGain, now);
          if (v.cleanupTimer !== null) {
            window.clearTimeout(v.cleanupTimer);
            v.cleanupTimer = window.setTimeout(() => this.killVoiceImmediate(v), 12000 + Math.max(0, (when - ctx.currentTime) * 1000));
          }
          if (this.offline) v.cleanupAt = undefined;
          v.dampingPhase = 'none';
          v.damperHeld = true;
        }
      } else if (this.halfDamperEnabled && this.damperValue >= 0.15) {
        v.damperHeld = true;
        this.dampVoice(v, tau, 'half', when);
      } else {
        v.damperHeld = false;
        this.dampVoice(v, tau, 'dry', when);
      }
    }

    this.emitVisualState();
  }

  private dampVoice(voice: ActiveVoice, tauSeconds: number, phase: 'half' | 'dry', when = this.ctx?.currentTime ?? 0): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = when;

    voice.dampingPhase = phase;
    if (now > ctx.currentTime && typeof voice.gainNode.gain.cancelAndHoldAtTime === 'function') {
      voice.gainNode.gain.cancelAndHoldAtTime(now);
    } else if (now <= ctx.currentTime) {
      const currentGain = Math.max(0.0001, voice.gainNode.gain.value);
      voice.gainNode.gain.cancelScheduledValues(now);
      voice.gainNode.gain.setValueAtTime(currentGain, now);
    }
    voice.gainNode.gain.setTargetAtTime(0.00005, now, Math.max(0.015, tauSeconds / 3.2));

    // Slightly darken high harmonics as felt touches the string during half-damper
    if (phase === 'half') {
      voice.filterNode.frequency.setTargetAtTime(2400, now, 0.08);
    }

    if (voice.cleanupTimer !== null) {
      window.clearTimeout(voice.cleanupTimer);
    }
    const stopDelayMs = Math.min(9000, Math.max(180, tauSeconds * 2400));
    if (this.offline) {
      voice.cleanupAt = when + stopDelayMs / 1000;
    } else {
      voice.cleanupTimer = window.setTimeout(() => {
        this.killVoiceImmediate(voice);
      }, stopDelayMs + Math.max(0, (when - ctx.currentTime) * 1000));
    }
  }

  private killVoiceImmediate(voice: ActiveVoice): void {
    if (voice.cleanupTimer !== null) {
      window.clearTimeout(voice.cleanupTimer);
      voice.cleanupTimer = null;
    }
    const idx = this.voices.indexOf(voice);
    if (idx !== -1) {
      this.voices.splice(idx, 1);
    }
    for (const node of voice.stopNodes) {
      try {
        node.stop();
      } catch {
        // Already stopped
      }
    }
    try {
      voice.gainNode.disconnect();
      voice.filterNode.disconnect();
      for (const node of voice.extraNodes) {
        node.disconnect();
      }
    } catch {
      // Ignore disconnect errors
    }
    this.emitVisualState();
  }

  private findClosestSample(note: number): { midi: number; buffer: AudioBuffer } | null {
    if (this.sampleBuffers.size === 0) return null;
    let bestMidi = -1;
    let bestDist = Infinity;

    for (const midi of this.sampleBuffers.keys()) {
      const dist = Math.abs(midi - note);
      if (dist < bestDist) {
        bestDist = dist;
        bestMidi = midi;
      }
    }

    if (bestMidi === -1) return null;
    const buffer = this.sampleBuffers.get(bestMidi);
    return buffer ? { midi: bestMidi, buffer } : null;
  }

  /**
   * Plays a crisp short synthesized woodblock click for Tempo Mode count-in and steady beat pulse.
   */
  public playMetronomeClick(isAccent = false, deadline = performance.now()): (() => void) | undefined {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.masterGain) return;
    const now = ctx.currentTime + Math.max(0, (deadline - performance.now()) / 1000);

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(isAccent ? 1120 : 820, now);

    const peak = isAccent ? 0.18 : 0.11;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.onended = () => {
      try {
        osc.disconnect();
        gain.disconnect();
      } catch {
        // Ignore disconnect errors
      }
    };
    osc.start(now);
    osc.stop(now + 0.05);
    return () => {
      osc.stop();
      gain.disconnect();
    };
  }

  private triggerDamperResonance(delta: number, when: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.pianoBus) return;
    const now = when;

    const length = Math.floor(ctx.sampleRate * 0.22);
    const buf = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (length * 0.35));
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buf;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 185;
    bp.Q.value = 3.2;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.032 * Math.min(1, delta), now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);

    noise.connect(bp);
    bp.connect(gain);
    gain.connect(this.pianoBus);
    this.pedalResonances.add(noise);
    noise.onended = () => {
      this.pedalResonances.delete(noise);
      try {
        noise.disconnect();
        bp.disconnect();
        gain.disconnect();
      } catch {
        // Ignore disconnect errors
      }
    };
    noise.start(now);
  }

  private createConcertHallImpulse(ctx: BaseAudioContext, durationSec: number, decay: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * durationSec);
    const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
    const step = Math.exp((-decay * 2.2) / Math.max(1, length));

    for (let ch = 0; ch < 2; ch++) {
      const channelData = impulse.getChannelData(ch);
      const chGain = ch === 0 ? 0.95 : 1.0;
      let env = 1;
      for (let i = 0; i < length; i++) {
        channelData[i] = (Math.random() * 2 - 1) * env * chGain;
        env *= step;
      }
    }
    return impulse;
  }

  private emitVisualState(): void {
    this.onStateChange?.(this.getVisualState());
  }
}
