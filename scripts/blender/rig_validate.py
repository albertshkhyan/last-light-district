# Survivor rig validation: skeleton fit (exact mesh cross-sections), skin weights, deformation under identical
# absolute poses (linear blend skinning, as three.js does), renders. Read-only: imports a GLB into an empty scene and
# writes JSON and PNGs into <out_dir>; never saves a .blend or writes next to the source. Started as the 2026-12-14
# audit probe (qa/rig-audit-2026-12-14/scripts/body_audit.py); the section-based centring was added for milestone 1.
# blender -b --factory-startup -P rig_validate.py -- <file.glb> <out_dir> <tag> [mannequin]
import bpy, sys, os, json, math
import numpy as np
from mathutils import Vector, Matrix, Quaternion
from mathutils.bvhtree import BVHTree

argv = sys.argv[sys.argv.index('--') + 1:]
SRC, OUT, TAG = argv[:3]
IS_MAN = len(argv) > 3 and argv[3] == 'mannequin'
os.makedirs(OUT, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
bpy.ops.import_scene.gltf(filepath=SRC)
arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
meshes = [o for o in bpy.data.objects if o.type == 'MESH' and any(m.type == 'ARMATURE' for m in o.modifiers)]
if arm.animation_data: arm.animation_data_clear()
for pb in arm.pose.bones: pb.matrix_basis = Matrix()
bpy.context.view_layer.update()
body = max(meshes, key=lambda o: len(o.data.vertices))
R = {'tag': TAG}

def bw(n):  # bone head world (rest/pose current)
    return arm.matrix_world @ arm.pose.bones[n].head
def btw(n):
    return arm.matrix_world @ arm.pose.bones[n].tail

def eval_verts(objs):
    dg = bpy.context.evaluated_depsgraph_get()
    allp = []
    for o in objs:
        oe = o.evaluated_get(dg); m = oe.to_mesh()
        co = np.empty(len(m.vertices) * 3, np.float64); m.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
        mw = np.array(oe.matrix_world); co = co @ mw[:3, :3].T + mw[:3, 3]
        allp.append(co); oe.to_mesh_clear()
    return np.vstack(allp)

P0 = eval_verts([body])
PALL = eval_verts(meshes)
H = float(PALL[:, 2].max()); R['stature'] = round(H, 3)
R['forward'] = 'facing -Y assumed'
# face direction check: nose (highest-z region mean y) vs head joint
head = np.array(bw('Head'))
topv = PALL[PALL[:, 2] > H - 0.15]
R['face_y_minus_headjoint_y'] = round(float(np.percentile(topv[:, 1], 5) - head[1]), 3)  # negative: face toward -Y

J = ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head', 'clavicle_l', 'upperarm_l', 'lowerarm_l', 'hand_l',
     'thigh_l', 'calf_l', 'foot_l', 'ball_l', 'upperarm_r', 'lowerarm_r', 'hand_r', 'thigh_r', 'calf_r', 'foot_r']
R['joints'] = {n: [round(x, 4) for x in bw(n)] for n in J}

# ---------- joint centring: cross-section perpendicular to the limb at the joint
def section(center, axis, P, radius=0.16, half=0.012, side=None):
    d = P - np.array(center); ax = np.array(axis) / np.linalg.norm(axis)
    t = d @ ax
    perp = d - np.outer(t, ax)
    r = np.linalg.norm(perp, axis=1)
    m = (np.abs(t) < half) & (r < radius)
    if side is not None: m &= (P[:, 0] * side > 0.0)
    return P[m], perp[m], r[m]
def centring(joint, child, P, radius, side=None):
    c = Vector(bw(joint)); a = (Vector(bw(child)) - c) if child else (Vector(btw(joint)) - c)
    pts, perp, r = section(c, a, P, radius, side=side)
    if len(pts) < 12: return None
    # connected blob around the joint: keep points within 1.6x median radius
    med = float(np.median(r)); keep = r < max(1.6 * med, 0.03)
    off = perp[keep].mean(axis=0)
    rad = float(np.median(r[keep]))
    return {'offset_mm': round(float(np.linalg.norm(off)) * 1000, 1), 'radius_mm': round(rad * 1000, 1),
            'off_rel': round(float(np.linalg.norm(off)) / max(rad, 1e-4), 2),
            'off_xyz_mm': [round(float(x) * 1000, 1) for x in off], 'n': int(keep.sum())}
