/**
 * UAL1 stride loops whose ground speed Gait.measureGait gets wrong, calibrated once on the UAL1 mannequin and scaled to a
 * body by its hips height (as the UAL2 loops are, see ual2Calibration.ts).
 *
 * Sprint_Loop runs on the ball of the foot. Its ankle drops within measureGait's 3 cm contact band about four frames
 * before the ball lands, while the foot is still swinging in at ~1 m/s, so those frames pull the measured speed down:
 * 7.05 m/s on the mannequin and 5.45–7.65 across the survivors, depending on which frames a body's ankle height lets in
 * (the Defender v2, Fighter and Scout measured their sprint slower than their jog). Measured from the ball's contact
 * alone (ball within 4 cm of its lowest), the planted ball sweeps back at 8.97 (left) / 8.81 (right) m/s, over 16% of
 * the cycle on each foot. The same method gives 0.98 for Walk_Loop and 5.95 for Jog_Fwd_Loop, within 3% of measureGait
 * (1.01 and 6.03, clean plants), so those two stay measured per body. The root-motion file says 8.25: its root
 * under-travels the feet, as the jog's does (5.36 against 5.95).
 *
 * phase: left-ball touchdown (0.05) minus the jog's offset between the two methods (0.03 vs measureGait's 0.01), so the
 * sprint keeps measureGait's convention and a jog/sprint blend stays on one foot.
 * Probe: qa/m2-armed-motion/scripts/stance_cal.mjs (and sprint_frames.mjs for the per-frame view).
 */
export const UAL1_STRIDE_CAL: Record<string, { footSpeed: number; phase: number }> = {
  Sprint_Loop: { footSpeed: 8.9, phase: 0.03 },
};

/** Hips height of the UAL1 mannequin in its bind pose (m). */
export const UAL1_HIP_HEIGHT = 0.917;

/** No-slide ground speed (m/s) of a calibrated UAL1 loop on a body with hips at `hips` (same units), else 0. */
export function ual1Speed(name: string, hips: number) {
  const c = UAL1_STRIDE_CAL[name];
  return c ? (c.footSpeed * hips) / UAL1_HIP_HEIGHT : 0;
}
