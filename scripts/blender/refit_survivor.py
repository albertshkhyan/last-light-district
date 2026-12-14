"""Refit a rigged survivor's joints onto its own anatomy and re-skin it (survivor rig overhaul, milestone 1).

usage: blender -b --factory-startup -P refit_survivor.py -- <rigged.glb> <out_dir> <name> [joints|full]

Input is a survivor already rigged by rig_survivor.py (the UAL 65-bone skeleton, warped onto the body). The original
Meshy sources are gone, so the rigged mesh is the source: its geometry, UVs and materials are kept as they are.
Writes <out_dir>/<name>.glb and <name>_lite.glb (full mode), <out_dir>/_checks/<name>/ (renders, fit.json).

What it changes, and why (qa/rig-m1/REPORT.md has the measurements):
  * Joints. rig_survivor.py moves the mannequin's joints with a handful of landmarks (shoulder line, arm slope, torso
    width, stance), so elbows and knees land at the mannequin's proportions, not the body's: the wrist pivot sits up
    inside the sleeve, the shoulders and elbows ~5 cm in front of the arm, the hips wide. Here every limb joint is
    placed from exact cross-sections of the mesh: the limb's centre line (loop area centroids), the elbow where the
    upper-arm and forearm centre lines meet, the wrist at the narrowest section between cuff and palm, the knuckles at
    the palm length that hand length implies, hips and knees on the leg's centre line.
  * Bone names, hierarchy and count are unchanged. Each moved bone keeps its axes: its old Z axis is turned by the same
    rotation as its direction changed (as hand_fit.fix_rolls does), so code that relies on bone axes keeps working.
  * Weights (full mode): see skin() below.
The input file is never written to.
"""
import bpy, sys, os, json, math
import numpy as np
from mathutils import Vector, Matrix
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mesh_sections import Slicer, section

argv = sys.argv[sys.argv.index('--') + 1:]
SRC, OUTDIR, NAME = argv[:3]
MODE = argv[3] if len(argv) > 3 else 'full'
CHECK = os.path.join(OUTDIR, '_checks', NAME)
os.makedirs(CHECK, exist_ok=True)
TRIS_LITE = int(os.environ.get('TRIS_LITE', '20000'))
LOG = {}
GEO = {}   # per limb: fitted joints, centre-line directions, the cut where the limb leaves the torso (for skin())

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
bpy.ops.import_scene.gltf(filepath=SRC)
arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
body = max([o for o in bpy.data.objects if o.type == 'MESH'], key=lambda o: len(o.data.vertices))
if arm.animation_data: arm.animation_data_clear()
assert arm.matrix_world == Matrix(), 'armature object must be untransformed'
V = np.array([body.matrix_world @ v.co for v in body.data.vertices], np.float64)
SL = Slicer(V, [p.vertices[:] for p in body.data.polygons])
FINGERS = ('thumb', 'index', 'middle', 'ring', 'pinky')

# ---------------------------------------------------------------- the old joints
bpy.context.view_layer.objects.active = arm
bpy.ops.object.mode_set(mode='EDIT')
EB = arm.data.edit_bones
OLD = {b.name: (np.array(b.head), np.array(b.tail), Vector(b.z_axis), b.roll) for b in EB}
NEW = {n: [h.copy(), t.copy()] for n, (h, t, _, _) in OLD.items()}
J = lambda n: OLD[n][0]
unit = lambda v: v / np.linalg.norm(v)


def stations(points, step=0.01, pre=0.0, post=0.0):
    """Cross-sections along a polyline of joints: (arc length, plane point, plane normal, centroid, radius, loop)."""
    out, acc = [], 0.0
    for i, (a, b) in enumerate(zip(points[:-1], points[1:])):
        L = np.linalg.norm(b - a); d = (b - a) / L
        u = -pre if i == 0 else 0.0
        end = L + (post if i == len(points) - 2 else 0.0)
        while u < end:
            c = a + d * u
            s = section(SL, c, d)
            if s:
                cen, r, loop = s
                q = loop - cen; q -= np.outer(q @ d, d)
                # width: the loop's largest spread across the limb
                w = float(np.max(np.linalg.norm(q[:, None, :] - q[None, ::3, :], axis=2))) if len(q) < 1500 else 2 * r
                out.append(dict(s=acc + u, c=c, n=d, cen=cen, r=r, w=w))
            u += step
        acc += L
    return out


def fit_line(P):
    P = np.asarray(P); m = P.mean(0)
    _, _, vt = np.linalg.svd(P - m); d = vt[0]
    return m, d


def closest(m1, d1, m2, d2):
    """Midpoint of the closest approach of two lines, and the gap."""
    w = m1 - m2; a, b, c, d_, e = d1 @ d1, d1 @ d2, d2 @ d2, d1 @ w, d2 @ w
    den = a * c - b * b
    if abs(den) < 1e-9: return None, None
    t1 = (b * e - c * d_) / den; t2 = (a * e - b * d_) / den
    p1, p2 = m1 + d1 * t1, m2 + d2 * t2
    return (p1 + p2) / 2, float(np.linalg.norm(p1 - p2))


