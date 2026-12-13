import * as THREE from 'three';
import { assetUrl } from './Assets';

interface PlayOpts {
  volume?: number;
  /** Random pitch variation, e.g. 0.08 = ±8 %. */
  pitchVar?: number;
  rate?: number;
  /** World position for 3D sounds. */
  at?: THREE.Vector3;
  /** Distance at which a 3D sound starts to fade. */
  refDistance?: number;
}

/** Web Audio sound effects plus streamed music/ambience. */
export class Audio {
  ctx: AudioContext;
  private master: GainNode;
  private sfx: GainNode;
  private buffers = new Map<string, AudioBuffer>();
  private music = new Map<string, HTMLAudioElement>();
  private musicGain: GainNode;
  private currentMusic: HTMLAudioElement | null = null;
  private media = new Map<HTMLMediaElement, GainNode>();
  private loops = new Map<string, { src: AudioBufferSourceNode; gain: GainNode }>();
  private _volume = 0.8;

  constructor() {
    this.ctx = new AudioContext();
    this.master = this.ctx.createGain();
    this.master.gain.value = this._volume;
    // gentle limiter so stacked gunshots don't clip
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.ratio.value = 8;
    comp.attack.value = 0.002;
    comp.release.value = 0.15;
    this.master.connect(comp).connect(this.ctx.destination);
    this.sfx = this.ctx.createGain();
    this.sfx.connect(this.master);
    this.musicGain = this.ctx.createGain();
    this.musicGain.gain.value = 0.45;
    this.musicGain.connect(this.master);
  }

  get volume() { return this._volume; }
  set volume(v: number) { this._volume = v; this.master.gain.value = v; }

  resume() { if (this.ctx.state !== 'running') void this.ctx.resume(); }

  async load(names: string[], onEach?: () => void) {
    await Promise.all(names.map(async (n) => {
      if (this.buffers.has(n)) return;
      try {
        const res = await fetch(assetUrl(`audio/${n}.mp3`));
        const buf = await this.ctx.decodeAudioData(await res.arrayBuffer());
        this.buffers.set(n, buf);
      } catch (e) {
        console.warn('audio failed', n, e);
      }
      onEach?.();
    }));
  }

  /** Move the listener with the camera. */
  updateListener(cam: THREE.Camera) {
    const l = this.ctx.listener;
    const p = cam.getWorldPosition(_v);
    const f = cam.getWorldDirection(_f);
    const t = this.ctx.currentTime;
    if (l.positionX) {
      l.positionX.setValueAtTime(p.x, t); l.positionY.setValueAtTime(p.y, t); l.positionZ.setValueAtTime(p.z, t);
      l.forwardX.setValueAtTime(f.x, t); l.forwardY.setValueAtTime(f.y, t); l.forwardZ.setValueAtTime(f.z, t);
      l.upX.setValueAtTime(0, t); l.upY.setValueAtTime(1, t); l.upZ.setValueAtTime(0, t);
    } else {
      l.setPosition(p.x, p.y, p.z);
      l.setOrientation(f.x, f.y, f.z, 0, 1, 0);
    }
  }

  play(name: string | string[], o: PlayOpts = {}) {
    const n = Array.isArray(name) ? name[(Math.random() * name.length) | 0] : name;
    const buf = this.buffers.get(n);
    if (!buf || this.ctx.state !== 'running') return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = (o.rate ?? 1) * (1 + (Math.random() * 2 - 1) * (o.pitchVar ?? 0));
    const g = this.ctx.createGain();
    g.gain.value = o.volume ?? 1;
    let node: AudioNode = src.connect(g);
    if (o.at) {
      const p = this.ctx.createPanner();
      p.panningModel = 'HRTF';
      p.distanceModel = 'inverse';
      p.refDistance = o.refDistance ?? 3;
      p.rolloffFactor = 1.2;
      p.positionX.value = o.at.x; p.positionY.value = o.at.y; p.positionZ.value = o.at.z;
      node = node.connect(p);
    }
    node.connect(this.sfx);
    src.start();
  }

  loop(name: string, volume: number) {
    if (this.loops.has(name)) { this.loops.get(name)!.gain.gain.value = volume; return; }
    const buf = this.buffers.get(name);
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf; src.loop = true;
    const gain = this.ctx.createGain();
    gain.gain.value = volume;
    src.connect(gain).connect(this.sfx);
    src.start();
    this.loops.set(name, { src, gain });
  }

  stopLoop(name: string) {
    const l = this.loops.get(name);
    if (!l) return;
    l.src.stop();
    this.loops.delete(name);
  }

  setLoopVolume(name: string, v: number) {
    const l = this.loops.get(name);
    if (l) l.gain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.2);
  }

  /** Crossfade to a streamed music track (null = silence). With `then`, the track plays once and hands over to `then` (looped). */
  playMusic(name: string | null, volume = 1, then?: string) {
    const next = name ? this.musicEl(name) : null;
    if (next === this.currentMusic) return;
    const prev = this.currentMusic;
    this.currentMusic = next;
    if (prev) this.fade(prev, 0, 1500, () => prev.pause());
    if (next) {
      next.loop = !then;
      next.onended = then ? () => { if (this.currentMusic === next) this.playMusic(then, volume); } : null;
      next.currentTime = 0;
      next.volume = 0;
      void next.play().catch(() => {});
      this.fade(next, volume, 1500);
    }
  }

  /** Route a <video>/<audio> element's sound through the master volume. Call it from a user gesture. */
  mediaGain(el: HTMLMediaElement) {
    let g = this.media.get(el);
    if (!g) {
      g = this.ctx.createGain();
      g.gain.value = 0;
      this.ctx.createMediaElementSource(el).connect(g).connect(this.master);
      this.media.set(el, g);
    }
    return g;
  }

  /** Ramp a gain node to `to` over `seconds`. */
  ramp(g: GainNode, to: number, seconds: number) {
    const t = this.ctx.currentTime;
    g.gain.cancelScheduledValues(t);
    g.gain.setValueAtTime(g.gain.value, t);
    g.gain.linearRampToValueAtTime(to, t + seconds);
  }

  private musicEl(name: string) {
    let el = this.music.get(name);
    if (!el) {
      el = new window.Audio(assetUrl(`audio/${name}.mp3`));
      el.loop = true;
      el.crossOrigin = 'anonymous';
      this.ctx.createMediaElementSource(el).connect(this.musicGain);
      this.music.set(name, el);
    }
    return el;
  }

  private fade(el: HTMLAudioElement, to: number, ms: number, done?: () => void) {
    const from = el.volume;
    const t0 = performance.now();
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / ms);
      el.volume = from + (to - from) * k;
      if (k < 1) requestAnimationFrame(step); else done?.();
    };
    step();
  }
}

const _v = new THREE.Vector3();
const _f = new THREE.Vector3();
