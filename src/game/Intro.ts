import { assetUrl } from './Assets';
import type { Audio } from './Audio';

/** How loud the clip's own sound (rain, steam, thunder) sits under the menu music. */
const BED_VOLUME = 0.7;
/** Matches the #intro-bg opacity transition in styles.css. */
const FADE_MS = 800;

/**
 * Title-screen background: the looped clip in #intro-bg (muted until the player's first key or click,
 * because browsers block sound before a gesture), and the "press any key" gate that powers the title on.
 * Reduced motion or Save-Data: the poster still is shown instead of the clip.
 */
export class Intro {
  private root = document.getElementById('intro-bg')!;
  private video = document.getElementById('intro-video') as HTMLVideoElement;
  private still: boolean;
  private shown = true;
  private hideTimer = 0;
  /** True once the player has pressed a key or clicked. */
  unlocked = false;
  /** True while the clip (or its poster) fully covers the 3D scene, so the menu scene need not render. */
  get covering() { return this.shown; }

  constructor(private audio: Audio) {
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;
    this.still = matchMedia('(prefers-reduced-motion: reduce)').matches || saveData;
    this.video.poster = assetUrl('video/intro_poster.jpg');
    if (this.still) return;
    // 1080p (6 MB) only for big screens; phones and small tablets get 720p (3 MB)
    const long = Math.max(innerWidth, innerHeight);
    const big = long >= 1200 && long * Math.min(devicePixelRatio || 1, 2) >= 1400;
    this.video.src = assetUrl(`video/intro_${big ? 1080 : 720}.mp4`);
    void this.video.play().catch(() => { /* autoplay refused (e.g. low-power mode): the poster stays */ });
  }

  /** Loading finished: show the prompt and wait for any key, click or tap. */
  waitForStart(touch: boolean, onStart: () => void) {
    const prompt = document.getElementById('start-prompt')!;
    prompt.textContent = touch ? 'Tap to start' : 'Click or press any key';
    document.body.classList.add('intro-ready');
    const go = (e: Event) => {
      if (e instanceof KeyboardEvent && (e.repeat || ['Shift', 'Control', 'Alt', 'Meta', 'Tab'].includes(e.key))) return;
      window.removeEventListener('pointerdown', go, true);
      window.removeEventListener('keydown', go, true);
      if (!this.unlocked) this.unlock();
      onStart();
    };
    window.addEventListener('pointerdown', go, true);
    window.addEventListener('keydown', go, true);
  }

  /** Power on: title lights up, the clip's sound fades in, music starts. Runs inside the gesture. */
  unlock() {
    this.unlocked = true;
    this.audio.resume();
    document.body.classList.add('intro-lit');
    // the tap that unlocked must not also land on a button that just appeared under the finger
    window.setTimeout(() => document.body.classList.add('intro-armed'), 600);
    // play() skips sounds while the context is suspended, and resume() is async
    void this.audio.ctx.resume().then(() => this.audio.play('intro_hit', { volume: 0.8 }));
    this.audio.playMusic('music_intro', 0.5, 'music_menu');
    if (this.still || !this.video.src) return;
    const g = this.audio.mediaGain(this.video);
    this.video.muted = false;
    void this.video.play().catch(() => {});
    this.audio.ramp(g, BED_VOLUME, 2.5);
  }

  /** Into the game: fade the clip out, then pause it. */
  hide() {
    document.body.classList.add('intro-lit', 'intro-armed');
    if (!this.shown) return;
    this.shown = false;
    this.root.classList.add('off');
    if (this.unlocked && this.video.src) this.audio.ramp(this.audio.mediaGain(this.video), 0, FADE_MS / 1000);
    clearTimeout(this.hideTimer);
    this.hideTimer = window.setTimeout(() => this.video.pause(), FADE_MS);
  }

  /** Back to the menu: the clip returns, with its sound if the player has already unlocked audio. */
  show() {
    if (this.shown) return;
    this.shown = true;
    clearTimeout(this.hideTimer);
    this.root.classList.remove('off');
    if (this.still || !this.video.src) return;
    void this.video.play().catch(() => {});
    if (this.unlocked) this.audio.ramp(this.audio.mediaGain(this.video), BED_VOLUME, 1.5);
  }
}
