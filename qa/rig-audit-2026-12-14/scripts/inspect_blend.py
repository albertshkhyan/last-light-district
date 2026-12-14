# Read-only: inspect UAL2.blend and Mannequin_F.blend contents. Never saves.
import bpy, sys, json, collections
argv = sys.argv[sys.argv.index('--') + 1:]
out = {}
out['file'] = bpy.data.filepath
out['objects'] = [(o.name, o.type, len(o.modifiers), [m.type for m in o.modifiers], o.parent.name if o.parent else None) for o in bpy.data.objects]
arms = [o for o in bpy.data.objects if o.type == 'ARMATURE']
out['armatures'] = {}
for a in arms:
    bones = a.data.bones
    cons = collections.Counter()
    for pb in a.pose.bones:
        for c in pb.constraints: cons[c.type] += 1
    out['armatures'][a.name] = {
        'bones': len(bones), 'deform': sum(b.use_deform for b in bones), 'non_deform': [b.name for b in bones if not b.use_deform][:80],
        'constraints': dict(cons), 'collections': [c.name for c in a.data.collections_all] if hasattr(a.data, 'collections_all') else [],
        'ik_bones': [pb.name for pb in a.pose.bones if any(c.type == 'IK' for c in pb.constraints)],
        'custom_shapes': sum(1 for pb in a.pose.bones if pb.custom_shape),
        'has_drivers': bool(a.animation_data and a.animation_data.drivers),
        'nla_tracks': [t.name for t in a.animation_data.nla_tracks][:20] if a.animation_data else [],
        'active_action': a.animation_data.action.name if a.animation_data and a.animation_data.action else None,
        'bone_names_sample': [b.name for b in bones][:100],
        'pose_position': a.data.pose_position,
    }
acts = bpy.data.actions
out['actions'] = len(acts)
out['action_names'] = sorted(a.name for a in acts)
# root channel / frame ranges / markers
def info(a):
    fr = a.frame_range
    try:
        groups = [g.name for g in a.groups]
    except Exception:
        groups = []
    return {'range': [fr[0], fr[1]], 'markers': [m.name for m in a.pose_markers], 'groups': len(groups), 'has_root': 'root' in groups,
            'fake_user': a.use_fake_user}
out['action_info_sample'] = {a.name: info(a) for a in list(acts)[:6]}
out['actions_with_markers'] = [a.name for a in acts if len(a.pose_markers)]
out['meshes'] = [(o.name, len(o.data.vertices), len(o.vertex_groups), bool(o.data.shape_keys)) for o in bpy.data.objects if o.type == 'MESH']
out['texts'] = [t.name for t in bpy.data.texts]
out['scenes'] = [s.name for s in bpy.data.scenes]
out['collections'] = [c.name for c in bpy.data.collections]
print('BLEND_JSON ' + json.dumps(out))
