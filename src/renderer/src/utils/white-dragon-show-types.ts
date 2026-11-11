import type { WhiteDragonPerformancePose } from './white-dragon-performance-motion';
import type { WhiteDragonFlightFrame } from './white-dragon-flight';

type ShowRect = { left: number; top: number; width: number; height: number };

export type WhiteDragonShowTile = {
  bounds: ShowRect;
  bitmap: ImageBitmap;
  alpha: Uint8Array;
};

export type WhiteDragonShowArt = {
  /** Region to replace in the 903 × 1379 artwork coordinate system. */
  bounds: ShowRect;
  /** Prepared premultiplied texture replacements, with the last tile on top. */
  tiles?: readonly WhiteDragonShowTile[];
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
  /** Shared pelvis/chest placement instead of a local chest-width warp. */
  bodySupport?: number;
  flight?: Pick<WhiteDragonFlightFrame, 'wingStroke' | 'farWingStroke' | 'skirtDrift' | 'airTuck'>;
};

export type WhiteDragonShowAction = {
  id: string;
  label: string;
  detail: string;
  duration: number;
};