CEN = {}
for s, sgn in (('l', 1), ('r', -1)):
    CEN[f'upperarm_{s}(shoulder)'] = centring(f'upperarm_{s}', f'lowerarm_{s}', PALL, 0.12, sgn)
    CEN[f'lowerarm_{s}(elbow)'] = centring(f'lowerarm_{s}', f'hand_{s}', PALL, 0.10, sgn)
    CEN[f'hand_{s}(wrist)'] = centring(f'hand_{s}', f'middle_01_{s}', PALL, 0.08, sgn)
    CEN[f'thigh_{s}(hip)'] = centring(f'thigh_{s}', f'calf_{s}', PALL, 0.16, sgn)
    CEN[f'calf_{s}(knee)'] = centring(f'calf_{s}', f'foot_{s}', PALL, 0.12, sgn)
    CEN[f'foot_{s}(ankle)'] = centring(f'foot_{s}', f'calf_{s}', PALL, 0.10, sgn)
CEN['spine_02'] = centring('spine_02', 'spine_03', PALL, 0.30)
CEN['neck_01'] = centring('neck_01', 'Head', PALL, 0.12)
R['centring'] = CEN

# ---------- bone-on-centre-line: exact cross-sections (loop area centroids) at 25-75% of each limb segment.
# Offset of the bone line from the limb's centre, mm (x: + = the body's left, y: + = back, z: + = up).
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mesh_sections import Slicer, section as mesh_section
_SL = Slicer(P0, [p.vertices[:] for p in body.data.polygons])
def seg_centre(a, b, lo=0.25, hi=0.75):
    A, B = np.array(bw(a)), np.array(bw(b)); d = (B - A) / np.linalg.norm(B - A)
    offs = []
    for f in np.linspace(lo, hi, 6):
        c = A + (B - A) * f; s = mesh_section(_SL, c, d)
        if s is None: continue
        off = s[0] - c; offs.append(off - d * (off @ d))
    if not offs: return None
    m = np.mean(offs, axis=0)
    return {'offset_mm': round(float(np.linalg.norm(m)) * 1000, 1), 'xyz_mm': [round(float(x) * 1000, 1) for x in m], 'n': len(offs)}
SEG = {}
for s_ in 'lr':
    SEG[f'upperarm_{s_}'] = seg_centre(f'upperarm_{s_}', f'lowerarm_{s_}', 0.5, 0.85)  # nearer the shoulder the sections take in the chest
    SEG[f'lowerarm_{s_}'] = seg_centre(f'lowerarm_{s_}', f'hand_{s_}')
    SEG[f'thigh_{s_}'] = seg_centre(f'thigh_{s_}', f'calf_{s_}')
    SEG[f'calf_{s_}'] = seg_centre(f'calf_{s_}', f'foot_{s_}')
R['segment_centring'] = SEG
def L(a, b): return float((Vector(bw(a)) - Vector(bw(b))).length)
R['lengths'] = {s_: {'upperarm': round(L(f'upperarm_{s_}', f'lowerarm_{s_}'), 3), 'forearm': round(L(f'lowerarm_{s_}', f'hand_{s_}'), 3),
                     'wrist_to_middle01': round(L(f'hand_{s_}', f'middle_01_{s_}'), 3), 'thigh': round(L(f'thigh_{s_}', f'calf_{s_}'), 3),
                     'shin': round(L(f'calf_{s_}', f'foot_{s_}'), 3)} for s_ in 'lr'}
R['hip_spacing_m'] = round(L('thigh_l', 'thigh_r'), 3)
R['shoulder_spacing_m'] = round(L('upperarm_l', 'upperarm_r'), 3)

