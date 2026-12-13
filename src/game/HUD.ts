import { PLAYER, WEAPON_ORDER, WEAPONS, type WeaponId } from './config';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/** DOM overlay: health, ammo, wave, score, crosshair, banners. */
export class HUD {
  private root = $('hud');
  private healthFill = $('health-fill');
  private healthNum = $('health-num');
  private staminaFill = $('stamina-fill');
  private ammoMag = $('ammo-mag');
  private ammoReserve = $('ammo-reserve');
  private weaponName = $('weapon-name');
  private slots = $('weapon-slots');
  private wave = $('wave-label');
  private left = $('zombies-left');
  private score = $('score');
  private crosshair = $('crosshair');
  private hitmarker = $('hitmarker');
  private damage = $('damage-overlay');
  private banner = $('banner');
  private toastEl = $('toast');
  private feed = $('feed');
  private hitT = 0;
  private bannerT = 0;
  private toastT = 0;
  private lastHealth = -1;

  show(v: boolean) { this.root.classList.toggle('hidden', !v); }

  setHealth(h: number, max: number = PLAYER.maxHealth) {
    if (Math.round(h) === this.lastHealth) return;
    this.lastHealth = Math.round(h);
    const k = h / max;
    this.healthFill.style.width = `${k * 100}%`;
    this.healthNum.textContent = String(Math.ceil(h));
    this.damage.style.opacity = String(Math.max(0, (0.6 - k) / 0.6) * 0.9);
  }

  setStamina(k: number) { this.staminaFill.style.width = `${k * 100}%`; }

  setAmmo(id: WeaponId, mag: number, reserve: number, unlocked: (id: WeaponId) => boolean) {
    const def = WEAPONS[id];
    this.weaponName.textContent = def.name.toUpperCase();
    this.ammoMag.textContent = String(mag);
    this.ammoMag.classList.toggle('low', mag <= Math.ceil(def.magSize * 0.25));
    this.ammoReserve.textContent = `/ ${isFinite(reserve) ? reserve : '∞'}`;
    this.slots.innerHTML = WEAPON_ORDER.map((w, i) =>
      `<span class="${w === id ? 'active' : ''} ${unlocked(w) ? '' : 'locked'}">${i + 1} ${WEAPONS[w].name.split(' ').pop()!.toUpperCase()}` +
      `${unlocked(w) ? '' : `<small> W${WEAPONS[w].unlockWave}</small>`}</span>`).join('');
  }

  setWave(n: number, left: number) {
    this.wave.textContent = `WAVE ${n}`;
    this.left.textContent = `${left} INFECTED`;
  }

  setScore(s: number) { this.score.textContent = s.toLocaleString('en-US'); }

  setSpread(px: number, ads: number) {
    this.crosshair.style.setProperty('--gap', `${Math.round(px)}px`);
    this.crosshair.classList.toggle('ads', ads > 0.6);
  }

  hit(kill: boolean) {
    this.hitmarker.classList.add('show');
    this.hitmarker.classList.toggle('kill', kill);
    this.hitT = kill ? 0.25 : 0.12;
  }

  flashDamage() {
    this.damage.style.transition = 'none';
    this.damage.style.opacity = '0.9';
    requestAnimationFrame(() => {
      this.damage.style.transition = '';
      this.lastHealth = -1;
    });
  }

  showBanner(text: string, sub = '', seconds = 2.5) {
    this.banner.innerHTML = `${text}${sub ? `<small>${sub}</small>` : ''}`;
    this.banner.classList.add('show');
    this.bannerT = seconds;
  }

  toast(text: string, seconds = 2) {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('show');
    this.toastT = seconds;
  }

  kill(text: string, headshot: boolean) {
    const d = document.createElement('div');
    d.textContent = text;
    if (headshot) d.className = 'hs';
    this.feed.prepend(d);
    while (this.feed.children.length > 5) this.feed.lastChild!.remove();
    setTimeout(() => d.remove(), 2400);
  }

  update(dt: number) {
    if (this.hitT > 0 && (this.hitT -= dt) <= 0) this.hitmarker.classList.remove('show');
    if (this.bannerT > 0 && (this.bannerT -= dt) <= 0) this.banner.classList.remove('show');
    if (this.toastT > 0 && (this.toastT -= dt) <= 0) this.toastEl.classList.remove('show');
  }

  reset() {
    this.lastHealth = -1;
    this.feed.innerHTML = '';
    this.banner.classList.remove('show');
    this.toastEl.classList.remove('show');
  }
}
