# Unreal retarget test: Defender v2 + UAL2 Walk_Fwd_Loop (2026-12-14)

Goal: retarget one UAL2 forward walk onto a copy of Defender v2 in Unreal 5.9 (IK Retargeter), export it as GLB with skin weights, and compare it with the game's current walk at the same ground speed. No game asset changes: the test files live in the Unreal test project, in `~/Downloads/last-light-district-assets/unreal-test/`, and in `qa/unreal-test-2026-12-14/exports/`. That folder is served by the dev server only and never shipped.

## Set up (done)

- **Test project:** `~/Documents/Unreal Projects/LLD_AnimTest/LLD_AnimTest.uproject`.
  - Blueprint-only, UE 5.9.
  - Plugins: ModelContextProtocol, AllToolsets, GLTFExporter, IKRig.
  - MCP server auto-start is set in `Saved/Config/MacEditor/EditorPerProjectUserSettings.ini`.
  - `.mcp.json` points at `http://127.0.0.1:8000/mcp`.
- **Inputs**, in `LLD_AnimTest/Import/` and in `~/Downloads/last-light-district-assets/unreal-test/import/`:
  - `defender_v2.glb`: a copy of the library's uncompressed V2. 65 joints, JPEG textures, no extensions.
  - `ual2_walk_fwd.glb`: the UAL2 mannequin with `A_TPose` and `Walk_Fwd_Loop` only. Made by `scripts/stage-ual2-clip.mjs`; checked equal to UAL2.glb (26,650 values, max difference 0). UAL2 is CC0.
- **Claude Code:**
  - `unreal-mcp` is registered for this repo (local scope).
  - Epic's `unreal-engine-skills-for-claude-code` plugin is installed (user scope).
  - `scripts/ue_mcp.py` drives the editor's MCP endpoint from a shell.

## Manual steps, if the editor needs a hand

Menu names are UE 5.9's; 5.4–5.8 are the same or very close.

1. **Open the project.** Double-click `LLD_AnimTest.uproject`, or use Epic Games Launcher → Unreal Engine → Library → Launch 5.9 → Browse → that file.
2. **Start MCP**, if it didn't start on its own. Press the backtick key to open the console, type `ModelContextProtocol.StartServer`, then Enter.
3. **Import.** In the Content Browser, choose Import, pick `Import/defender_v2.glb` into `/Game/Defender` and `Import/ual2_walk_fwd.glb` into `/Game/UAL2`. In the Interchange dialog:
   - Common Skeletal Meshes and Animations → Skeleton: **None**;
   - Animations → **Import Animations** on;
   - **Use 30Hz to Bake Bone Animation** on;
   - **Snap to Closest Frame Boundary** on.
   These are Quaternius's own settings (`Setup_UnrealEngine.png` in the UAL2 folder).
4. **IK Rigs.** Right-click each skeletal mesh → Create → **IK Rig**. Both use the UE mannequin bone names, so the retarget chains are generated automatically. Open each and check the Retargeting panel:
   - Retarget Root is `pelvis`;
   - chains include Spine, Neck, Head, LeftArm/RightArm (clavicle → hand), the finger chains, and LeftLeg/RightLeg (thigh → ball).
5. **IK Retargeter.** Right-click in the Content Browser → Animation → Retargeting → **IK Retargeter**.
   - Source IK Rig: UAL2 mannequin; Target IK Rig: Defender.
   - **Chain Mapping** tab: every target chain maps to its namesake; nothing left "None".
   - **Retarget pose:** the toolbar's Edit Retarget Pose. Both bind poses are A-poses; if the arms differ, right-click → **Auto Align → All Bones** on the target, then check the arms and hands from the front and side.
6. **Retarget the clip.** In the Retargeter's Asset Browser, select `Walk_Fwd_Loop` → **Export Selected Animations** → `/Game/Retargeted`.
7. **Export GLB.** Right-click the retargeted AnimSequence → Asset Actions → **Export…** → file type glTF Binary (`.glb`). Save it as `qa/unreal-test-2026-12-14/exports/defender_v2_walk_ue.glb` in this repo. In glTF Export Options:
   - **Export Vertex Skin Weights** on;
   - **Export Animation Sequences** on;
   - **Export Uniform Scale** 0.01, which takes Unreal's cm to metres;
   - leave the rest at defaults.

## Compare (run from the repo root)

```
node --experimental-strip-types qa/unreal-test-2026-12-14/scripts/walk_compare.mjs 1.4 qa/unreal-test-2026-12-14/exports/defender_v2_walk_ue.glb > qa/unreal-test-2026-12-14/walk_compare_ue.json
node qa/unreal-test-2026-12-14/scripts/booth_compare.mjs /qa/unreal-test-2026-12-14/exports/defender_v2_walk_ue.glb Walk_Fwd_Loop qa/unreal-test-2026-12-14/ue <exported clip name>
```

Booth by hand: `/motion-booth.html?model=defender,test:/qa/unreal-test-2026-12-14/exports/defender_v2_walk_ue.glb&clip=Walk_Fwd_Loop&testclip=<exported clip name>`

Baseline, before Unreal (`walk_compare_baseline.json`), all at 1.4 m/s:
- The game's UAL1 Walk_Loop and UAL2 Walk_Fwd_Loop on Defender v2 measure the same:
  - slide median 3.3–3.5 cm/s (mean ~28, from touchdown and lift-off frames);
  - knees 10–88°, no hyperextension;
  - wrist 6–28°;
  - pelvis drift 0; loop closure 0°.
- The UAL2 mannequin playing its own clip: slide median 3.7, mean 24.
