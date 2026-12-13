import { codeLabel, type Action, type ProfileId, type ProfileSettings } from './Controls';
import type { Input } from './Input';
import type { Player } from './Player';
import type { Weapons } from './Weapons';

type StepId = 'look' | 'move' | 'aim' | 'shoot' | 'reload';
const STEPS: StepId[] = ['look', 'move', 'aim', 'shoot', 'reload'];
const TITLES: Record<StepId, string> = { look: 'Look around', move: 'Move', aim: 'Aim down sights', shoot: 'Shoot', reload: 'Reload' };
export const TUTORIAL_TARGETS = 3;

export interface TutorialHost {
  player: Player;
  weapons: Weapons;
  input: Input;
  profile: ProfileId;
  settings: ProfileSettings;
  /** Put the practice targets out; returns how many were placed. */
  spawnTargets(n: number): number;
}

const $ = (id: string) => document.getElementById(id)!;

/**
 * Training run: five steps in the real level, each finished by doing it (not by pressing "next").
 * The instructions name the keys of the active profile, so remapped controls are taught as they are.
 */
export class Tutorial {
  active = false;
  private host!: TutorialHost;
  private i = 0;
  private t = 0;
  private yawAcc = 0;
  private pitchAcc = 0;
  private lastYaw = 0;
  private lastPitch = 0;
  private dist = 0;
  private lastX = 0;
  private lastZ = 0;
  private aimT = 0;
  private kills = 0;
  private doneT = -1;
  private root = $('tutorial');
  onFinish: () => void = () => {};

  start(host: TutorialHost) {
    this.host = host;
    this.active = true;
    this.root.classList.remove('hidden', 'complete');
    $('tut-dots').innerHTML = STEPS.map(() => '<li></li>').join('');
    this.go(0);
  }

  stop() {
    this.active = false;
    this.root.classList.add('hidden');
  }

  /** A practice target went down. */
  onKill() { if (this.active && STEPS[this.i] === 'shoot') this.kills++; }

  /** The current step, for tests. */
  get stepId(): StepId | 'done' { return this.doneT >= 0 ? 'done' : STEPS[this.i]; }

  private go(i: number) {
    this.i = i;
    this.t = 0;
    const p = this.host.player;
    this.yawAcc = this.pitchAcc = this.dist = this.aimT = this.kills = 0;
    this.lastYaw = p.yaw; this.lastPitch = p.pitch;
    this.lastX = p.position.x; this.lastZ = p.position.z;
    const id = STEPS[i];
    if (id === 'shoot') {
      const placed = this.host.spawnTargets(TUTORIAL_TARGETS);
      if (!placed) { this.go(i + 1); return; } // nothing could be placed: don't trap the player
    }
    $('tut-count').textContent = `Step ${i + 1} of ${STEPS.length}`;
    $('tut-title').textContent = TITLES[id];
    $('tut-text').innerHTML = this.text(id);
    $('tut-dots').querySelectorAll('li').forEach((li, k) => { li.className = k < i ? 'done' : k === i ? 'now' : ''; });
    this.bar(0);
    this.root.classList.remove('pop');
    void this.root.offsetWidth; // restart the pop animation
    this.root.classList.add('pop');
  }

  private bar(k: number) { ($('tut-fill') as HTMLElement).style.width = `${Math.round(Math.min(1, k) * 100)}%`; }

  private keys(a: Action) {
    const [p, s] = this.host.settings.bindings[a];
    const parts = [p, s].filter(Boolean).map((c) => `<kbd>${codeLabel(c)}</kbd>`);
    return parts.length ? parts.join(' or ') : '<kbd>unbound</kbd>';
  }

