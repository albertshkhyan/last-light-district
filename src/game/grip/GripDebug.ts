import * as THREE from 'three';
import type { HandRig } from './HandRig';
import { FINGERS, HANDS, type Hand } from './types';

const COLORS: Record<Hand, number> = { right: 0x30d0ff, left: 0xffa030 };
/** Fingertip markers: thumb red, index green, middle blue, ring yellow, little finger magenta. */
const TIP_COLORS = [0xff3030, 0x30ff30, 0x3070ff, 0xffff30, 0xff30ff];

/**
 * Debug view of a HandRig: palm sockets (axes), the palm frame the hand actually reached (axes), wrist IK targets,
 * elbows and their pole targets, and a readout of hand-to-socket distances. Drawn on top of everything.
 */
export class GripDebug {
  readonly group = new THREE.Group();
  private parts: Record<Hand, {
    socket: THREE.AxesHelper; palm: THREE.AxesHelper; target: THREE.Mesh; elbow: THREE.Mesh; pole: THREE.Mesh;
    lines: THREE.LineSegments; tips: THREE.Mesh[];
  }>;
  private label: HTMLDivElement | null = null;

  constructor(size = 0.04) {
    this.group.name = 'GripDebug';
    this.group.visible = false;
    this.group.renderOrder = 1000;
    const onTop = <T extends THREE.Material>(m: T) => { m.depthTest = false; m.depthWrite = false; m.transparent = true; return m; };
    const make = (hand: Hand) => {
      const c = COLORS[hand];
      const ball = (r: number, color: number) => new THREE.Mesh(new THREE.SphereGeometry(r, 10, 8), onTop(new THREE.MeshBasicMaterial({ color })));
      const socket = new THREE.AxesHelper(size * 1.4);
      const palm = new THREE.AxesHelper(size * 0.8);
      onTop(socket.material as THREE.Material);
      onTop(palm.material as THREE.Material);
      const lines = new THREE.LineSegments(new THREE.BufferGeometry(), onTop(new THREE.LineBasicMaterial({ color: c })));
      lines.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6 * 3), 3));
      lines.frustumCulled = false;
      const tips = TIP_COLORS.map((tc) => ball(size * 0.09, tc));
      const p = { socket, palm, target: ball(size * 0.18, c), elbow: ball(size * 0.22, c), pole: ball(size * 0.14, 0xff40ff), lines, tips };
      for (const o of [socket, palm, p.target, p.elbow, p.pole, lines, ...tips]) { o.renderOrder = 1000; this.group.add(o); }
      return p;
    };
    this.parts = { right: make('right'), left: make('left') };
  }

  setVisible(on: boolean) {
    this.group.visible = on;
    if (on && !this.label) {
      this.label = document.createElement('div');
      this.label.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:50;font:12px/1.4 ui-monospace,monospace;color:#cfe;'
        + 'background:rgba(0,0,0,.6);padding:6px 8px;border-radius:4px;pointer-events:none;white-space:pre';
      document.body.appendChild(this.label);
    }
    if (this.label) this.label.style.display = on ? '' : 'none';
  }

  get visible() { return this.group.visible; }

  /** Copy the rig's last pose into the helpers. The helpers' parent must have an identity world transform. */
  update(rig: HandRig, title = '') {
    if (!this.group.visible) return;
    const rows: string[] = [title];
    for (const h of HANDS) {
      const d = rig.diag[h], p = this.parts[h];
      p.socket.position.copy(d.socket); p.socket.quaternion.copy(d.socketQ);
      p.palm.position.copy(d.palm); p.palm.quaternion.copy(d.palmQ);
      p.target.position.copy(d.wristTarget);
      p.elbow.position.copy(d.elbow);
      p.pole.position.copy(d.pole);
      const a = p.lines.geometry.getAttribute('position') as THREE.BufferAttribute;
      const seg = [d.shoulder, d.elbow, d.elbow, d.wrist, d.elbow, d.pole];
      seg.forEach((v, i) => a.setXYZ(i, v.x, v.y, v.z));
      a.needsUpdate = true;
      FINGERS.forEach((f, i) => {
        const last = rig.arms[h].fingers[f][2].bone;
        const leaf = last.children.find((c) => (c as THREE.Bone).isBone) ?? last;
        leaf.getWorldPosition(p.tips[i].position);
      });
      for (const o of [p.socket, p.palm, p.target, p.elbow, p.pole, p.lines, ...p.tips]) o.visible = rig.enabled[h];
      rows.push(`${h.padEnd(5)} palm→socket ${(d.error * 1000).toFixed(1).padStart(5)} mm  wrist→target ${(d.wrist.distanceTo(d.wristTarget) * 1000).toFixed(1).padStart(5)} mm`
        + `  elbow ${d.elbowFlex.toFixed(0).padStart(3)}°  wrist ${d.wristBend.toFixed(0).padStart(3)}°${d.overreach > 1e-3 ? `  OUT OF REACH ${(d.overreach * 100).toFixed(1)} cm` : ''}`);
    }
    if (this.label) this.label.textContent = rows.filter(Boolean).join('\n');
  }

  dispose() { this.label?.remove(); this.group.removeFromParent(); }
}
