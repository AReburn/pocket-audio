/**
 * Beat grouping (#67): how a bar is counted, as opposed to how many beats it has.
 *
 * In the compound and asymmetric /8 meters players count groups, not eighths:
 * 6/8 is felt in two (3+3) and 7/8 as 2+2+3. Simple meters (2/4 to 5/4) stay a
 * single group, so nothing changes for them. Pure functions, no DOM or audio.
 */

/** Group sizes for a bar of `beatsPerBar` beats; they always add up to `beatsPerBar`. */
export function groupsFor(beatsPerBar: number): number[] {
  if (beatsPerBar === 6) return [3, 3];
  if (beatsPerBar === 7) return [2, 2, 3];
  return [Math.max(1, Math.floor(beatsPerBar))];
}

/** Whether each beat of the bar is an eighth (6/8, 7/8): a beat is then already the smallest unit. */
export function isEighthMeter(beatsPerBar: number): boolean {
  return beatsPerBar === 6 || beatsPerBar === 7;
}

/** Indices of the beats that start a group, bar start included (6/8: [0, 3]; 7/8: [0, 2, 4]). */
export function groupStarts(beatsPerBar: number): number[] {
  const starts: number[] = [];
  let at = 0;
  for (const size of groupsFor(beatsPerBar)) {
    starts.push(at);
    at += size;
  }
  return starts;
}

/** True for a group's first beat other than the bar's first beat (the secondary accent). */
export function isGroupStart(index: number, beatsPerBar: number): boolean {
  return index > 0 && groupStarts(beatsPerBar).includes(index);
}

/** Subdivisions actually played: /8 meters have none (each beat is an eighth); the saved choice is kept for other meters. */
export function effectiveSubdivisions(subdivisions: number, beatsPerBar: number): number {
  return isEighthMeter(beatsPerBar) ? 1 : subdivisions;
}
