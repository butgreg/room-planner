// Unit heuristic for PLY/STL, which carry no unit metadata. GLB always trusts its declared
// meters (glTF spec mandates meters) and gets unitScale 1 at high confidence unconditionally.
//
// For PLY/STL: try each candidate source-unit-to-meters scale, see which one(s) put the bbox's
// max dimension in a plausible room-scale range (1.5-20 m), and prefer whichever lands closest to
// a typical room dimension (5 m). Confidence is tracked so the UI can force a calibration banner
// when it isn't high (see the plan's "banner forces calibration when < high").

import type { UnitConfidence } from '@/core/types';

// mm, cm, inches, already-meters.
const CANDIDATE_SCALES = [0.001, 0.01, 0.0254, 1] as const;
const PLAUSIBLE_MIN_M = 1.5;
const PLAUSIBLE_MAX_M = 20;
const PREFERRED_M = 5;

export interface UnitHeuristicResult {
  unitScale: number;
  unitConfidence: UnitConfidence;
}

/**
 * `bboxMaxDimRaw` is the largest bbox extent (x, y, or z) in the file's raw, unscaled local
 * units.
 */
export function inferUnitScale(bboxMaxDimRaw: number): UnitHeuristicResult {
  if (bboxMaxDimRaw <= 0 || !Number.isFinite(bboxMaxDimRaw)) {
    // Degenerate/empty geometry: nothing sane to infer from. Fall back to meters, low confidence.
    return { unitScale: 1, unitConfidence: 'low' };
  }

  const inRange = CANDIDATE_SCALES.filter((scale) => {
    const dim = bboxMaxDimRaw * scale;
    return dim >= PLAUSIBLE_MIN_M && dim <= PLAUSIBLE_MAX_M;
  });

  const closestToPreferred = (scales: readonly number[]): number => {
    let best = 1;
    let bestDist = Infinity;
    for (const scale of scales) {
      const dist = Math.abs(bboxMaxDimRaw * scale - PREFERRED_M);
      if (dist < bestDist) {
        bestDist = dist;
        best = scale;
      }
    }
    return best;
  };

  if (inRange.length === 1) {
    return { unitScale: closestToPreferred(inRange), unitConfidence: 'medium' };
  }

  // Zero or multiple in-range candidates: ambiguous. Still produce a best-effort scale (closest
  // to the preferred 5 m reference, searched over ALL candidates so a zero-match case still picks
  // something reasonable) but flag it low confidence so the UI forces calibration.
  const fallbackPool = inRange.length > 0 ? inRange : CANDIDATE_SCALES;
  return { unitScale: closestToPreferred(fallbackPool), unitConfidence: 'low' };
}

export function glbUnitScale(): UnitHeuristicResult {
  return { unitScale: 1, unitConfidence: 'high' };
}