def on_line(m, d, p):
    return m + d * ((p - m) @ d)


# ---------------------------------------------------------------- arms
def fit_arm(s):
    sgn = 1 if s == 'l' else -1
    chain = [J(f'upperarm_{s}'), J(f'lowerarm_{s}'), J(f'hand_{s}'), J(f'middle_01_{s}')]
    st = stations(chain, post=0.06)
    # the arm proper: loops near the arm's own size (sections through the armpit pick up the torso)
    r_med = np.median([x['r'] for x in st if 0.3 < x['s'] / st[-1]['s'] < 0.6])
    arm_st = [x for x in st if x['r'] < 1.4 * r_med]
    first = next(i for i, x in enumerate(arm_st) if x['s'] > 0.03)
    arm_st = arm_st[first:]
    L_old_w = np.linalg.norm(chain[1] - chain[0]) + np.linalg.norm(chain[2] - chain[1])
    L_old_k = L_old_w + np.linalg.norm(chain[3] - chain[2])
    # wrist: the narrowest section between the sleeve and the palm (the glove's wrist)
    win = [x for x in arm_st if L_old_w - 0.03 < x['s'] < L_old_k - 0.035]
    wr = min(win, key=lambda x: x['w'])
    W = wr['cen']
    # upper arm / forearm centre lines: the break that fits two lines best is the elbow
    pts = [x for x in arm_st if x['s'] < wr['s'] - 0.05 and x['s'] > 0.02]
    P = np.array([x['cen'] for x in pts]); S = np.array([x['s'] for x in pts])
    best = None
    for k in range(4, len(P) - 4):
        m1, d1 = fit_line(P[:k]); m2, d2 = fit_line(P[k:])
        res = sum(np.linalg.norm((p - m1) - np.outer((p - m1) @ d1, d1), axis=1).sum() for p in [P[:k]]) + \
              np.linalg.norm((P[k:] - m2) - np.outer((P[k:] - m2) @ d2, d2), axis=1).sum()
        if best is None or res < best[0]: best = (res, k, m1, d1, m2, d2)
    _, k, m1, d1, m2, d2 = best
    E, gap = closest(m1, d1, m2, d2)
    bend = math.degrees(math.acos(min(1, abs(d1 @ d2))))
    if E is None or gap > 0.03 or bend < 4:
        # nearly straight arm: the break itself
        E = (P[k - 1] + P[k]) / 2
    # shoulder: on the upper arm's centre line, nearest the old pivot (its height and width were fitted by
    # rig_survivor.py from the shoulder line; its depth was not)
    d1 = d1 if d1 @ (P[-1] - P[0]) > 0 else -d1
    Sh = on_line(m1, d1, J(f'upperarm_{s}'))
    # hand: hand length from the wrist to the farthest point of the hand, knuckles at the palm share of it
    hand_v = V[(V[:, 0] * sgn > 0)]
    X = unit(J(f'middle_04_leaf_{s}') - W) if f'middle_04_leaf_{s}' in OLD else unit(J(f'middle_01_{s}') - W)
    rel = hand_v - W; px = rel @ X; perp = np.linalg.norm(rel - np.outer(px, X), axis=1)
    near = (px > 0) & (perp < 0.06) & (px < 0.3)
    HL = float(np.percentile(px[near], 99.5))
    PALM = 0.53   # wrist crease -> middle knuckle, share of hand length (adult hands ~0.52-0.56)
    back = (J(f'middle_01_{s}') - W) @ X - PALM * HL
    back = float(np.clip(back, -0.01, 0.035))
    log = dict(wrist_station_m=round(wr['s'], 3), old_wrist_m=round(L_old_w, 3), wrist_width_mm=round(wr['w'] * 1000),
               elbow_bend_deg=round(bend, 1), elbow_line_gap_mm=round((gap or 0) * 1000, 1), hand_length_m=round(HL, 3),
               knuckle_shift_mm=round(back * 1000, 1), arm_radius_mm=round(r_med * 1000))
    # the cut: the first section past the armpit from which on every loop is the sleeve alone
    big = [i for i, x in enumerate(st) if x['r'] >= 1.4 * r_med and x['s'] < 0.5 * L_old_w]
    cut = st[min(len(st) - 1, (big[-1] + 2) if big else 0)]
    GEO[f'arm_{s}'] = dict(S=Sh, E=E, W=W, du=d1, df=unit(W - E), r=float(r_med), cut=on_line(m1, d1, cut['cen']), cut_n=d1,
                           tip=W + X * HL, prof=np.array([list(x['cen']) + [x['r']] for x in arm_st]))
    NEW[f'upperarm_{s}'][0] = Sh
    NEW[f'lowerarm_{s}'][0] = E
    NEW[f'hand_{s}'][0] = W
    # knuckles: each finger's first joint slides back along its own finger line
    for f in ('index', 'middle', 'ring', 'pinky'):
        u = unit(J(f'{f}_02_{s}') - J(f'{f}_01_{s}'))
        NEW[f'{f}_01_{s}'][0] = J(f'{f}_01_{s}') - u * back
    # thumb metacarpal from the new wrist (the old one started ~10 cm up the forearm)
    NEW[f'thumb_01_{s}'][0] = W + (J(f'thumb_02_{s}') - W) * 0.3
    return log