# ---------- limb radius profile along the chain: where is the wrist / knee on the mesh?
def profile(chain, P, side, radius, step=0.01, extend=0.0):
    pts = [Vector(bw(n)) for n in chain]
    segs = list(zip(pts[:-1], pts[1:]))
    total = sum((b - a).length for a, b in segs)
    out = []; s = 0.0; marks = {chain[0]: 0.0}
    acc = 0.0
    for i, (a, b) in enumerate(segs):
        acc += (b - a).length; marks[chain[i + 1]] = acc
    u = 0.0
    while u <= total + extend:
        # point at arc length u
        rem = u; p = None; ax = None
        for a, b in segs:
            L = (b - a).length
            if rem <= L or (a, b) == segs[-1]:
                p = a + (b - a).normalized() * rem; ax = (b - a); break
            rem -= L
        pts_, perp, r = section(p, ax, P, radius, half=0.006, side=side)
        if len(r) >= 8:
            med = float(np.median(r)); k = r < max(1.6 * med, 0.025)
            out.append([round(u, 3), round(float(np.percentile(r[k], 90)) * 1000, 1)])
        else:
            out.append([round(u, 3), None])
        u += step
    return {'marks_m': {k: round(v, 3) for k, v in marks.items()}, 'r90_mm': out}
PROF = {}
for s, sgn in (('l', 1),):
    PROF['arm'] = profile([f'upperarm_{s}', f'lowerarm_{s}', f'hand_{s}', f'middle_01_{s}', f'middle_02_{s}', f'middle_03_{s}'], PALL, sgn, 0.10)
    PROF['leg'] = profile([f'thigh_{s}', f'calf_{s}', f'foot_{s}'], PALL, sgn, 0.14)
R['profile'] = PROF

# ---------- skin weights
gname = {g.index: g.name for g in body.vertex_groups}
me = body.data
nv = len(me.vertices)
W = {}
for v in me.vertices:
    for g in v.groups:
        if g.weight > 1e-4: W.setdefault(gname[g.group], {})[v.index] = g.weight
Prest = np.array([body.matrix_world @ v.co for v in me.vertices])
def wsum(names, idx):
    return sum(W.get(n, {}).get(idx, 0.0) for n in names)
# cross-side contamination: a vertex clearly on one side (|x| > 6 cm, below the crotch) weighted to the other leg
crotch = float(min(bw('thigh_l')[2], bw('thigh_r')[2])) - 0.08
cont = {'leg_cross': 0, 'arm_to_torso_far': 0, 'head_to_chest': 0}
legL = [n for n in W if n.endswith('_l') and n.split('_')[0] in ('thigh', 'calf', 'foot', 'ball')]
legR = [n for n in W if n.endswith('_r') and n.split('_')[0] in ('thigh', 'calf', 'foot', 'ball')]
for i in range(nv):
    x, y, z = Prest[i]
    if z < crotch and x > 0.06 and wsum(legR, i) > 0.1: cont['leg_cross'] += 1
    if z < crotch and x < -0.06 and wsum(legL, i) > 0.1: cont['leg_cross'] += 1
# torso vertices (inside the shoulder line, below the armpit) dragged by the upper arm
shx = abs(bw('upperarm_l')[0]); armpit = float(bw('upperarm_l')[2]) - 0.12
for i in range(nv):
    x, y, z = Prest[i]
    if abs(x) < shx * 0.7 and z < armpit and z > crotch and wsum([n for n in W if n.startswith(('upperarm', 'lowerarm', 'hand'))], i) > 0.25:
        cont['arm_to_torso_far'] += 1
R['contamination'] = cont
# blend-zone width at a hinge: along the parent->child axis around the joint, where the child weight goes 0.1 -> 0.9
def blend_zone(parent, child, radius):
    j = np.array(bw(child)); ax = np.array(bw(child) - bw(parent)); ax /= np.linalg.norm(ax)
    d = Prest - j; t = d @ ax; r = np.linalg.norm(d - np.outer(t, ax), axis=1)
    m = (np.abs(t) < 0.15) & (r < radius)
    idx = np.where(m)[0]
    if len(idx) < 20: return None
    cw = np.array([W.get(child, {}).get(i, 0.0) / max(1e-6, W.get(child, {}).get(i, 0.0) + W.get(parent, {}).get(i, 0.0)) for i in idx])
    tt = t[idx]
    bins = np.arange(-0.15, 0.151, 0.01); prof = []
    for a, b in zip(bins[:-1], bins[1:]):
        k = (tt >= a) & (tt < b)
        prof.append(float(cw[k].mean()) if k.sum() >= 3 else None)
    xs = [(a + b) / 2 for a, b in zip(bins[:-1], bins[1:])]
    def cross(level):
        for x0, p0, x1, p1 in zip(xs[:-1], prof[:-1], xs[1:], prof[1:]):
            if p0 is not None and p1 is not None and p0 < level <= p1: return x0 + (level - p0) / max(1e-6, p1 - p0) * (x1 - x0)
        return None
    a, b = cross(0.1), cross(0.9); c = cross(0.5)
    return {'w10_cm': None if a is None else round(a * 100, 1), 'w50_cm': None if c is None else round(c * 100, 1),
            'w90_cm': None if b is None else round(b * 100, 1), 'width_cm': None if a is None or b is None else round((b - a) * 100, 1)}
