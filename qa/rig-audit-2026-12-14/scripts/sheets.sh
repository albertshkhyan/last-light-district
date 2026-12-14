#!/bin/bash
cd /private/tmp/claude-501/s/625265173368/scratchpad/audit/out/body
S=/private/tmp/claude-501/s/625265173368/scratchpad/audit/out/sheets; mkdir -p $S
row(){ local name=$1; local files=(); for i in mannequin engineer defender fighter scout; do f=${i}_$name.png; if [ -f $f ]; then files+=($f); else files+=("xc:#333[520x760]"); fi; done
  magick "${files[@]}" -resize x520 +append $S/row_$name.png; }
for n in rest_front_xray rest_side_xray rest_q34 rest_side pose_arms_up_front pose_tpose_front pose_rifle_q34 pose_rifle_front_xray pose_elbow135_q34 pose_elbow135_front_xray pose_wrist_twist90_q34 pose_knee130_side pose_crouch_side pose_crouch_front pose_stride_side_xray pose_knee130_side_xray; do row $n; done
magick $S/row_rest_front_xray.png $S/row_rest_side_xray.png -append -resize 2000x $S/A_rest_skeleton.png
magick $S/row_pose_elbow135_q34.png $S/row_pose_wrist_twist90_q34.png -append -resize 2000x $S/B_arm_deform.png
magick $S/row_pose_knee130_side.png $S/row_pose_crouch_front.png -append -resize 2000x $S/C_leg_deform.png
magick $S/row_pose_arms_up_front.png $S/row_pose_rifle_q34.png -append -resize 2000x $S/D_shoulder_deform.png
ls $S