# ---------------------------------------------------------------- legs
def fit_leg(s):
    sgn = 1 if s == 'l' else -1
    H0, K0, A0 = J(f'thigh_{s}'), J(f'calf_{s}'), J(f'foot_{s}')
    st = stations([H0, K0, A0], step=0.01)
    r_med = np.median([x['r'] for x in st if 0.25 < x['s'] / st[-1]['s'] < 0.45])
    ok = [x for x in st if x['r'] < 1.3 * r_med]
    Lt = np.linalg.norm(K0 - H0)
    thigh = np.array([x['cen'] for x in ok if 0.10 < x['s'] < Lt - 0.06])
    shin = np.array([x['cen'] for x in ok if Lt + 0.08 < x['s'] < Lt + np.linalg.norm(A0 - K0) - 0.12])
    mt, dt = fit_line(thigh); ms, ds = fit_line(shin)
    # knee: the centre of the knee section at the old height (the trousers hide the joint line), a little behind the
    # centre: the flexion axis runs through the femoral condyles, behind the kneecap
    kn = min(st, key=lambda x: abs(x['s'] - Lt))
    K = kn['cen'] + np.array([0, 0.008, 0])
    # hip: on the thigh's centre line at the old hip height
    t = (H0[2] - mt[2]) / dt[2]; Hp = mt + dt * t
    # ankle: on the shin's centre line at the old ankle height
    t = (A0[2] - ms[2]) / ds[2]; A = ms + ds * t
    NEW[f'thigh_{s}'][0] = Hp; NEW[f'calf_{s}'][0] = K; NEW[f'foot_{s}'][0] = A
    # ball of the foot: ~73% of the foot's length from the heel, on the sole's centre line
    foot = V[(V[:, 0] * sgn > 0) & (V[:, 2] < 0.05) & (np.abs(V[:, 0] - A[0]) < 0.08)]
    heel, toe = float(foot[:, 1].max()), float(foot[:, 1].min())
    B0 = J(f'ball_{s}')
    by = heel + (toe - heel) * 0.73
    B = np.array([B0[0], by, B0[2]]) if abs(by - B0[1]) > 0.015 else B0
    NEW[f'ball_{s}'][0] = B
    big = [i for i, x in enumerate(st) if x['r'] >= 1.3 * r_med and x['s'] < 0.5 * Lt]
    cut = st[min(len(st) - 1, (big[-1] + 2) if big else 0)]
    dt = dt if dt[2] < 0 else -dt
    GEO[f'leg_{s}'] = dict(H=Hp, K=K, A=A, B=B, toe=np.array([B[0], toe, B[2]]), dt=dt, r=float(r_med),
                           cut=mt + dt * ((cut['cen'] - mt) @ dt), cut_n=dt)
    return dict(hip_halfwidth_mm=round(abs(Hp[0]) * 1000), knee_r_mm=round(kn['r'] * 1000), foot_len_m=round(heel - toe, 3),
                ball_moved_mm=round(float(np.linalg.norm(B - B0)) * 1000, 1), leg_radius_mm=round(r_med * 1000))


for s in 'lr':
    LOG[f'arm_{s}'] = fit_arm(s)
    LOG[f'leg_{s}'] = fit_leg(s)
# pelvis: the UAL skeleton keeps it on the midline ~5 cm behind the hip joints (mannequin: 5.1 cm). The hips moved
# forward onto the thighs' centre lines, so the pelvis follows them with that offset, at its old height. (Its own
# section is no guide here: at hip height it runs through the jacket hem and the belt pouches.)
hl, hr = NEW['thigh_l'][0], NEW['thigh_r'][0]
NEW['pelvis'][0] = np.array([0.0, (hl[1] + hr[1]) / 2 + 0.051, OLD['pelvis'][0][2]])
# clavicles. Default (M1, the Defender): same sternal end, pointing at the new shoulder with the old gap.
# CLAVICLE=follow (M3): the whole clavicle moves with the shoulder, keeping its old length and direction. The game's
# retarget gives each bone the clip's direction at the body's own length, so the shoulder lands one clavicle length
# from the chest whatever the bind pose: a shoulder moved 8.5 cm back on a fixed sternal end lengthened the Engineer's
# clavicle 18.9 -> 25.3 cm and spread its animated shoulders 5 cm a side (qa/m3-survivor-refit).
CLAV_FOLLOW = os.environ.get('CLAVICLE') == 'follow'
for s in 'lr':
    moved = NEW[f'upperarm_{s}'][0] - OLD[f'upperarm_{s}'][0]
    NEW[f'clavicle_{s}'][1] = OLD[f'clavicle_{s}'][1] + moved
    if CLAV_FOLLOW: NEW[f'clavicle_{s}'][0] = OLD[f'clavicle_{s}'][0] + moved