R['blend_zones'] = {
    'elbow_l': blend_zone('upperarm_l', 'lowerarm_l', 0.09), 'wrist_l': blend_zone('lowerarm_l', 'hand_l', 0.07),
    'knee_l': blend_zone('thigh_l', 'calf_l', 0.11), 'shoulder_l': blend_zone('clavicle_l', 'upperarm_l', 0.12),
    'ankle_l': blend_zone('calf_l', 'foot_l', 0.09), 'hip_l': blend_zone('pelvis', 'thigh_l', 0.16),
}
# bones that drive vertices far away
far = {}
for bn, ws in W.items():
    if bn not in arm.data.bones: continue
    a = np.array(arm.matrix_world @ arm.data.bones[bn].head_local); b = np.array(arm.matrix_world @ arm.data.bones[bn].tail_local)
    idx = np.array([i for i, w in ws.items() if w > 0.3])
    if not len(idx): continue
    p = Prest[idx]; ab = b - a; t = np.clip((p - a) @ ab / max(ab @ ab, 1e-9), 0, 1)
    dist = np.linalg.norm(p - (a + np.outer(t, ab)), axis=1)
    far[bn] = round(float(np.percentile(dist, 99)) * 100, 1)
R['weight_p99_dist_cm'] = far
R['bones_without_weights'] = [b.name for b in arm.data.bones if b.use_deform and b.name not in W and 'leaf' not in b.name and b.name != 'root']

# ---------- deformation under identical absolute poses (linear blend skinning, like three.js)
FWD = Vector((0, -1, 0)); UP = Vector((0, 0, 1))
def reset():
    for pb in arm.pose.bones: pb.matrix_basis = Matrix()
    bpy.context.view_layer.update()
def rot_world(n, q):
    pb = arm.pose.bones[n]
    h = pb.head.copy()
    aw = arm.matrix_world.to_3x3()
    qa = (aw.inverted() @ q.to_matrix() @ aw).to_4x4()
    M = Matrix.Translation(h) @ qa @ Matrix.Translation(-h) @ pb.matrix
    pb.matrix = M
    bpy.context.view_layer.update()
def aim(n, child, target_dir):
    d = (Vector(bw(child)) - Vector(bw(n))).normalized()
    rot_world(n, d.rotation_difference(target_dir.normalized()))
def bend(n, child, toward, deg):  # hinge: swing child toward a direction by deg
    d = (Vector(bw(child)) - Vector(bw(n))).normalized()
    ax = d.cross(toward).normalized()
    rot_world(n, Quaternion(ax, math.radians(deg)))
def twist(n, child, deg):
    d = (Vector(bw(child)) - Vector(bw(n))).normalized()
    rot_world(n, Quaternion(d, math.radians(deg)))
def palm_in(s):
    # direction into the palm, from the joints: (wrist -> middle knuckle) x (pinky -> index knuckle), per side
    h = Vector(bw(f'hand_{s}')); m = Vector(bw(f'middle_01_{s}')) - h
    k = Vector(bw(f'index_01_{s}')) - Vector(bw(f'pinky_01_{s}'))
    n = m.cross(k).normalized()
    return n if s == 'r' else -n
def curl(s):
    for f in ('index', 'middle', 'ring', 'pinky', 'thumb'):
        for j in (1, 2):
            bend(f'{f}_0{j}_{s}', f'{f}_0{j + 1}_{s}', palm_in(s), 75 if f != 'thumb' else 35)
