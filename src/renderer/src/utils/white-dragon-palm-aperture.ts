import aperture from '../assets/white-dragon-palm/aperture.json';

/** The screenshot's trapped paper, outside measured visible parts.
 * No colors change and no white-color threshold is applied to costume pixels.
 */
export function clearWhiteDragonHandPaper(data: Uint8ClampedArray, width: number, height: number): void {
  if (width !== aperture.canvasSize[0] || height !== aperture.canvasSize[1]
    || data.length !== width * height * 4) throw new Error('DRAGON_APERTURE_CANVAS_SIZE');
  for (const run of aperture.runs) {
    const [y, x, levels] = run as [number, number, number[]];
    for (let index = 0; index < levels.length; index++) {
      const offset = ((y * width) + x + index) * 4 + 3;
      data[offset] = Math.min(data[offset], levels[index]);
    }
  }
}