# tails: a bone whose tail sat on a child's head keeps sitting on it; others keep their offset from the head
for n, (h, t, _, _) in OLD.items():
    kids = [c.name for c in EB[n].children]
    on = [c for c in kids if np.linalg.norm(t - OLD[c][0]) < 1e-3]
    if on: NEW[n][1] = NEW[on[0]][0].copy()
    elif not n.startswith('clavicle'): NEW[n][1] = NEW[n][0] + (t - h)
for s in 'lr':
    NEW[f'hand_{s}'][1] = NEW[f'middle_01_{s}'][0].copy()   # the hand's long axis: wrist -> middle knuckle

moved = {}
for n, (h, t) in NEW.items():
    b = EB[n]
    oh, ot, oz, _ = OLD[n]
    if np.linalg.norm(h - oh) < 1e-6 and np.linalg.norm(t - ot) < 1e-6: continue
    b.head = Vector(h); b.tail = Vector(t)
    q = Vector(unit(ot - oh)).rotation_difference(Vector(unit(t - h)))
    b.align_roll(q @ oz)
    moved[n] = round(float(np.linalg.norm(h - oh)) * 1000, 1)
bpy.ops.object.mode_set(mode='OBJECT')
LOG['moved_mm'] = moved
LOG['joints_new'] = {n: [round(float(x), 4) for x in NEW[n][0]] for n in NEW}
LOG['joints_old'] = {n: [round(float(x), 4) for x in OLD[n][0]] for n in OLD}
print('FIT', json.dumps({k: v for k, v in LOG.items() if not k.startswith('joints')}, indent=1, default=float))

with open(os.path.join(CHECK, 'fit.json'), 'w') as f: json.dump(LOG, f, indent=1, default=float)


# ---------------------------------------------------------------- check renders (x-ray: new joints red, old blue)
def shots(prefix, posed=False):
    sc.render.engine = 'BLENDER_WORKBENCH'
    sc.display.shading.light = 'STUDIO'
    sc.render.resolution_x, sc.render.resolution_y = 640, 800
    sc.world = sc.world or bpy.data.worlds.new('w'); sc.world.color = (0.12, 0.13, 0.15)
    cam = bpy.data.objects.get('chk_cam') or bpy.data.objects.new('chk_cam', bpy.data.cameras.new('chk_cam'))
    if cam.name not in sc.collection.objects: sc.collection.objects.link(cam)
    sc.camera = cam; cam.data.type = 'ORTHO'
    marks = []
    def sphere(p, r, col):
        bpy.ops.mesh.primitive_uv_sphere_add(radius=r, location=Vector(p), segments=12, ring_count=8)
        o = bpy.context.object; o.color = col; marks.append(o)
    def stick(a, b, r, col):
        a, b = Vector(a), Vector(b); L = (b - a).length
        if L < 1e-4: return
        bpy.ops.mesh.primitive_cylinder_add(radius=r, depth=L, location=(a + b) / 2, vertices=8)
        o = bpy.context.object; o.rotation_mode = 'QUATERNION'; o.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(b - a)
        o.color = col; marks.append(o)
    bpy.context.view_layer.update()
    skip = lambda n: 'leaf' in n or n == 'root'
    for pb in arm.pose.bones:
        if skip(pb.name): continue
        h = arm.matrix_world @ pb.head
        fing = pb.name.split('_')[0] in FINGERS
        sphere(h, 0.006 if fing else 0.011, (1, 0.15, 0.1, 1))
        for c in pb.children:
            if not skip(c.name) and not (pb.name.startswith('hand') and c.name.split('_')[0] in ('thumb', 'index', 'ring', 'pinky')):
                stick(h, arm.matrix_world @ c.head, 0.0035 if fing else 0.005, (1, 0.8, 0.1, 1))
    if not posed:
        for n, (h, _, _, _) in OLD.items():
            if skip(n) or np.linalg.norm(h - NEW[n][0]) < 0.004: continue
            sphere(h, 0.006 if n.split('_')[0] in FINGERS else 0.009, (0.2, 0.5, 1, 1))
    H = float(V[:, 2].max())
    def shoot(name, az, tgt, scale, xray=True, el=0.0):
        a = math.radians(az); tgt = Vector(tgt)
        cam.location = tgt + Vector((math.sin(a) * 4, -math.cos(a) * 4, el * 4))
        cam.rotation_euler = (tgt - cam.location).to_track_quat('-Z', 'Y').to_euler()
        cam.data.ortho_scale = scale
        sc.display.shading.show_xray = xray; sc.display.shading.xray_alpha = 0.3
        sc.display.shading.color_type = 'OBJECT' if xray else 'TEXTURE'
        body.color = (0.75, 0.78, 0.85, 1)
        for o in marks: o.hide_render = not xray
        sc.render.filepath = os.path.join(CHECK, f'{prefix}_{name}.png')
        bpy.ops.render.render(write_still=True)
    return shoot, marks, H