LAT = {'l': Vector((1, 0, 0)), 'r': Vector((-1, 0, 0))}
POSES = {
    'rest': lambda: None,
    'tpose': lambda: [aim(f'upperarm_{s}', f'lowerarm_{s}', LAT[s]) for s in 'lr'],
    'arms_up': lambda: [aim(f'upperarm_{s}', f'lowerarm_{s}', LAT[s] + UP * 1.7) for s in 'lr'],
    'elbow90': lambda: [(aim(f'upperarm_{s}', f'lowerarm_{s}', Vector((0, 0, -1)) + LAT[s] * 0.15), bend(f'lowerarm_{s}', f'hand_{s}', FWD, 90)) for s in 'lr'],
    'elbow135': lambda: [(aim(f'upperarm_{s}', f'lowerarm_{s}', Vector((0, 0, -1)) + LAT[s] * 0.15), bend(f'lowerarm_{s}', f'hand_{s}', FWD, 135)) for s in 'lr'],
    'rifle': lambda: [(aim('upperarm_r', 'lowerarm_r', FWD * 0.5 + Vector((0, 0, -1)) + LAT['r'] * 0.5), bend('lowerarm_r', 'hand_r', FWD + UP * 0.3, 100),
                       aim('upperarm_l', 'lowerarm_l', FWD * 1.2 + Vector((0, 0, -0.6)) + LAT['r'] * 0.15), bend('lowerarm_l', 'hand_l', LAT['r'] + FWD * 0.3, 60),
                       twist('spine_02', 'spine_03', 20), twist('spine_03', 'neck_01', 15))],
    'wrist_twist90': lambda: [(aim(f'upperarm_{s}', f'lowerarm_{s}', Vector((0, 0, -1)) + LAT[s] * 0.15), bend(f'lowerarm_{s}', f'hand_{s}', FWD, 90), twist(f'hand_{s}', f'middle_01_{s}', 90 if s == 'l' else -90)) for s in 'lr'],
    'wrist_twist90_fore50': lambda: [(aim(f'upperarm_{s}', f'lowerarm_{s}', Vector((0, 0, -1)) + LAT[s] * 0.15), bend(f'lowerarm_{s}', f'hand_{s}', FWD, 90),
                                      twist(f'lowerarm_{s}', f'hand_{s}', 45 if s == 'l' else -45), twist(f'hand_{s}', f'middle_01_{s}', 45 if s == 'l' else -45)) for s in 'lr'],
    'knee90': lambda: [aim('thigh_l', 'calf_l', FWD * 1.0 + Vector((0, 0, -0.02))), aim('calf_l', 'foot_l', Vector((0, 0, -1)))],
    'knee130': lambda: [aim('thigh_l', 'calf_l', FWD * 1.0 + Vector((0, 0, -0.3))), aim('calf_l', 'foot_l', -FWD * 1.0 + Vector((0, 0, -0.35)))],
    'stride': lambda: [aim('thigh_l', 'calf_l', FWD * 0.55 + Vector((0, 0, -1))), aim('calf_l', 'foot_l', Vector((0, 0, -1)) + FWD * 0.1),
                       aim('thigh_r', 'calf_r', -FWD * 0.45 + Vector((0, 0, -1))), aim('calf_r', 'foot_r', Vector((0, 0, -1)) - FWD * 0.55)],
    'crouch': lambda: [(aim(f'thigh_{s}', f'calf_{s}', FWD + Vector((0, 0, -0.55)) + LAT[s] * 0.25), aim(f'calf_{s}', f'foot_{s}', -FWD * 0.6 + Vector((0, 0, -1)))) for s in 'lr'],
    'fist': lambda: [curl(s) for s in 'lr'],
    'pistol': lambda: [(aim('upperarm_r', 'lowerarm_r', FWD * 1.0 + LAT['l'] * 0.15 + Vector((0, 0, -0.1))), aim('lowerarm_r', 'hand_r', FWD * 1.0 + LAT['l'] * 0.2),
                        aim('upperarm_l', 'lowerarm_l', FWD * 1.0 + LAT['r'] * 0.25 + Vector((0, 0, -0.1))), aim('lowerarm_l', 'hand_l', FWD * 1.0 + LAT['r'] * 0.45))],
    'spine_twist': lambda: [twist('spine_01', 'spine_02', 15), twist('spine_02', 'spine_03', 15), twist('spine_03', 'neck_01', 15)],
}
def joint_region(parent, child, grand):
    j = np.array(bw(child)); ax = np.array(bw(child) - bw(parent)); ax /= np.linalg.norm(ax)
    d = Prest - j; t = d @ ax; r = np.linalg.norm(d - np.outer(t, ax), axis=1)
    idx = np.where((np.abs(t) < 0.06) & (r < 0.16))[0]
    idx = np.array([i for i in idx if wsum([parent, child], i) > 0.85])
    return idx