  private text(id: StepId): string {
    const h = this.host, st = h.settings, touch = h.profile === 'touch';
    switch (id) {
      case 'look':
        if (touch) return 'Drag on the right half of the screen to look around. Look left, right, up and down.';
        return (h.profile === 'trackpad' ? 'Glide one finger across the trackpad to look around.' : 'Move the mouse to look around.') +
          ' Look left, right, up and down.';
      case 'move':
        if (touch) return 'Use your left thumb anywhere on the left half to walk. Tap RUN to sprint.';
        return `Walk with ${this.keys('forward')} ${this.keys('left')} ${this.keys('back')} ${this.keys('right')}. ` +
          `${st.sprintMode === 'toggle' ? 'Tap' : 'Hold'} ${this.keys('sprint')} to sprint.`;
      case 'aim':
        if (touch) return 'Tap <kbd>AIM</kbd> to raise your sights. Tap it again to lower them.';
        return st.aimMode === 'toggle'
          ? `Press ${this.keys('aim')} to raise your sights. Press it again to lower them.`
          : `Hold ${this.keys('aim')} to aim down the sights.`;
      case 'shoot': {
        if (touch) return `Press <kbd>FIRE</kbd> (drag on it to keep aiming). Take down the ${TUTORIAL_TARGETS} infected nearby.`;
        const hold = st.autoFire ? ' Hold it to keep firing.' : '';
        const assist = st.aimAssist === 'balanced' ? ' Aim assist slows your aim over a target.' : '';
        return `${this.keys('fire')} to shoot.${hold} Take down the ${TUTORIAL_TARGETS} infected nearby. They can't hurt you here.${assist}`;
      }
      case 'reload':
        if (touch) return 'Tap <kbd>R</kbd> to reload. A full magazine before the next fight.';
        return `Press ${this.keys('reload')} to reload. Switch guns with ${this.keys('weapon1')} ${this.keys('weapon2')} ${this.keys('weapon3')}` +
          `${this.host.settings.bindings.nextWeapon.some(Boolean) ? ` or ${this.keys('nextWeapon')}` : ''} once they unlock.`;
    }
  }

  update(dt: number) {
    if (!this.active) return;
    if (this.doneT >= 0) {
      this.doneT += dt;
      if (this.doneT > 2.2) { this.doneT = -1; this.stop(); this.onFinish(); }
      return;
    }
    const h = this.host, p = h.player;
    this.t += dt;
    switch (STEPS[this.i]) {
      case 'look': {
        this.yawAcc += Math.abs(p.yaw - this.lastYaw);
        this.pitchAcc += Math.abs(p.pitch - this.lastPitch);
        this.lastYaw = p.yaw; this.lastPitch = p.pitch;
        const k = Math.min(1, this.yawAcc / 2.2) * 0.75 + Math.min(1, this.pitchAcc / 0.5) * 0.25;
        this.bar(k);
        if (k >= 0.999) this.next();
        break;
      }
      case 'move': {
        const dx = p.position.x - this.lastX, dz = p.position.z - this.lastZ;
        this.dist += Math.hypot(dx, dz);
        this.lastX = p.position.x; this.lastZ = p.position.z;
        this.bar(this.dist / 6);
        if (this.dist >= 6) this.next();
        break;
      }
      case 'aim':
        if (p.aiming) this.aimT += dt;
        this.bar(this.aimT / 0.8);
        if (this.aimT >= 0.8) this.next();
        break;
      case 'shoot':
        this.bar(this.kills / TUTORIAL_TARGETS);
        if (this.kills >= TUTORIAL_TARGETS) this.next();
        break;
      case 'reload':
        // the player's own reload press (an automatic reload on an empty magazine doesn't count)
        if (h.input.act('reload')) { this.bar(1); this.next(); }
        break;
    }
  }

  private next() {
    if (this.i + 1 < STEPS.length) { this.go(this.i + 1); return; }
    // all done
    $('tut-dots').querySelectorAll('li').forEach((li) => { li.className = 'done'; });
    $('tut-count').textContent = 'Training complete';
    $('tut-title').textContent = "You're ready";
    $('tut-text').textContent = 'Hold the district until dawn.';
    this.bar(1);
    this.root.classList.add('complete');
    this.doneT = 0;
  }
}
