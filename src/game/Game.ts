import * as THREE from 'three';
import { Assets } from './Assets';
import { Audio } from './Audio';
import { DROP_CHANCE, PLAYER, PRELOAD_ZOMBIES, WAVE_BREAK, wavePlan, type WavePlan, type WeaponDef, type ZombieKind } from './config';
import { AimAssist } from './AimAssist';
import { CharacterSelect } from './CharacterSelect';
import { Controls, PROFILE_LABELS, type ProfileId } from './Controls';
import { CREDITS_HTML } from './credits';
import { Effects } from './Effects';
import { HUD } from './HUD';
import { Input } from './Input';
import { Intro } from './Intro';
import { Level, type Explosive } from './Level';
import { Pickups } from './Pickups';
import { TouchControls, isTouchDevice } from './TouchControls';
import { Player } from './Player';
import { PlayerModel } from './PlayerModel';
import { ICONS, SettingsUI } from './SettingsUI';
import { SurvivorAssets } from './SurvivorAssets';
import { loadSelectedSurvivor, resolveMods, saveSelectedSurvivor, type Modifiers, type SurvivorDef } from './survivors';
import { Tutorial } from './Tutorial';
import { Weapons } from './Weapons';
import { Zombie, ZombieManager, type HitRegion, type RiseMode } from './Zombies';

type State = 'loading' | 'menu' | 'select' | 'playing' | 'paused' | 'gameover';

const SFX = [
  'pistol_1', 'pistol_2', 'pistol_3', 'shotgun_1', 'shotgun_2', 'rifle_1', 'rifle_2', 'rifle_3', 'rifle_4',
  'reload_pistol', 'reload_shell', 'shotgun_rack', 'reload_rifle', 'dryfire', 'swing',
  'z_yell_1', 'z_yell_2', 'z_yell_3', 'z_yell_4', 'z_yell_5', 'z_yell_6', 'z_death_1', 'z_death_2', 'z_death_3', 'z_death_4',
  'z_moan_1', 'z_moan_2', 'z_moan_3', 'z_moan_4', 'z_moan_5', 'z_moan_6', 'z_undead_1', 'z_undead_2', 'z_undead_3', 'z_undead_4',
  'z_attack', 'horde_distant', 'gore_1', 'gore_2',
  'step_0', 'step_1', 'step_2', 'step_3', 'step_4', 'hurt_1', 'hurt_2', 'hurt_3', 'player_death', 'heartbeat', 'pickup',
  'ui_confirm', 'ui_move', 'intro_hit', 'stinger_wave', 'stinger_gameover', 'amb_city', 'amb_wind', 'amb_sirens', 'explosion', 'amb_rain',
];
/** Barrel blast: radius (m), damage at the centre to zombies and to the player. */
const BLAST = { radius: 6.5, zombieDamage: 420, playerDamage: 60 };
const STEPS = ['step_0', 'step_1', 'step_2', 'step_3', 'step_4'];
const BEST_KEY = 'lld.best';

const $ = (id: string) => document.getElementById(id)!;
const _tmp = new THREE.Vector3();

export class Game {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private clock = new THREE.Clock();
  private assets = new Assets();
  private audio = new Audio();
  private input: Input;
  private level: Level;
  private player: Player;
  private weapons: Weapons;
  private zombies: ZombieManager;
  private effects: Effects;
  private pickups: Pickups;
  private body = new PlayerModel();
  /** Playable survivors (loaded on demand) and the one chosen on the select screen. */
  private survivors: SurvivorAssets;
  private survivor: SurvivorDef = loadSelectedSurvivor();
  private mods: Modifiers = resolveMods(this.survivor);
  private select: CharacterSelect;
  private thirdPerson = localStorage.getItem('lld.view') === 'tps';
  private hud = new HUD();
  /** Input profiles and their settings (localStorage). */
  private controls = new Controls();
  private forcedTouch = new URLSearchParams(location.search).has('touch');
  private touchCapable = this.forcedTouch || isTouchDevice() || navigator.maxTouchPoints > 0;
  /** The profile this page was started with; until the player chooses, phones and tablets get touch and computers the mouse controls. */
  private profile: ProfileId = this.forcedTouch ? 'touch' : this.controls.profileOr(isTouchDevice() ? 'touch' : 'mouse');
  /** Touch mode: on-screen controls instead of pointer lock (force with ?touch=1). */
  private touch = this.profile === 'touch';
  private aimAssist = new AimAssist();
  private tutorial = new Tutorial();
  private settingsUI: SettingsUI;
  private settingsFrom: 'menu' | 'pause' = 'menu';
  /** A normal run, or the training run. */
  private mode: 'run' | 'tutorial' = 'run';
  private touchUI: TouchControls;
  private menuCam: THREE.PerspectiveCamera;
  private intro: Intro;
  private menuT = 0;
  private menuTarget = new THREE.Vector3();