REG = {'elbow_l': ('upperarm_l', 'lowerarm_l', 'hand_l'), 'wrist_l': ('lowerarm_l', 'hand_l', 'middle_01_l'),
       'knee_l': ('thigh_l', 'calf_l', 'foot_l'), 'shoulder_l': ('clavicle_l', 'upperarm_l', 'lowerarm_l'), 'hip_l': ('pelvis', 'thigh_l', 'calf_l')}
reset()
regions = {k: joint_region(*v) for k, v in REG.items()}
def seg_dist(P, chain):
    pts = [np.array(bw(n)) for n in chain]
    best = np.full(len(P), 9.0)
    for a, b in zip(pts[:-1], pts[1:]):
        ab = b - a; t = np.clip((P - a) @ ab / max(ab @ ab, 1e-9), 0, 1)
        best = np.minimum(best, np.linalg.norm(P - (a + np.outer(t, ab)), axis=1))
    return best
rest_d = {k: seg_dist(P0[idx], REG[k]) for k, idx in regions.items() if len(idx)}
edges = np.array([e.vertices[:] for e in me.edges]); L0 = np.linalg.norm(P0[edges[:, 0]] - P0[edges[:, 1]], axis=1)
DEF = {}
for pname, fn in POSES.items():
    reset(); fn()
    P = eval_verts([body])
    out = {}
    for k, idx in regions.items():
        if not len(idx): continue
        d = seg_dist(P[idx], REG[k]); ratio = d / np.maximum(rest_d[k], 1e-4)
        out[k] = {'p05': round(float(np.percentile(ratio, 5)), 2), 'mean': round(float(ratio.mean()), 2)}
    L = np.linalg.norm(P[edges[:, 0]] - P[edges[:, 1]], axis=1); st = L / np.maximum(L0, 1e-6)
    out['edge_stretch_p999'] = round(float(np.percentile(st, 99.9)), 2); out['edge_squash_p001'] = round(float(np.percentile(st, 0.1)), 2)
    DEF[pname] = out
R['deformation'] = DEF
reset()
with open(os.path.join(OUT, f'{TAG}.json'), 'w') as f: json.dump(R, f, indent=1)

# ---------- renders: textured and x-ray skeleton, identical cameras scaled by stature
if os.environ.get('NO_RENDER'): sys.exit(0)
sc.render.engine = 'BLENDER_WORKBENCH'
sc.display.shading.light = 'STUDIO'
sc.display.shading.color_type = 'TEXTURE'
sc.render.resolution_x, sc.render.resolution_y = 520, 760
sc.render.film_transparent = False
sc.world = bpy.data.worlds.new('w'); sc.world.color = (0.12, 0.13, 0.15)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam
cam.data.type = 'ORTHO'
# skeleton geometry (joint spheres + bone sticks), drawn on top in x-ray shots
mat = bpy.data.materials.new('bone'); mat.diffuse_color = (1.0, 0.25, 0.1, 1)
skel = []
def build_skel():
    for o in skel: bpy.data.objects.remove(o)
    skel.clear()
    for pb in arm.pose.bones:
        if 'leaf' in pb.name or pb.name == 'root': continue
        if pb.name.split('_')[0] in ('index', 'middle', 'ring', 'pinky', 'thumb') and not pb.name.endswith(('01_l', '01_r')): continue
        h = arm.matrix_world @ pb.head; t = arm.matrix_world @ pb.tail
        bpy.ops.mesh.primitive_uv_sphere_add(radius=0.014 * H / 1.7, location=h, segments=10, ring_count=6)
        s = bpy.context.object; s.data.materials.append(mat); s.color = (1, 0.2, 0.1, 1); skel.append(s)
        ch = [c for c in pb.children if 'leaf' not in c.name]
        for c in ch[:1] if pb.name.startswith('hand') else ch:
            if c.name.split('_')[0] in ('index', 'ring', 'pinky', 'thumb'): continue
            a = h; b = arm.matrix_world @ c.head; L = (b - a).length
            if L < 1e-4: continue
            bpy.ops.mesh.primitive_cylinder_add(radius=0.006 * H / 1.7, depth=L, location=(a + b) / 2, vertices=8)
            cy = bpy.context.object; cy.rotation_mode = 'QUATERNION'; cy.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(b - a)
            cy.data.materials.append(mat); cy.color = (1, 0.8, 0.1, 1); skel.append(cy)