if os.environ.get('NO_RENDER') is None:
    shoot, marks, H = shots('joints')
    shoot('front', 0, (0, 0, H * 0.5), H * 1.08); shoot('side', 90, (0, 0, H * 0.5), H * 1.08); shoot('q34', 35, (0, 0, H * 0.5), H * 1.08)
    la = NEW['lowerarm_l'][0]
    shoot('arm_l_front', 0, la, 0.62); shoot('arm_l_side', 90, la, 0.62); shoot('arm_r_side', -90, NEW['lowerarm_r'][0], 0.62)
    shoot('hand_l', 60, NEW['hand_l'][0] + (NEW['middle_01_l'][0] - NEW['hand_l'][0]) * 0.8, 0.26)
    shoot('hand_l_tex', 60, NEW['hand_l'][0] + (NEW['middle_01_l'][0] - NEW['hand_l'][0]) * 0.8, 0.26, xray=False)
    hips = (NEW['thigh_l'][0] + NEW['calf_l'][0]) / 2 * np.array([0, 1, 1])
    shoot('legs_front', 0, hips, 1.05); shoot('legs_side', 90, hips, 1.05)
    for o in marks: bpy.data.objects.remove(o)

if MODE == 'joints':
    sys.exit(0)


# ---------------------------------------------------------------- skinning
def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0.0, 1.0); return t * t * (3 - 2 * t)


def seg_param(P, pts):
    """Nearest point on a polyline: (distance, arc-length coordinate; extrapolated past both ends)."""
    best_d = np.full(len(P), 9.0); best_a = np.zeros(len(P)); acc = 0.0
    for i, (a, b) in enumerate(zip(pts[:-1], pts[1:])):
        ab = b - a; L = float(np.linalg.norm(ab)); t = (P - a) @ ab / (L * L)
        lo = -np.inf if i == 0 else 0.0; hi = np.inf if i == len(pts) - 2 else 1.0
        tc = np.clip(t, lo, hi); d = np.linalg.norm(P - (a + np.outer(tc, ab)), axis=1)
        m = d < best_d; best_d[m] = d[m]; best_a[m] = acc + tc[m] * L; acc += L
    return best_d, best_a


def arc(pts):
    return np.concatenate([[0.0], np.cumsum([np.linalg.norm(b - a) for a, b in zip(pts[:-1], pts[1:])])])


