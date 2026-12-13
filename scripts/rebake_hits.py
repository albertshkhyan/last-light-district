"""Re-bake the Hit_Chest / Hit_Head / Hit_Knockback clips of an already rigged zombie GLB.

The original rig_zombie.py exported these three as empty rest-pose clips: the baked action got the same name as its
source action, Blender renamed it to "<name>.001", and the clean-up kept the source and deleted the bake.
This script reuses the rigged file (mesh, weights, the 9 good clips) and only re-bakes the three hit clips with
the same retargeting (world-space copy rotation from the Quaternius UAL rig, pelvis location scaled to the leg length).

usage: blender -b --factory-startup -P rebake_hits.py -- <rigged.glb> <UAL1.glb> <UAL2.glb> <out.glb> [head_damp]
"""
import bpy, sys, math

argv = sys.argv[sys.argv.index('--') + 1:]
ZPATH, UAL1, UAL2, OUT = argv[:4]
HEAD_DAMP = float(argv[4]) if len(argv) > 4 else 1.0
HITS = [('Hit_Chest', UAL1), ('Hit_Head', UAL1), ('Hit_Knockback', UAL2)]

bpy.ops.wm.read_factory_settings(use_empty=True)


def imp(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.data.objects if o not in before]


def set_action(obj, act):
    obj.animation_data.action = act
    if act is not None and getattr(obj.animation_data, 'action_slot', 1) is None and len(act.slots):
        obj.animation_data.action_slot = act.slots[0]


# --- target: the rigged zombie, imported first so its action names stay clean ---
zobjs = imp(ZPATH)
tgt = next(o for o in zobjs if o.type == 'ARMATURE')
zmesh = next(o for o in zobjs if o.type == 'MESH' and o.parent == tgt or (o.type == 'MESH' and any(m.type == 'ARMATURE' for m in o.modifiers)))
keep = {t.name: t.strips[0].action for t in tgt.animation_data.nla_tracks if t.strips and t.name not in [h for h, _ in HITS]}
for a in keep.values():
    a.use_fake_user = True
print('KEEP', sorted(keep))
# drop the broken clips (and their tracks) before the source actions with the same names come in
for t in list(tgt.animation_data.nla_tracks):
    tgt.animation_data.nla_tracks.remove(t)
tgt.animation_data.action = None
for a in list(bpy.data.actions):
    if a not in keep.values():
        bpy.data.actions.remove(a)

# --- source rig (UAL2 has the armature; UAL1 only contributes actions) ---
src_objs = imp(UAL2)
src = next(o for o in src_objs if o.type == 'ARMATURE')
# snapshot with list(): renaming re-sorts bpy.data.actions while iterating
for a in list(bpy.data.actions):
    if a not in keep.values():
        a.name = 'SRC__' + a.name  # avoid any clash with the names we export
u1 = imp(UAL1)
for a in list(bpy.data.actions):
    if a not in keep.values() and not a.name.startswith('SRC__'):
        a.name = 'SRC__' + a.name
for o in u1:
    bpy.data.objects.remove(o)


def find_src(name):
    for a in bpy.data.actions:
        base = a.name[5:] if a.name.startswith('SRC__') else None
        if base and (base == name or base.startswith(name + '_') or base.split('.')[0] == name):
            return a
    raise KeyError(f'{name} not in {[a.name for a in bpy.data.actions]}')


# --- retarget constraints, as in rig_zombie.py ---
k = tgt.data.bones['pelvis'].head_local.z / src.data.bones['pelvis'].head_local.z
src.scale = (k, k, k)
bpy.context.view_layer.update()
for pb in tgt.pose.bones:
    c = pb.constraints.new('COPY_ROTATION'); c.target = src; c.subtarget = pb.name
    c.target_space = 'WORLD'; c.owner_space = 'WORLD'
    if pb.name in ('neck_01', 'Head') and HEAD_DAMP < 1.0:
        c.target_space = 'LOCAL'; c.owner_space = 'LOCAL'; c.influence = HEAD_DAMP
        lift = pb.constraints.new('TRANSFORM')
        lift.target = tgt; lift.subtarget = 'spine_03'
        lift.use_motion_extrapolate = False
        lift.map_from = 'ROTATION'; lift.map_to = 'ROTATION'; lift.from_rotation_mode = 'XYZ'
        lift.target_space = 'LOCAL'; lift.owner_space = 'LOCAL'
        lift.from_min_x_rot = -math.pi; lift.from_max_x_rot = math.pi
        lift.to_min_x_rot = math.pi * 0.35; lift.to_max_x_rot = -math.pi * 0.35
        lift.mix_mode_rot = 'ADD'
    if pb.name in ('pelvis', 'root'):
        c2 = pb.constraints.new('COPY_LOCATION'); c2.target = src; c2.subtarget = pb.name
        c2.target_space = 'WORLD'; c2.owner_space = 'WORLD'

if src.animation_data is None:
    src.animation_data_create()
baked = {}
for name, _ in HITS:
    act = find_src(name)
    set_action(src, act)
    f0, f1 = [int(round(v)) for v in act.frame_range]
    bpy.ops.object.select_all(action='DESELECT')
    tgt.select_set(True); bpy.context.view_layer.objects.active = tgt
    bpy.ops.object.mode_set(mode='POSE'); bpy.ops.pose.select_all(action='SELECT')
    set_action(tgt, None)
    bpy.ops.nla.bake(frame_start=f0, frame_end=f1, only_selected=True, visual_keying=True,
                     clear_constraints=False, use_current_action=False, bake_types={'POSE'})
    bpy.ops.object.mode_set(mode='OBJECT')
    nb = tgt.animation_data.action
    nb.use_fake_user = True
    baked[name] = (nb, f0, f1)
    set_action(tgt, None)
    print('BAKED', name, f0, f1, len(nb.fcurves) if hasattr(nb, 'fcurves') else '')

for pb in tgt.pose.bones:
    for c in list(pb.constraints):
        pb.constraints.remove(c)
bpy.data.objects.remove(src)

# --- rebuild NLA tracks: the 9 good clips + the 3 new ones, named for export ---
ad = tgt.animation_data
for t in list(ad.nla_tracks):
    ad.nla_tracks.remove(t)
set_action(tgt, None)
clips = dict(keep)
clips.update({n: v[0] for n, v in baked.items()})
for name, act in clips.items():
    act.name = name  # nothing else holds these names any more
    tr = ad.nla_tracks.new(); tr.name = name
    tr.strips.new(name, int(act.frame_range[0]), act)
    tr.mute = True
for a in list(bpy.data.actions):
    if a not in clips.values():
        bpy.data.actions.remove(a)
print('TRACKS', sorted(t.name for t in ad.nla_tracks))
for pb in tgt.pose.bones:
    pb.matrix_basis.identity()

bpy.ops.object.select_all(action='DESELECT')
tgt.select_set(True); zmesh.select_set(True)
bpy.ops.export_scene.gltf(filepath=OUT, use_selection=True, export_format='GLB', export_image_format='AUTO',
                          export_animations=True, export_animation_mode='NLA_TRACKS',
                          export_skins=True, export_all_influences=False, export_apply=False)
print('EXPORTED', OUT)