def shoot(name, az, xray=False, zc=0.5, scale=1.12, el=0.0):
    a = math.radians(az)
    target = Vector((0, 0, H * zc))
    cam.location = target + Vector((math.sin(a) * 6, -math.cos(a) * 6, el * 6))
    cam.rotation_euler = (target - cam.location).to_track_quat('-Z', 'Y').to_euler()
    cam.data.ortho_scale = H * scale
    sc.display.shading.show_xray = xray
    sc.display.shading.xray_alpha = 0.35
    sc.display.shading.color_type = 'OBJECT' if xray else 'TEXTURE'
    if xray:
        for o in meshes: o.color = (0.75, 0.78, 0.85, 1)
    for o in skel: o.hide_render = not xray
    sc.render.filepath = os.path.join(OUT, f'{TAG}_{name}.png')
    bpy.ops.render.render(write_still=True)
reset(); build_skel()
for tag_, az in (('front', 0), ('side', 90), ('back', 180), ('q34', 35)):
    shoot(f'rest_{tag_}', az)
shoot('rest_front_xray', 0, True); shoot('rest_side_xray', 90, True)
# close-ups: arm and hip with skeleton
cam.data.ortho_scale = H * 0.5
for pname in ('rest', 'tpose', 'elbow135', 'wrist_twist90', 'rifle', 'pistol', 'knee130', 'crouch', 'stride', 'arms_up', 'fist'):
    reset(); POSES[pname](); build_skel()
    if pname in ('knee130', 'crouch', 'stride'):
        shoot(f'pose_{pname}_side', 90, False, 0.3, 0.75); shoot(f'pose_{pname}_side_xray', 90, True, 0.3, 0.75)
        shoot(f'pose_{pname}_front', 0, False, 0.3, 0.75)
    elif pname == 'fist':
        hp = (Vector(bw('hand_l')) + Vector(bw('middle_01_l'))) / 2
        cam.data.ortho_scale = 0.3
        for az_, tag_ in ((60, 'a'), (150, 'b')):
            a_ = math.radians(az_); cam.location = hp + Vector((math.sin(a_) * 3, -math.cos(a_) * 3, 0.5))
            cam.rotation_euler = (hp - cam.location).to_track_quat('-Z', 'Y').to_euler()
            for xr in (False, True):
                sc.display.shading.show_xray = xr; sc.display.shading.color_type = 'OBJECT' if xr else 'TEXTURE'
                for o in skel: o.hide_render = not xr
                sc.render.filepath = os.path.join(OUT, f'{TAG}_pose_fist_{tag_}{"_xray" if xr else ""}.png'); bpy.ops.render.render(write_still=True)
        cam.data.ortho_scale = H * 0.5
    elif pname in ('elbow135', 'wrist_twist90'):
        shoot(f'pose_{pname}_q34', -40, False, 0.62, 0.55); shoot(f'pose_{pname}_front_xray', 0, True, 0.62, 0.6)
    else:
        shoot(f'pose_{pname}_front', 0, False, 0.62 if pname != 'arms_up' else 0.7, 0.7 if pname != 'arms_up' else 0.85)
        shoot(f'pose_{pname}_q34', 35, False, 0.62, 0.7)
        shoot(f'pose_{pname}_front_xray', 0, True, 0.62, 0.7)
reset()
print('BODY_AUDIT_DONE', TAG)
