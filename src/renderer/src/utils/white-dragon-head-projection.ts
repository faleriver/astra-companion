/** A small image-plane offset for the original head patch. The eye, nose,
 * mouth and their texture coordinates move together. */
export function whiteDragonHeadOffset(yaw: number, pitch: number): readonly [number, number] {
  const limit = (angle: number) => Number.isFinite(angle) ? Math.max(-.18, Math.min(.18, angle)) : 0;
  return [82 * Math.sin(limit(yaw)), 69 * Math.sin(limit(pitch))];
}
