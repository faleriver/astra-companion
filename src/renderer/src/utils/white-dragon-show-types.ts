import type { WhiteDragonPerformancePose } from './white-dragon-performance-motion';
import type { WhiteDragonFlightFrame } from './white-dragon-flight';

export type WhiteDragonShowArt = {
  /** Region to replace in the 903 × 1379 artwork coordinate system. */
  bounds: { left: number; top: number; width: number; height: number };
  paint(context: CanvasRenderingContext2D): void;
};

export type WhiteDragonShowFrame = {
  phase: string;
  pose?: Partial<WhiteDragonPerformancePose>;
  art?: WhiteDragonShowArt;
  /** Whole-character displacement in units of fitted character height. */
  lift?: number;
  x?: number;
  /** Foreshortening of the torso during the grounded turn. */
  turnDepth?: number;
  flight?: Pick<WhiteDragonFlightFrame, 'wingStroke' | 'farWingStroke' | 'skirtDrift'>;
};

export type WhiteDragonShowAction = {
  id: string;
  label: string;
  detail: string;
  duration: number;
};