  private state: State = 'loading';
  private wave = 0;
  private plan!: WavePlan;
  private queue: ZombieKind[] = [];
  private spawnT = 0;
  private breakT = 0;
  private inBreak = true;
  private score = 0;
  private kills = 0;
  private headshots = 0;
  private shots = 0;
  private hits = 0;
  private time = 0;
  private deathT = 0;
  /** Barrels set off by another blast, with their fuse time. */
  private fuses: { e: Explosive; t: number }[] = [];
  /** Dev: grip debug overlay for both views (F9). */
  readonly gripDebug = {
    visible: false,
    setVisible: (on: boolean) => {
      this.gripDebug.visible = on;
      this.weapons.gripDebug.setVisible(on && !this.thirdPerson);
      this.body.gripDebug.setVisible(on && this.thirdPerson);
    },
  };

  constructor(container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.3;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.autoClear = false;
    container.appendChild(this.renderer.domElement);

    const aspect = window.innerWidth / window.innerHeight;
    this.input = new Input(this.renderer.domElement);
    this.applyControls();
    this.controls.onChange = () => this.applyControls();
    this.input.onLockError = () => this.lockFailed();
    this.level = new Level(this.assets);
    this.player = new Player(aspect);
    this.weapons = new Weapons(this.assets, this.audio);
    this.weapons.resize(aspect);
    this.zombies = new ZombieManager(this.assets, this.level, this.audio);
    this.effects = new Effects(this.assets);
    this.pickups = new Pickups(this.assets);
    this.menuCam = new THREE.PerspectiveCamera(60, aspect, 0.1, 220);
    this.touchUI = new TouchControls(this.input);
    this.intro = new Intro(this.audio);
    this.survivors = new SurvivorAssets(this.assets);
    this.select = new CharacterSelect(this.assets, this.survivors, this.audio, this.touch);
    this.select.attach(this.renderer.domElement);
    this.select.resize(window.innerWidth, window.innerHeight);
    this.select.onBack = () => this.backToMenu();
    this.select.onConfirmClick = () => this.confirmGesture();
    this.select.onConfirm = (def) => { void this.confirmSurvivor(def); };
    this.touchUI.onPause = () => { if (this.state === 'playing') this.pause(); };

    this.scene.background = new THREE.Color(0x06080d);
    this.scene.fog = new THREE.FogExp2(0x06080d, 0.034);
    this.scene.add(this.player.body, this.zombies.root, this.effects.root, this.pickups.root, this.body.root);
    this.body.root.visible = false;
    this.scene.add(this.body.gripDebug.group);

    const hemi = new THREE.HemisphereLight(0x3a4e78, 0x0c0907, 0.9);
    const moon = new THREE.DirectionalLight(0x8ea8de, 0.7);
    moon.position.set(-30, 50, 20);
    moon.castShadow = true;
    moon.shadow.mapSize.set(2048, 2048);
    const sc = moon.shadow.camera;
    sc.left = sc.bottom = -50; sc.right = sc.top = 50; sc.near = 10; sc.far = 140;
    moon.shadow.bias = -0.0008;
    moon.shadow.normalBias = 0.03;
    this.scene.add(hemi, moon);

    this.settingsUI = new SettingsUI(this.controls, () => this.activeProfile(), this.touchCapable, this.touch);
    this.settingsUI.onClose = () => this.showScreen(this.settingsFrom);
    this.settingsUI.onTutorial = () => this.startTraining();
    this.tutorial.onFinish = () => this.trainingDone();

    window.addEventListener('resize', () => this.resize());
    // touch has no pointer lock to lose: pause when the tab or app goes to the background
    document.addEventListener('visibilitychange', () => { if (document.hidden && this.state === 'playing' && this.touch) this.pause(); });
    this.wireUI();
    this.wireGameplay();
  }

  // ---------------------------------------------------------------- setup
  async init() {
    let audioDone = 0;
    let mLoaded = 0, mTotal = 1;
    const fill = $('load-fill'), text = $('load-text');
    const progress = () => {
      const k = (mLoaded + audioDone) / (mTotal + SFX.length);
      fill.style.width = `${Math.round(k * 100)}%`;
    };
    this.assets.onProgress = (l, t, url) => {
      mLoaded = l; mTotal = t;
      text.textContent = `Loading ${url.split('/').pop()}`;
      progress();
    };

    const env = this.assets.hdr('textures/env_night.hdr').then((t) => {
      t.mapping = THREE.EquirectangularReflectionMapping;
      this.scene.environment = t;
      this.scene.environmentIntensity = 0.18;
    }).catch(() => {});
    await Promise.all([
      env,
      this.level.build(this.scene),
      this.weapons.load(),
      this.pickups.load(),
      this.zombies.load(PRELOAD_ZOMBIES),
      this.audio.load(SFX, () => { audioDone++; progress(); }),
      this.body.loadGuns(this.assets).catch((e) => console.warn('third-person guns failed to load', e)),
    ]);
    // compile shaders up front so the first wave doesn't stutter
    this.spawnMenuHorde();
    this.renderer.compile(this.scene, this.menuCam);
    this.zombies.streamRest();

    $('loading').classList.add('hidden');
    this.showScreen('menu');
    this.state = 'menu';
    this.updateBest();
    this.intro.waitForStart(this.touch, () => {});
    this.renderer.setAnimationLoop(() => this.frame());
  }

