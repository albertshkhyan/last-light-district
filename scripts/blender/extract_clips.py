"""Write a small clip file: a UAL source GLB's skeleton (with a tiny decimated mannequin, so three.js sees real bones)
and only the named actions. The game retargets these onto each survivor at runtime.
usage: blender -b --factory-startup -P extract_clips.py -- <UAL.glb> <out.glb> <Action> [<Action> ...]
"""
import bpy, sys
argv = sys.argv[sys.argv.index('--') + 1:]
SRC, OUT, KEEP = argv[0], argv[1], argv[2:]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)
arm = [o for o in bpy.data.objects if o.type == 'ARMATURE'][0]
meshes = [o for o in bpy.data.objects if o.type == 'MESH']
keep_mesh = next((o for o in meshes if o.name.startswith('Mannequin')), meshes[0])
for o in meshes:
    if o is not keep_mesh: bpy.data.objects.remove(o)
d = keep_mesh.modifiers.new('d', 'DECIMATE'); d.ratio = 0.02
bpy.context.view_layer.objects.active = keep_mesh; keep_mesh.select_set(True)
bpy.ops.object.modifier_apply(modifier='d')
for m in list(keep_mesh.data.materials): pass
keep_mesh.data.materials.clear()
ad = arm.animation_data or arm.animation_data_create()
for t in list(ad.nla_tracks): ad.nla_tracks.remove(t)
ad.action = None
found = []
for a in list(bpy.data.actions):
    base = a.name.split('.')[0]
    if base in KEEP and base not in found:
        a.name = base
        tr = ad.nla_tracks.new(); tr.name = base; tr.strips.new(base, int(a.frame_range[0]), a); tr.mute = True
        found.append(base)
    else:
        bpy.data.actions.remove(a)
print('KEPT', found, 'missing', [k for k in KEEP if k not in found])
bpy.ops.object.select_all(action='SELECT')
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_animations=True, export_animation_mode='NLA_TRACKS',
                          export_skins=True, export_materials='NONE')
import os; print('EXPORTED', OUT, os.path.getsize(OUT))