def skin():
    """
    Re-skin the body on the refitted joints. The old weights came from heat diffusion on a voxel proxy: in the A-pose
    the proxy fuses the sleeves to the jacket's sides, so jacket and strap vertices well below the armpit carried
    upper-arm weight and tore into spikes whenever the arms rose (and a few dozen leg vertices carried the other
    leg). Here:
      * each limb is the part of the mesh beyond the plane where it leaves the torso, connected to that cross-section
        (mesh connectivity, not distance), so no vertex of the torso can belong to an arm or the other leg;
      * inside a limb, weights follow the limb's centre line with smooth blends centred on the fitted joints;
      * across the shoulder and hip, the limb's root bone fades out with the geodesic (over-the-surface) distance from
        that cut, damped away from the limb's axis, so the jacket's sides and the straps stay with the torso;
      * the torso, neck, head and backpack keep their old weights with every limb bone taken out (they were sound);
      * hands are re-skinned by finger chain (hand_fit.skin_hands); then at most 4 influences, normalised.
    """
    import heapq
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import hand_fit
    me = body.data
    key = {}; canon = np.empty(len(V), int)
    for i, p in enumerate(np.round(V / 2e-4).astype(np.int64)):
        canon[i] = key.setdefault((int(p[0]), int(p[1]), int(p[2])), len(key))
    nU = len(key); U = np.zeros((nU, 3)); U[canon] = V
    edges = set()
    for poly in me.polygons:
        vs = [int(canon[i]) for i in poly.vertices]
        for k in range(len(vs)):
            a, b = vs[k], vs[(k + 1) % len(vs)]
            if a != b: edges.add((min(a, b), max(a, b)))
    E2 = np.array(sorted(edges)); EL = np.linalg.norm(U[E2[:, 0]] - U[E2[:, 1]], axis=1)
    nbr = [[] for _ in range(nU)]
    for (a, b), l in zip(E2, EL): nbr[a].append((b, l)); nbr[b].append((a, l))

    def dijkstra(seeds, allowed=None, limit=0.4):
        d = np.full(nU, np.inf); h = []
        for i in seeds: d[i] = 0.0; h.append((0.0, int(i)))
        heapq.heapify(h)
        while h:
            di, i = heapq.heappop(h)
            if di > d[i] or di > limit: continue
            for j, l in nbr[i]:
                if allowed is not None and not allowed[j]: continue
                nd = di + l
                if nd < d[j]: d[j] = nd; heapq.heappush(h, (nd, j))
        return d

    def flood(seeds, allowed):
        seen = np.zeros(nU, bool); stack = [int(i) for i in seeds if allowed[i]]
        for i in stack: seen[i] = True
        while stack:
            i = stack.pop()
            for j, _ in nbr[i]:
                if allowed[j] and not seen[j]: seen[j] = True; stack.append(j)
        return seen

    # old weights per welded vertex
    names = [g.name for g in body.vertex_groups]
    bones = [b.name for b in arm.data.bones if b.use_deform]
    bi = {n: i for i, n in enumerate(bones)}
    W0 = np.zeros((nU, len(bones)), np.float32)
    for v in me.vertices:
        for g in v.groups:
            n = names[g.group]
            if n in bi and g.weight > 0: W0[canon[v.index], bi[n]] = max(W0[canon[v.index], bi[n]], g.weight)
    W0 /= np.maximum(W0.sum(1, keepdims=True), 1e-9)
    side_of = lambda n: n[-1] if n.endswith(('_l', '_r')) else ''
    ARMB = {s: [n for n in bones if side_of(n) == s and n.split('_')[0] in ('upperarm', 'lowerarm', 'hand') + FINGERS] for s in 'lr'}
    LEGB = {s: [n for n in bones if side_of(n) == s and n.split('_')[0] in ('thigh', 'calf', 'foot', 'ball')] for s in 'lr'}
    limb_cols = [bi[n] for s in 'lr' for n in ARMB[s] + LEGB[s]]
    core = W0.copy(); core[:, limb_cols] = 0
    empty = core.sum(1) < 1e-4
    core /= np.maximum(core.sum(1, keepdims=True), 1e-9)

    W = np.zeros_like(W0)
    part = np.full(nU, '', object)
    stats = {}
    # --- limbs: connected region beyond the cut
    for kind in ('arm', 'leg'):
        for s in 'lr':
            g = GEO[f'{kind}_{s}']
            c, n = g['cut'], unit(g['cut_n'])
            if kind == 'arm':
                pts = [g['S'], g['E'], g['W'], g['tip']]
            else:
                pts = [g['H'], g['K'], g['A'], g['B'], g['toe']]
            dpl, a = seg_param(U, pts)
            # beyond the cut, near the limb (the limb's loops at most ~1.8x its radius from the centre line)
            beyond = ((U - c) @ n) > 0
            sgn = 1 if s == 'l' else -1
            if kind == 'arm':
                # the sleeve itself: within ~1.3x the sleeve's own radius at that point of the arm (in the A-pose the
                # inner sleeve is fused to the jacket's side; a looser bound let the region run down the jacket),
                # the hand (thumb and spread fingers stick out of the palm's radius) up to 12 cm
                _, pa = seg_param(g['prof'][:, :3], pts); o = np.argsort(pa)
                r_at = np.interp(a, pa[o], g['prof'][o, 3])
                A_ = arc(pts)
                near = (dpl < 1.3 * r_at + 0.01) | ((a > A_[2] - 0.02) & (dpl < 0.12))
            else:
                near = (dpl < 2.2 * g['r'] + 0.03) & (U[:, 0] * sgn > 0)   # a leg never crosses the midline
            allowed = beyond & near & (part == '')
            seeds = np.nonzero(allowed & (np.abs((U - c) @ n) < 0.012) & (np.linalg.norm(U - c, axis=1) < 1.8 * g['r']))[0]
            region = flood(seeds, allowed)
            part[region] = f'{kind}_{s}'
            A = arc(pts)
            if kind == 'arm':
                up, lo, hd = bi[f'upperarm_{s}'], bi[f'lowerarm_{s}'], bi[f'hand_{s}']
                w_lo = smoothstep(A[1] - 0.045, A[1] + 0.045, a)
                w_hd = smoothstep(A[2] - 0.018, A[2] + 0.022, a)
                W[region, up] = (1 - w_lo[region])
                W[region, lo] = w_lo[region] * (1 - w_hd[region])
                W[region, hd] = w_hd[region]
            else:
                th, ca, ft, bl = bi[f'thigh_{s}'], bi[f'calf_{s}'], bi[f'foot_{s}'], bi[f'ball_{s}']
                w_ca = smoothstep(A[1] - 0.06, A[1] + 0.06, a)
                # the foot: by height above the ankle (the heel sits behind the leg's line), then the toe by its
                # distance in front of the ball joint along the foot
                w_ft = smoothstep(g['A'][2] + 0.035, g['A'][2] - 0.03, U[:, 2])
                fwd = unit((g['toe'] - g['B']) * np.array([1, 1, 0]))
                w_bl = smoothstep(-0.015, 0.02, (U - g['B']) @ fwd) * smoothstep(g['B'][2] + 0.07, g['B'][2] + 0.03, U[:, 2])
                W[region, th] = (1 - w_ca[region])
                W[region, ca] = w_ca[region] * (1 - w_ft[region])
                W[region, ft] = w_ft[region] * (1 - w_bl[region])
                W[region, bl] = w_ft[region] * w_bl[region]
            stats[f'{kind}_{s}_verts'] = int(region.sum())
            # where the limb's surface runs into the torso's other than across the cut (fused contact)
            bd = [(a_, b_) for a_, b_ in E2 if region[a_] != region[b_] and part[a_] in ('', f'{kind}_{s}') and part[b_] in ('', f'{kind}_{s}')]
            off = [U[a_] for a_, b_ in bd if min((U[a_] - c) @ n, (U[b_] - c) @ n) > 0.02]
            stats[f'{kind}_{s}_side_contact_edges'] = len(off)
            if off:
                O = np.array(off); _, ao = seg_param(O, pts)
                stats[f'{kind}_{s}_side_contact'] = dict(z=np.percentile(O[:, 2], [0, 25, 50, 75, 100]).round(3).tolist(),
                                                         arc=np.percentile(ao, [0, 50, 100]).round(3).tolist(), joints_arc=arc(pts).round(3).tolist())
            stats[f'{kind}_{s}_beyond_near'] = int(allowed.sum()); stats[f'{kind}_{s}_seeds'] = int(len(seeds))
            stats[f'{kind}_{s}_cut'] = [round(float(x), 3) for x in c] + [round(float(x), 2) for x in n]
    # --- shoulders and hips: outside the limb, the root bone's share grows along the limb's axis from the joint
    # (half at about the joint, so the deltoid and the hip go with the limb), damped by the distance from that axis
    # (so the jacket's sides, the straps and the belly stay with the torso) and gated by the distance over the surface
    # from the cut (only the surface that leads into the limb)
    rootw = {}
    for kind in ('arm', 'leg'):
        for s in 'lr':
            g = GEO[f'{kind}_{s}']; region = part == f'{kind}_{s}'
            c, n = g['cut'], unit(g['cut_n'])
            ring = np.nonzero(region & (((U - c) @ n) < 0.015))[0]
            torso_ = part == ''
            d_out = dijkstra(ring, allowed=torso_, limit=0.3)
            ax0 = g['S'] if kind == 'arm' else g['H']; ax = g['du'] if kind == 'arm' else g['dt']
            q = U - ax0; t = q @ ax; rad = np.linalg.norm(q - np.outer(t, ax), axis=1)
            if kind == 'arm':
                w = smoothstep(-0.05, 0.07, t) * (1 - smoothstep(1.1 * g['r'], 1.5 * g['r'], rad)) * (d_out < 0.22)
                root = bi[f'upperarm_{s}']
            else:
                w = smoothstep(-0.06, 0.08, t) * (1 - smoothstep(1.15 * g['r'], 1.6 * g['r'], rad)) * (d_out < 0.28)
                root = bi[f'thigh_{s}']
            w[~torso_] = 0
            if kind == 'leg': w *= smoothstep(-0.01, 0.03, U[:, 0] * (1 if s == 'l' else -1))
            rootw[root] = w
            if os.environ.get('SKIN_DUMP'):
                np.savez(os.path.join(os.environ['SKIN_DUMP'], f'root_{kind}_{s}.npz'), U=U, w=w, t=t, rad=rad, d_out=d_out, part=part.astype(str), r=g['r'])
            stats[f'{kind}_{s}_root_outside_verts'] = int((w > 0.01).sum())
    tot = sum(rootw.values()); over = tot > 1
    for root, w in rootw.items():
        w = np.where(over, w / np.maximum(tot, 1e-9), w)
        W[:, root] += w
    if os.environ.get('SKIN_DUMP'): np.save(os.path.join(os.environ['SKIN_DUMP'], 'W_A.npy'), W)
    torso = part == ''
    # torso vertices that had nothing but limb weights before (they sat in the old limbs' reach): their torso share
    # goes to the nearest torso bone (the limb's root bone share above is kept)
    lost = torso & empty
    if lost.any():
        cb = [n for n in bones if bi[n] not in limb_cols and n != 'root' and 'leaf' not in n]
        Hh = np.array([arm.data.bones[n].head_local for n in cb]); Tt = np.array([arm.data.bones[n].tail_local for n in cb])
        for i in np.nonzero(lost)[0]:
            dd = [np.linalg.norm(U[i] - (h + np.clip((U[i] - h) @ (t - h) / max((t - h) @ (t - h), 1e-9), 0, 1) * (t - h))) for h, t in zip(Hh, Tt)]
            core[i] = 0; core[i, bi[cb[int(np.argmin(dd))]]] = 1
    fill = torso & (W.sum(1) < 1)
    rest = 1 - W[fill].sum(1)
    W[fill] += core[fill] * rest[:, None]
    stats['torso_verts'] = int(torso.sum()); stats['torso_without_old_core_weights'] = int(lost.sum())
    # Part boundaries. Wherever two parts meet other than through a smooth root blend, their weights meet head on:
    # the inner upper arm fused to the jacket's side in the A-pose, the front armpit fold just outside the sleeve, the
    # crotch where the two legs' regions touch. Relax every boundary into a gradient over a band of ~5 cm either side
    # (repeated averaging with the band's rim held: a discrete harmonic blend), so a raised arm or a scissoring stride
    # stretches that strip evenly instead of tearing it.
    cross = part[E2[:, 0]] != part[E2[:, 1]]
    src = np.unique(E2[cross].ravel())
    seam = dijkstra(src, limit=0.05) < 0.05
    stats['seam_verts'] = int(seam.sum()); stats['boundary_edges'] = int(cross.sum())
    if seam.any():
        be = E2[seam[E2[:, 0]] | seam[E2[:, 1]]]
        cols = np.nonzero(W[np.unique(be.ravel())].max(0) > 0)[0]
        Wc = W[:, cols].copy(); cnt = np.zeros(nU)
        np.add.at(cnt, be[:, 0], 1); np.add.at(cnt, be[:, 1], 1)
        for _ in range(300):
            acc = np.zeros_like(Wc)
            np.add.at(acc, be[:, 0], Wc[be[:, 1]]); np.add.at(acc, be[:, 1], Wc[be[:, 0]])
            Wc[seam] = acc[seam] / np.maximum(cnt[seam, None], 1)
        W[:, cols] = Wc
        part[seam] = 'seam'
    # light smoothing over the surface (3 passes, half strength) so no blend has a hard edge
    for _ in range(3):
        acc = np.zeros_like(W); cnt = np.zeros(nU)
        np.add.at(acc, E2[:, 0], W[E2[:, 1]]); np.add.at(acc, E2[:, 1], W[E2[:, 0]])
        np.add.at(cnt, E2[:, 0], 1); np.add.at(cnt, E2[:, 1], 1)
        avg = acc / np.maximum(cnt[:, None], 1)
        # never smooth across parts: a vertex only takes bones its own part may have
        Ws = 0.5 * W + 0.5 * avg
        for s in 'lr':
            for pname, allowed_b in ((f'arm_{s}', ARMB[s] + [f'clavicle_{s}']), (f'leg_{s}', LEGB[s] + ['pelvis'])):
                m = part == pname
                mask = np.zeros(len(bones), bool); mask[[bi[b] for b in allowed_b]] = True
                Ws[np.ix_(m, ~mask)] = 0
        # torso vertices never take the other side's or a far limb's bones beyond the root bones
        far = [bi[n] for s in 'lr' for n in ARMB[s][1:] + LEGB[s][1:] if not n.startswith(('upperarm', 'thigh'))]
        Ws[np.ix_(part == '', far)] = 0
        W = Ws / np.maximum(Ws.sum(1, keepdims=True), 1e-9)
    if os.environ.get('SKIN_DUMP'):
        np.savez(os.path.join(os.environ['SKIN_DUMP'], 'final.npz'), U=U, W=W, part=part.astype(str), bones=np.array(bones))
    # write back (every split copy of a welded vertex gets the same weights)
    for g in list(body.vertex_groups): body.vertex_groups.remove(g)
    groups = {n: body.vertex_groups.new(name=n) for n in bones}
    for vi in range(len(V)):
        row = W[canon[vi]]
        top = np.argsort(-row)[:4]; tot = float(row[top].sum())
        for j in top:
            if row[j] / tot > 1e-3: groups[bones[j]].add([vi], float(row[j] / tot), 'REPLACE')
    stats['cross_side'] = int(sum(1 for i in range(nU) if part[i].startswith(('arm', 'leg')) and
                                  any(W[i, bi[n]] > 0.01 for n in bones if side_of(n) and side_of(n) != part[i][-1])))
    LOG['skin'] = stats
    print('SKIN', json.dumps(stats))
    # hands: finger chains
    hand_fit.skin_hands(arm, body)
    bpy.ops.object.select_all(action='DESELECT'); body.select_set(True); bpy.context.view_layer.objects.active = body
    bpy.ops.object.vertex_group_limit_total(group_select_mode='ALL', limit=4)
    bpy.ops.object.vertex_group_normalize_all(group_select_mode='ALL', lock_active=False)