  private wireUI() {
    const click = (id: string, fn: () => void, sound = 'ui_confirm') =>
      $(id).addEventListener('click', () => { this.audio.resume(); this.audio.play(sound, { volume: 0.5 }); fn(); });
    click('btn-play', () => this.playPressed(), 'ui_confirm');
    click('btn-training', () => this.trainingPressed());
    click('btn-retry', () => { this.mode = 'run'; this.begin(); });
    click('btn-resume', () => this.begin());
    if (this.touch) document.body.classList.add('is-touch');
    click('btn-controls', () => this.openSettings('menu'));
    click('btn-pause-controls', () => this.openSettings('pause'));
    // first Play on a computer: mouse or trackpad?
    document.querySelectorAll<HTMLElement>('.pick-card').forEach((c) => {
      const id = c.dataset.profile as ProfileId;
      c.innerHTML = `<span class="set-ico">${ICONS[id]}</span><span class="set-card-t">${PROFILE_LABELS[id].title}</span>` +
        `<span class="set-card-s">${PROFILE_LABELS[id].sub}</span>`;
      c.addEventListener('click', () => this.profilePicked(id));
    });
    click('pick-training', () => this.startTraining());
    click('pick-skip', () => this.openSelect());
    click('td-play', () => this.openSelect());
    click('td-again', () => this.startTraining());
    click('td-menu', () => this.showScreen('menu'));
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && !$('profile-pick').classList.contains('hidden')) this.showScreen('menu');
    });
    click('btn-credits', () => this.showScreen('credits'));
    click('btn-quit', () => this.toMenu());
    click('btn-menu', () => this.toMenu());
    document.querySelectorAll('.back').forEach((b) => b.addEventListener('click', () => this.showScreen('menu')));
    // a quiet tick on hover (mouse only; touch has no hover)
    document.querySelectorAll('.screen button').forEach((b) => b.addEventListener('pointerenter', (e) => {
      if ((e as PointerEvent).pointerType === 'mouse') this.audio.play('ui_move', { volume: 0.18, pitchVar: 0.05 });
    }));
    $('credits-body').innerHTML = CREDITS_HTML;
    const vol = $('vol') as HTMLInputElement;
    vol.value = localStorage.getItem('lld.vol') ?? '0.8';
    const apply = () => {
      this.audio.volume = +vol.value;
      localStorage.setItem('lld.vol', vol.value);
    };
    vol.oninput = apply;
    apply();

    this.input.onLockChange = (locked) => {
      if (locked) {
        this.audio.resume();
        if (this.state === 'menu' || this.state === 'gameover') this.startGame();
        else if (this.state === 'paused') this.resume();
      } else if (this.state === 'playing') this.pause();
    };
  }

  private wireGameplay() {
    this.weapons.onShot = (rays, def, muzzle) => {
      if (this.thirdPerson && this.body.loaded) { this.body.shot(def); muzzle = this.body.muzzleWorld(); }
      this.handleShot(rays, def, muzzle);
    };
    this.weapons.onChange = () => this.refreshAmmo();
    this.weapons.onLocked = (def) => {
      this.hud.toast(`${def.name}: unlocks at wave ${def.unlockWave}`, 1.6);
      this.audio.play('dryfire', { volume: 0.4 });
    };
    this.weapons.onSwitch = (def) => this.hud.toast(def.name, 0.9);
    this.zombies.onAttack = (z) => this.zombieHitsPlayer(z);
    this.zombies.onEmerge = (z, stage) => this.effects.emerge(z.position, stage);
    this.player.onStep = () => this.audio.play(STEPS, { volume: this.player.sprinting ? 0.35 : 0.22, pitchVar: 0.08 });
  }

  private showScreen(id: 'menu' | 'controls' | 'credits' | 'pause' | 'gameover' | 'profile-pick' | 'tutorial-done' | null) {
    for (const s of ['menu', 'controls', 'credits', 'pause', 'gameover', 'profile-pick', 'tutorial-done']) $(s).classList.toggle('hidden', s !== id);
  }

  // ---------------------------------------------------------------- controls
  /** The profile in use: the saved choice, except a switch to or from touch, which waits for a reload. */
  private activeProfile(): ProfileId {
    const p = this.controls.state.profile ?? this.profile;
    return (p === 'touch') !== this.touch ? this.profile : p;
  }

  private applyControls() {
    const id = this.activeProfile();
    const st = this.controls.settings(id);
    this.input.configure(id, st);
    this.aimAssist.enabled = st.aimAssist === 'balanced';
  }

  private openSettings(from: 'menu' | 'pause') {
    this.settingsFrom = from;
    document.getElementById('controls')!.classList.toggle('from-pause', from === 'pause');
    this.showScreen('controls');
    this.settingsUI.show();
  }

  /** The browser refused pointer lock: Chrome does this for about a second after Esc, and without a click. */
  private lockFailed() {
    const msg = 'The browser did not capture the pointer. Click again to continue.';
    if (this.state === 'paused') $('pause-msg').textContent = msg;
    else if (this.state === 'menu') $('best-score').textContent = msg;
  }

  private playPressed() {
    this.mode = 'run';
    if (!this.touch && !this.controls.chosen) { this.showPick(false); return; }
    this.openSelect();
  }

  private trainingPressed() {
    if (!this.touch && !this.controls.chosen) { this.showPick(true); return; }
    this.startTraining();
  }

  private pickThenTraining = false;
  private showPick(training: boolean) {
    this.pickThenTraining = training;
    $('profile-pick').querySelectorAll<HTMLElement>('.pick-step').forEach((el) => el.classList.toggle('hidden', el.dataset.step !== '1'));
    this.showScreen('profile-pick');
    $('profile-pick').querySelector<HTMLElement>('.pick-card[data-profile="trackpad"]')?.focus({ preventScroll: true });
  }

  private profilePicked(id: ProfileId) {
    this.controls.setProfile(id);
    this.audio.resume();
    this.audio.play('ui_confirm', { volume: 0.5 });
    if (this.pickThenTraining) { this.startTraining(); return; }
    if (id === 'trackpad' && !this.controls.state.tutorialDone) {
      $('profile-pick').querySelectorAll<HTMLElement>('.pick-step').forEach((el) => el.classList.toggle('hidden', el.dataset.step !== '2'));
      $('pick-training').focus({ preventScroll: true });
      return;
    }
    this.openSelect();
  }

  /** Training run with the current survivor. Must run inside a click (pointer lock). */
  private startTraining() {
    if (this.state === 'paused' || this.state === 'playing') return;
    this.mode = 'tutorial';
    if (this.state !== 'menu' && this.state !== 'gameover') this.state = 'menu';
    // training skips the survivor select, which is where the third-person body is loaded: load it here,
    // and keep the player's saved view (startGame falls back to first person until the body is ready)
    const wantTps = localStorage.getItem('lld.view') === 'tps';
    if (!this.body.loaded) {
      void this.body.setSurvivor(this.survivors, this.survivor).then(() => {
        this.survivors.releaseExcept(this.survivor.id);
        if (this.mode === 'tutorial' && (this.state === 'playing' || this.state === 'paused')) this.setView(wantTps);
        else localStorage.setItem('lld.view', wantTps ? 'tps' : 'fps');
      }).catch((e) => console.warn('third-person body failed to load', e));
    }
    this.begin();
  }

  private trainingDone() {
    this.controls.state.tutorialDone = true;
    this.controls.save();
    this.mode = 'run';
    this.input.unlock();
    this.toMenu();
    this.showScreen('tutorial-done');
    $('td-play').focus({ preventScroll: true });
  }

  /** Practice targets for training: slow walkers in view, in the open, that cannot hurt the player. */
  private spawnTrainingTargets(n: number) {
    const p = this.player.position;
    const fwd = new THREE.Vector3(0, 0, -1).applyAxisAngle(new THREE.Vector3(0, 1, 0), this.player.yaw);
    let placed = 0;
    for (let tries = 0; tries < 80 && placed < n; tries++) {
      const q = this.level.randomOpenPoint(p, 7);
      if (!q || q.distanceTo(p) > 18) continue;
      const dir = q.clone().sub(p).setY(0).normalize();
      if (tries < 50 && dir.dot(fwd) < Math.cos(1.0)) continue; // prefer in front of the player
      const eye = p.clone().setY(1.6), to = q.clone().setY(1.4).sub(eye), len = to.length();
      if (tries < 65 && this.level.raycast(new THREE.Ray(eye, to.normalize()), len)) continue;
      if (this.zombies.spawn('walker', q, false, 0.6, 0.35)) placed++;
    }
    return placed;
  }

  // ---------------------------------------------------------------- states
  /** Play / retry / resume: pointer lock on desktop (its callback starts the game); direct start on touch. */
  private begin() {
    if (!this.touch) { this.input.lock(); return; }
    this.audio.resume();
    const el = document.documentElement;
    if (!document.fullscreenElement && el.requestFullscreen) el.requestFullscreen().catch(() => {});
    this.input.touchActive = true;
    if (this.state === 'paused') this.resume(); else this.startGame();
  }

  /** Play: the survivor select screen, staged in its own little scene. */
  private openSelect() {
    if (this.state !== 'menu' && this.state !== 'gameover') return;
    this.mode = 'run';
    this.state = 'select';
    this.intro.hide();
    this.showScreen(null);
    this.hud.show(false);
    void this.select.open(this.survivor);
  }

  private backToMenu() {
    this.state = 'menu';
    this.intro.show();
    this.showScreen('menu');
    this.updateBest();
  }

  /** Confirm was clicked: things that must happen inside the user's gesture. */
  private confirmGesture() {
    this.audio.resume();
    if (!this.touch) { this.input.lock(); return; }
    const el = document.documentElement;
    if (!document.fullscreenElement && el.requestFullscreen) el.requestFullscreen().catch(() => {});
  }

  /** The select screen's closing shot has played: become this survivor and start the run. */
  private async confirmSurvivor(def: SurvivorDef) {
    this.survivor = def;
    saveSelectedSurvivor(def.id);
    try {
      await this.body.setSurvivor(this.survivors, def);
    } catch (e) {
      console.warn('third-person body failed to load', e);
    }
    this.survivors.releaseExcept(def.id);
    if (this.touch) this.input.touchActive = true;
    this.startGame();
    // desktop: if the pointer was not captured (refused, or Esc during the closing shot), wait on the pause screen
    if (!this.touch && !this.input.locked) this.pause();
  }

  /** The chosen survivor's class modifiers go to the systems that use them. */
  private applySurvivor() {
    this.mods = resolveMods(this.survivor);
    this.player.mods = this.mods;
    this.weapons.mods = this.mods;
  }

  private setTouchUI(on: boolean) {
    if (!this.touch) return;
    this.input.touchActive = on;
    this.touchUI.show(on);
  }

  private startGame() {
    this.intro.hide();
    this.setTouchUI(true);
    this.state = 'playing';
    this.showScreen(null);
    this.hud.reset();
    this.hud.show(true);
    this.zombies.clear();
    this.pickups.clear();
    this.effects.reset();
    this.level.resetExplosives();
    this.fuses = [];
    this.applySurvivor();
    this.player.reset(this.level.playerSpawn);
    this.player.flashlight.visible = true;
    this.weapons.reset();
    this.body.reset();
    this.setView(this.thirdPerson);
    this.wave = 0;
    this.score = this.kills = this.headshots = this.shots = this.hits = 0;
    this.time = 0;
    this.deathT = 0;
    this.queue = [];
    this.inBreak = true;
    this.breakT = 3;
    this.hud.setScore(0);
    this.hud.setWave(1, 0);
    this.audio.loop('amb_city', 0.25);
    this.audio.loop('amb_wind', 0.18);
    this.audio.playMusic('music_calm', 0.6);
    if (this.mode === 'tutorial') {
      this.breakT = Infinity;
      this.hud.showBanner('Training', 'Learn the controls', 2.2);
      const id = this.activeProfile();
      this.tutorial.start({
        player: this.player, weapons: this.weapons, input: this.input, profile: id, settings: this.controls.settings(id),
        spawnTargets: (n) => this.spawnTrainingTargets(n),
      });
      this.updateWaveHud();
    } else {
      this.tutorial.stop();
      this.hud.showBanner('Hold the district', 'They are coming', 2.6);
    }
    this.clock.getDelta();
  }

  private pause() {
    this.state = 'paused';
    this.setTouchUI(false);
    this.input.releaseAll();
    $('pause-msg').textContent = '';
    this.showScreen('pause');
  }

  private resume() {
    $('pause-msg').textContent = '';
    this.state = 'playing';
    this.setTouchUI(true);
    this.showScreen(null);
    this.clock.getDelta();
  }

  /** First person (viewmodel) or over-the-shoulder (full body). */
  private setView(tps: boolean) {
    if (tps && !this.body.loaded) tps = false;
    this.thirdPerson = tps;
    localStorage.setItem('lld.view', tps ? 'tps' : 'fps');
    this.player.thirdPerson = tps;
    this.weapons.hidden = tps;
    this.body.root.visible = tps;
    if (this.gripDebug.visible) this.gripDebug.setVisible(true);
  }

  private toMenu() {
    this.state = 'menu';
    this.tutorial.stop();
    this.mode = 'run';
    this.body.root.visible = false;
    this.setTouchUI(false);
    this.hud.show(false);
    this.zombies.clear();
    this.pickups.clear();
    this.audio.stopLoop('heartbeat');
    this.audio.playMusic('music_menu', 0.7);
    this.spawnMenuHorde();
    this.intro.show();
    this.showScreen('menu');
    this.updateBest();
  }

  private gameOver() {
    this.state = 'gameover';
    this.setTouchUI(false);
    this.deathT = 0;
    this.audio.play('player_death', { volume: 0.9 });
    this.audio.play('stinger_gameover', { volume: 0.8 });
    this.audio.playMusic(null);
    this.audio.stopLoop('heartbeat');
    const best = Math.max(this.score, +(localStorage.getItem(BEST_KEY) ?? 0));
    localStorage.setItem(BEST_KEY, String(best));
    const acc = this.shots ? Math.round((this.hits / this.shots) * 100) : 0;
    const mins = Math.floor(this.time / 60), secs = Math.floor(this.time % 60);
    $('go-stats').innerHTML =
      `Survived to <b>wave ${this.wave}</b> · <b>${this.score.toLocaleString('en-US')}</b> points<br>` +
      `${this.kills} kills · ${this.headshots} headshots · ${acc}% accuracy · ${mins}:${String(secs).padStart(2, '0')}<br>` +
      `Best: ${best.toLocaleString('en-US')}`;
    setTimeout(() => {
      if (this.state !== 'gameover') return;
      this.input.unlock();
      this.setTouchUI(false);
      this.hud.show(false);
      this.showScreen('gameover');
    }, 2600);
  }

  private updateBest() {
    const best = +(localStorage.getItem(BEST_KEY) ?? 0);
    $('best-score').textContent = best ? `Best score: ${best.toLocaleString('en-US')}` : '';
  }

  private spawnMenuHorde() {
    this.zombies.clear();
    for (let i = 0; i < 6; i++) {
      const p = this.level.randomOpenPoint(new THREE.Vector3(), 4) ?? new THREE.Vector3(i * 2, 0, 8);
      this.zombies.spawn('walker', p, false, 1, 0.8);
    }
  }

  // ---------------------------------------------------------------- waves
  private startWave(n: number) {
    this.wave = n;
    this.plan = wavePlan(n);
    const p = this.plan;
    const runners = Math.round(p.total * p.runnerShare);
    const walkers = p.total - runners - p.brutes;
    const q: ZombieKind[] = [...Array(walkers).fill('walker'), ...Array(runners).fill('runner')];
    for (let i = q.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [q[i], q[j]] = [q[j], q[i]]; }
    // brutes arrive in the second half of the wave
    for (let i = 0; i < p.brutes; i++) q.splice(Math.floor(q.length * (0.4 + Math.random() * 0.6)), 0, 'brute');
    this.queue = q;
    this.spawnT = 1;
    this.inBreak = false;
    this.hud.showBanner(`Wave ${n}`, n === 1 ? 'Survive until dawn' : '', 2.4);
    this.audio.play('stinger_wave', { volume: 0.7 });
    this.audio.play('horde_distant', { volume: 0.5 });
    this.audio.playMusic('music_combat', 0.55);
    for (const w of this.weapons.unlockForWave(n)) {
      const key = ['pistol', 'shotgun', 'rifle'].indexOf(w.id) + 1;
      this.hud.toast(`${w.name} unlocked: press ${key}`, 4);
      this.audio.play('pickup', { volume: 0.7 });
    }
    this.updateWaveHud();
  }

  private updateWaves(dt: number) {
    if (this.inBreak) {
      this.breakT -= dt;
      if (this.breakT <= 0) this.startWave(this.wave + 1);
      return;
    }
    this.spawnT -= dt;
    if (this.queue.length && this.spawnT <= 0 && this.zombies.aliveCount < this.plan.maxAlive) {
      if (this.spawnOne(this.queue[0])) this.queue.shift();
      this.spawnT = this.plan.spawnInterval * (0.6 + Math.random() * 0.8);
      this.updateWaveHud();
    }
    if (!this.queue.length && this.zombies.aliveCount === 0) {
      const bonus = this.wave * 250;
      this.addScore(bonus);
      this.inBreak = true;
      this.breakT = WAVE_BREAK;
      this.weapons.refillAll();
      this.player.heal(25);
      this.hud.showBanner(`Wave ${this.wave} cleared`, `+${bonus} · supplies restocked`, 3);
      this.audio.playMusic('music_calm', 0.6);
    }
  }

  private spawnOne(kind: ZombieKind): boolean {
    const pp = this.player.position;
    let pos: THREE.Vector3 | null = null;
    let rise: RiseMode = false;
    if (Math.random() < 0.35 && kind !== 'brute') {
      // clawing up out of the broken ground by a rubble pile, else getting up off the street
      pos = this.level.emergePoint(pp, 16);
      rise = pos ? 'emerge' : false;
      if (!pos) { pos = this.level.randomOpenPoint(pp, 16); rise = !!pos; }
    }
    if (!pos) {
      const far = this.level.edgeSpawns.filter((s) => s.distanceTo(pp) > 18);
      const pool = far.length ? far : this.level.edgeSpawns;
      pos = pool[(Math.random() * pool.length) | 0].clone();
      pos.x += (Math.random() - 0.5) * 2;
      pos.z += (Math.random() - 0.5) * 2;
    }
    return !!this.zombies.spawn(kind, pos, rise, this.plan.healthMult, this.plan.speedMult);
  }

  private updateWaveHud() {
    if (this.mode === 'tutorial') {
      $('wave-label').textContent = 'TRAINING';
      $('zombies-left').textContent = 'NO DAMAGE';
      return;
    }
    this.hud.setWave(Math.max(1, this.wave), this.queue.length + this.zombies.aliveCount);
  }

  // ---------------------------------------------------------------- combat
  private handleShot(rays: THREE.Ray[], def: WeaponDef, muzzle: THREE.Vector3) {
    this.shots++;
    this.effects.muzzleFlash(muzzle, def.pellets > 1 ? 1.4 : 1);
    this.effects.muzzleSmoke(muzzle);
    const hits = new Map<Zombie, { dmg: number; head: boolean; point: THREE.Vector3; dir: THREE.Vector3; region: HitRegion }>();
    const barrels = new Map<Explosive, number>();
    rays.forEach((ray, i) => {
      const wall = this.level.raycast(ray, def.range);
      const maxD = wall ? wall.dist : def.range;
      const z = this.zombies.hitscan(ray, maxD);
      const end = z ? z.point : wall ? wall.point : ray.at(def.range, new THREE.Vector3());
      if (def.id === 'rifle' || (def.id === 'pistol' && Math.random() < 0.5) || (def.pellets > 1 && i < 3)) this.effects.tracer(muzzle, end);
      if (z) {
        const falloff = def.pellets > 1 ? Math.max(0.35, 1 - Math.max(0, z.dist - 8) / def.range) : 1;
        const dmg = def.damage * this.mods.damage * (z.head ? def.headshotMult : 1) * falloff;
        const h = hits.get(z.zombie);
        if (h) { h.dmg += dmg; h.head ||= z.head; if (h.region === 'torso') h.region = z.region; } else hits.set(z.zombie, { dmg, head: z.head, point: z.point, dir: ray.direction.clone(), region: z.region });
        this.effects.bloodHit(z.point, ray.direction, def.pellets > 1 ? 0.35 : 1, z.head);
      } else if (wall) {
        this.effects.wallHit(wall.point, wall.normal);
        const barrel = this.level.explosiveFor(wall.box);
        if (barrel) barrels.set(barrel, (barrels.get(barrel) ?? 0) + def.damage);
      }
    });
    for (const [b, dmg] of barrels) {
      b.hp -= dmg;
      if (b.hp <= 0) this.explode(b);
    }
    let anyKill = false;
    for (const [zombie, h] of hits) {
      const killed = zombie.damage(h.dmg, h.head, h.dir, h.dmg >= def.staggerDamage, h.region);
      if (killed) {
        anyKill = true;
        this.onKill(zombie, h.head, h.point);
      }
    }
    if (hits.size) {
      this.hits++;
      this.hud.hit(anyKill);
    }
  }

  private explode(e: Explosive) {
    if (!e.alive) return;
    this.level.removeExplosive(e);
    const at = e.pos;
    this.effects.explosion(at);
    this.audio.play('explosion', { at: at.clone(), volume: 1, pitchVar: 0.06 });
    const R = BLAST.radius;
    let kills = 0;
    for (const z of this.zombies.zombies) {
      if (!z.alive) continue;
      const d = z.position.distanceTo(_tmp.set(at.x, z.position.y, at.z));
      if (d > R) continue;
      const k = 1 - d / R;
      const dir = z.position.clone().sub(at).setY(0.4).normalize();
      if (z.damage(BLAST.zombieDamage * (0.25 + 0.75 * k), false, dir, true)) {
        kills++;
        this.onKill(z, false, z.position.clone().setY(1));
      }
    }
    if (kills) this.hud.hit(true);
    if (kills >= 3) this.hud.toast(`MULTI-KILL ×${kills}`, 1.5);
    // the player
    const pd = this.player.position.distanceTo(_tmp.set(at.x, this.player.position.y, at.z));
    this.player.addShake(THREE.MathUtils.clamp(1.4 - pd / 18, 0.15, 1));
    if (pd < R && this.state === 'playing' && this.player.alive && this.mode !== 'tutorial') {
      const k = 1 - pd / R;
      this.player.hurt(BLAST.playerDamage * k * k + 5);
      this.hud.flashDamage();
      this.audio.play(['hurt_1', 'hurt_2', 'hurt_3'], { volume: 0.6 });
      this.player.velocity.addScaledVector(this.player.position.clone().sub(at).setY(0).normalize(), 7 * k);
      if (!this.player.alive) { this.body.transformOnDeath = false; this.gameOver(); }
    }
    // nearby barrels go up a moment later
    for (const o of this.level.explosives) {
      if (o.alive && o !== e && o.pos.distanceTo(at) < R * 0.75 && !this.fuses.some((f) => f.e === o)) {
        this.fuses.push({ e: o, t: 0.15 + Math.random() * 0.2 });
      }
    }
  }

  private updateFuses(dt: number) {
    for (let i = this.fuses.length - 1; i >= 0; i--) {
      const f = this.fuses[i];
      if ((f.t -= dt) > 0) continue;
      this.fuses.splice(i, 1);
      this.explode(f.e);
    }
  }

  private onKill(z: Zombie, head: boolean, at: THREE.Vector3) {
    this.kills++;
    if (this.mode === 'tutorial') this.tutorial.onKill();
    if (head) this.headshots++;
    const pts = z.def.score + (head ? 50 : 0);
    this.addScore(pts);
    this.hud.kill(`${head ? 'HEADSHOT ' : ''}+${pts}`, head);
    this.audio.play(['z_death_1', 'z_death_2', 'z_death_3', 'z_death_4'], { at: z.position.clone().setY(1.5), volume: 0.8, pitchVar: 0.1 });
    if (head) {
      this.audio.play(['gore_1', 'gore_2'], { at, volume: 0.7 });
      this.effects.bloodHit(at, new THREE.Vector3(0, 0.6, 0), 1.5, true);
    }
    setTimeout(() => this.effects.bloodPool(z.position), 900);
    const r = Math.random();
    if (r < DROP_CHANCE.medkit && this.player.health < this.player.maxHealth) this.pickups.spawn('medkit', z.position);
    else if (r < DROP_CHANCE.medkit + DROP_CHANCE.ammo) this.pickups.spawn('ammo', z.position);
    this.updateWaveHud();
  }

  private zombieHitsPlayer(z: Zombie) {
    if (this.state !== 'playing' || !this.player.alive || this.mode === 'tutorial') return;
    this.player.hurt(z.def.damage);
    this.hud.flashDamage();
    this.audio.play(['hurt_1', 'hurt_2', 'hurt_3'], { volume: 0.6, pitchVar: 0.05 });
    this.audio.play('swing', { volume: 0.4 });
    // knock the camera away from the hit
    const dir = this.player.position.clone().sub(z.position).setY(0).normalize();
    this.player.velocity.addScaledVector(dir, 3);
    if (!this.player.alive) this.gameOver();
  }

  private addScore(n: number) {
    this.score += n;
    this.hud.setScore(this.score);
  }

  private refreshAmmo() {
    const w = this.weapons;
    const a = w.ammo(w.current);
    this.hud.setAmmo(w.current, a.mag, a.reserve, (id) => w.isUnlocked(id));
  }

  // ---------------------------------------------------------------- loop
  private frame() {
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const cam = this.state === 'menu' || this.state === 'loading' ? this.menuCam : this.player.camera;

    if (this.state === 'select') {
      this.select.update(dt);
      this.audio.updateListener(this.select.camera);
      this.renderer.clear();
      this.renderer.render(this.select.scene, this.select.camera);
      this.input.endFrame();
      return;
    }
    if (this.state === 'playing') this.updatePlaying(dt);
    else if (this.state === 'gameover') this.updateDead(dt);
    else if (this.state === 'menu') this.updateMenu(dt);

    if (this.state !== 'paused') {
      this.level.update(dt);
      this.effects.update(dt);
    }
    this.audio.updateListener(cam);

    // the title clip covers the menu scene: skip drawing it (the canvas keeps its last frame)
    if ((this.state === 'menu' || this.state === 'loading') && this.intro.covering) return;
    this.renderer.clear();
    this.renderer.render(this.scene, cam);
    if ((this.state === 'playing' || this.state === 'paused') && !this.thirdPerson) {
      this.renderer.clearDepth();
      this.renderer.render(this.weapons.scene, this.weapons.camera);
    }
  }

  private updatePlaying(dt: number) {
    const input = this.input;
    this.time += dt;
    input.update();
    if (input.act('flashlight')) {
      this.player.flashlightOn = !this.player.flashlightOn;
      this.player.flashlight.intensity = this.player.flashlightOn ? 140 : 0;
      this.audio.play('ui_move', { volume: 0.5, rate: 1.4 });
    }
    if (import.meta.env.DEV && input.hit('F9')) this.gripDebug.setVisible(!this.gripDebug.visible);
    if (input.act('view')) {
      this.setView(!this.thirdPerson);
      this.audio.play('ui_move', { volume: 0.4 });
    }
    const look = input.look(dt, this.player.aiming);
    this.aimAssist.apply(dt, look, this.player, this.zombies.zombies, this.level);
    this.player.update(dt, input, this.level, look);
    this.weapons.update(dt, input, this.player);
    this.updateBody(dt);
    this.zombies.update(dt, this.player.position);
    this.updateFuses(dt);
    if (this.mode === 'tutorial') this.tutorial.update(dt);
    else this.updateWaves(dt);
    for (const kind of this.pickups.update(dt, this.player.position)) {
      this.audio.play('pickup', { volume: 0.7 });
      if (kind === 'ammo') { this.weapons.addAmmo(this.mods.ammoPickup); this.hud.toast('+ Ammo'); }
      else { this.player.bandage(35 * this.mods.medkitHeal); this.hud.toast('+ Health'); }
    }

    // low-health heartbeat
    if (this.player.health < 35) this.audio.loop('heartbeat', 0.7 * (1 - this.player.health / 35) + 0.2);
    else this.audio.stopLoop('heartbeat');

    const h = window.innerHeight;
    const spread = this.weapons.spreadNow(this.player);
    const px = (Math.tan(spread) / Math.tan(THREE.MathUtils.degToRad(this.player.camera.fov / 2))) * (h / 2);
    this.hud.setSpread(Math.max(4, px + 4), this.weapons.adsAmount);
    this.hud.setHealth(this.player.health, this.player.maxHealth);
    this.hud.setStamina(this.player.stamina / PLAYER.staminaMax);
    this.hud.update(dt);
    input.endFrame();
  }

  private updateBody(dt: number) {
    if (!this.thirdPerson) return;
    const p = this.player, w = this.weapons;
    this.body.setWeapon(w.current);
    this.body.update(dt, {
      position: p.position, yaw: p.yaw, pitch: p.pitch, velocity: p.velocity, wish: p.wishVelocity, onGround: p.onGround, sprinting: p.sprinting,
      alive: p.alive, reloadK: w.reloadK, switchK: w.switchK, bandaging: p.bandaging,
    });
  }

  private updateDead(dt: number) {
    this.deathT += dt;
    if (this.thirdPerson) {
      // watch the body fall from a little further back
      this.updateBody(dt);
      this.player.camera.position.z = THREE.MathUtils.damp(this.player.camera.position.z, 4, 1.5, dt);
      this.zombies.update(dt, this.player.position);
      this.hud.update(dt);
      this.input.endFrame();
      return;
    }
    const head = this.player.head;
    head.position.y = THREE.MathUtils.damp(head.position.y, 0.35, 3, dt);
    this.player.camera.rotation.z = THREE.MathUtils.damp(this.player.camera.rotation.z, 0.9, 2.5, dt);
    head.rotation.x = THREE.MathUtils.damp(head.rotation.x, 0.25, 2, dt);
    this.zombies.update(dt, this.player.position);
    this.hud.update(dt);
    this.input.endFrame();
  }

  private updateMenu(dt: number) {
    this.menuT += dt * 0.05;
    const r = 16;
    this.menuCam.position.set(Math.cos(this.menuT) * r, 3.2, Math.sin(this.menuT) * r);
    this.menuCam.lookAt(0, 1.4, 0);
    this.menuTarget.set(Math.cos(this.menuT * 3) * 6, 0, Math.sin(this.menuT * 3) * 6);
    this.zombies.update(dt, this.menuTarget);
    this.input.endFrame();
  }

  private resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h);
    for (const c of [this.player.camera, this.menuCam]) { c.aspect = w / h; c.updateProjectionMatrix(); }
    this.weapons.resize(w / h);
    this.select.resize(w, h);
  }
}
