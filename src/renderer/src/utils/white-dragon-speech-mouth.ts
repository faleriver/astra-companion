const unit = (value: number) => Math.max(0, Math.min(1, value));

/** Audio amplitude articulation only. No synthetic syllables or phoneme labels.
 * A slowly released level reference keeps quiet speech legible without letting
 * a small PCM noise floor open the mouth. All timing uses the renderer clock. */
export class WhiteDragonSpeechMouth {
  private at: number | null = null;
  private opening = 0;
  private level = .13;
  private voiced = false;

  reset(): void {
    this.at = null;
    this.opening = 0;
    this.level = .13;
    this.voiced = false;
  }

  sample(rms: number, at: number): number {
    if (!Number.isFinite(at) || this.at !== null && at < this.at) return this.opening;
    const elapsed = this.at === null ? 1 / 60 : Math.min(.12, at - this.at);
    this.at = at;
    const energy = Number.isFinite(rms) ? unit(rms) : 0;
    this.level = Math.max(.09, energy, this.level * Math.exp(-elapsed / 2.2));
    if (energy >= .012) this.voiced = true;
    else if (energy <= .007) this.voiced = false;
    const relative = unit((energy - .009) / (this.level - .009));
    const target = this.voiced ? .88 * Math.pow(relative, .68) : 0;
    // Fast arrival follows vowel attacks; shorter closure on a true gap lets
    // words separate instead of holding an almost-open mouth across pauses.
    const seconds = target > this.opening ? .026 : target === 0 ? .036 : .052;
    this.opening += (target - this.opening) * (1 - Math.exp(-elapsed / seconds));
    if (this.opening < .009 && target === 0) this.opening = 0;
    return this.opening;
  }
}