skin()

# ---------------------------------------------------------------- export (full, then lite)
def tris(o):
    o.data.calc_loop_triangles(); return len(o.data.loop_triangles)


def export(path):
    bpy.ops.object.select_all(action='DESELECT')
    arm.select_set(True); body.select_set(True)
    bpy.ops.export_scene.gltf(filepath=path, use_selection=True, export_format='GLB', export_image_format='AUTO',
                              export_animations=False, export_skins=True, export_all_influences=False, export_apply=False)
    LOG.setdefault('exported', {})[os.path.basename(path)] = dict(bytes=os.path.getsize(path), tris=tris(body))
    print('EXPORTED', path, os.path.getsize(path), 'tris', tris(body))


assert any(m.type == 'ARMATURE' and m.object == arm for m in body.modifiers)
body.name = body.data.name = NAME
export(os.path.join(OUTDIR, f'{NAME}.glb'))
# lite: decimate the skinned mesh (collapse keeps and interpolates the weights), as rig_survivor.py makes its lite LOD
am = next(m for m in body.modifiers if m.type == 'ARMATURE')
body.modifiers.remove(am)
d2 = body.modifiers.new('dec', 'DECIMATE'); d2.decimate_type = 'COLLAPSE'; d2.ratio = TRIS_LITE / max(1, tris(body))
bpy.ops.object.select_all(action='DESELECT'); body.select_set(True); bpy.context.view_layer.objects.active = body
bpy.ops.object.modifier_apply(modifier='dec')
bpy.ops.object.vertex_group_limit_total(group_select_mode='ALL', limit=4)
bpy.ops.object.vertex_group_normalize_all(group_select_mode='ALL', lock_active=False)
am = body.modifiers.new('Armature', 'ARMATURE'); am.object = arm
export(os.path.join(OUTDIR, f'{NAME}_lite.glb'))
with open(os.path.join(CHECK, 'fit.json'), 'w') as f: json.dump(LOG, f, indent=1, default=float)
print('REFIT_DONE', NAME)
