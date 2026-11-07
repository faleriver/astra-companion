import type { WhiteDragonPerformanceAction, WhiteDragonPerformanceEdits } from './white-dragon-performance-motion';

// Corrections relative to the original tracks at the named marks in
// white-dragon-performance-beats.ts. The underlying motion owns the stance.
export const whiteDragonLocalPerformancePoses: Readonly<Partial<Record<WhiteDragonPerformanceAction, WhiteDragonPerformanceEdits>>> = {
  shy: [
    { seconds: .24, offsets: { gazeX: -.16, gazeY: -.12, headRoll: .03 } },
    { seconds: .53, offsets: { gazeX: -.12, gazeY: -.08, headYaw: .12, headPitch: -.08, lean: .035 } },
    { seconds: 1.28, offsets: { headYaw: .16, headRoll: .09, lean: .10, turn: .05, shrug: -.06, wing: .12, tail: .055 } },
    { seconds: 1.98, offsets: { headYaw: .09, headPitch: .08, lean: .085, wing: .09, tail: .065 } },
    { seconds: 2.24, offsets: { gazeX: .17, gazeY: .17, headPitch: .13, headYaw: -.05, spineFlex: .035, lean: .06 } },
    { seconds: 2.68, offsets: { headRoll: .055, headPitch: .035, shrug: -.03 } },
  ],
  listen: [
    { seconds: .20, offsets: { gazeX: .13, headRoll: -.015, breath: -.02 } },
    { seconds: .50, offsets: { gazeX: .075, lean: -.07, breath: -.09 } },
    { seconds: .98, offsets: { gazeX: .05, headRoll: .085, lean: -.15, spineFlex: -.055, shrug: .025 } },
    { seconds: 1.41, offsets: { gazeX: .05, headRoll: .085, lean: -.15, spineFlex: -.055, breath: .065, shrug: .025 } },
    { seconds: 1.71, offsets: { gazeX: .05, headRoll: .08, lean: -.15, spineFlex: -.055 } },
    { seconds: 2.28, offsets: { gazeX: .04, gazeY: .075, headPitch: -.10, headRoll: .045, lean: -.14, spineFlex: -.05 } },
    { seconds: 2.63, offsets: { headRoll: .02, lean: -.085, spineFlex: -.035, breath: .03 } },
  ],
};
