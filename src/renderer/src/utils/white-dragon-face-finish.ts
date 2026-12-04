import { dragonLandmarks } from './white-dragon-rig';

const unit = (value: number) => Math.max(0, Math.min(1, value));
const smooth = (low: number, high: number, value: number) => {
  const t = unit((value - low) / (high - low));
  return t * t * (3 - 2 * t);
};
const eyes = [dragonLandmarks.leftEye, dragonLandmarks.rightEye] as const;

/** Finish only existing eye pigment in the registered 123×97 original-face ROI.
 * Apply once to each newly assembled face, never to the preceding finished frame.
 * No geometry, highlight, alpha or mouth pixels are added or resampled. */
export function finishWhiteDragonFace(data: Uint8ClampedArray, width: number, height: number): void {
  if (width !== 123 || height !== 97 || data.length !== width * height * 4) return;
  for (let index = 0; index < eyes.length; index++) {
    const [cx, cy, halfWidth, halfHeight] = eyes[index];
    const centerX = cx * 903 - 359, centerY = cy * 1379 - 139;
    const radiusX = halfWidth * 903, radiusY = halfHeight * 1379;
    const slope = dragonLandmarks.eyeSlopes[index];
    const left = Math.max(0, Math.floor(centerX - radiusX * 1.2));
    const right = Math.min(width, Math.ceil(centerX + radiusX * 1.2));
    const top = Math.max(0, Math.floor(centerY - radiusY * 1.3 - radiusX * Math.abs(slope)));
    const bottom = Math.min(height, Math.ceil(centerY + radiusY * 1.3 + radiusX * Math.abs(slope)));
    for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
      const p = (y * width + x) * 4;
      if (data[p + 3] < 245) continue;
      const nx = (x + .5 - centerX) / radiusX;
      const ny = (y + .5 - centerY - slope * (x + .5 - centerX)) / radiusY;
      const mask = (1 - smooth(.82, 1.2, Math.abs(nx))) * (1 - smooth(.8, 1.25, Math.abs(ny)));
      if (!mask) continue;
      const red = data[p], green = data[p + 1], blue = data[p + 2];
      const violet = unit((Math.min(red, blue) - green - 4) / 14);
      const light = red * .2126 + green * .7152 + blue * .0722;
      const pigment = violet * (1 - smooth(188, 224, light));
      if (!pigment || light <= 0) continue;
      const depth = (3.5 + 4.5 * (1 - smooth(80, 174, light))) * pigment * mask;
      // A common RGB multiplier keeps the painted hue. Only existing ink is
      // deepened; bright reflections and sclera cannot acquire a white halo.
      const scale = 1 - Math.min(depth / light, 8 / Math.max(red, green, blue));
      data[p] = red * scale;
      data[p + 1] = green * scale;
      data[p + 2] = blue * scale;
    }
  }
}
