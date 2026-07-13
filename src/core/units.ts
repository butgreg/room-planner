// The only module in the app that knows non-meter units exist. All stored values are meters;
// this module converts at the UI boundary only. See CLAUDE.md invariant #1.

import type { DisplayUnit } from './types';

const MM_PER_M = 1000;
const CM_PER_M = 100;
const IN_PER_M = 1 / 0.0254;
const M_PER_FT = 0.3048;

// Sixteenth-inch fraction glyphs, reduced to the simplest denominator that has a common glyph.
const SIXTEENTHS: Record<number, string> = {
  1: '1/16',
  2: '⅛', // vulgar fraction one eighth
  3: '3/16',
  4: '¼', // one quarter
  5: '5/16',
  6: '⅜', // three eighths
  7: '7/16',
  8: '½', // one half
  9: '9/16',
  10: '⅝', // five eighths
  11: '11/16',
  12: '¾', // three quarters
  13: '13/16',
  14: '⅞', // seven eighths
  15: '15/16',
};

function fractionSuffix(sixteenths: number): string {
  if (sixteenths === 0) return '';
  const glyph = SIXTEENTHS[sixteenths] ?? `${sixteenths}/16`;
  // Unicode vulgar-fraction glyphs read fine glued to the whole number (e.g. "11⅝");
  // the plain "n/16" fallback needs a separating space or it reads as one long number.
  return glyph.length === 1 ? glyph : ` ${glyph}`;
}

function roundToSixteenth(inches: number): { whole: number; sixteenths: number } {
  const totalSixteenths = Math.round(inches * 16);
  let whole = Math.floor(totalSixteenths / 16);
  let rem = totalSixteenths - whole * 16;
  if (rem === 16) {
    whole += 1;
    rem = 0;
  }
  return { whole, sixteenths: rem };
}

/** Formats meters for display in a single unit. */
export function formatLength(meters: number, unit: DisplayUnit): string {
  const sign = meters < 0 ? '-' : '';
  const abs = Math.abs(meters);
  switch (unit) {
    case 'mm':
      return `${sign}${Math.round(abs * MM_PER_M)}mm`;
    case 'cm':
      return `${sign}${(abs * CM_PER_M).toFixed(1)}cm`;
    case 'm':
      return `${sign}${abs.toFixed(2)}m`;
    case 'in': {
      const { whole, sixteenths } = roundToSixteenth(abs * IN_PER_M);
      return `${sign}${whole}${fractionSuffix(sixteenths)}″`; // double prime
    }
    case 'ftin': {
      const totalInches = abs * IN_PER_M;
      let feet = Math.floor(totalInches / 12 + 1e-9);
      let { whole, sixteenths } = roundToSixteenth(totalInches - feet * 12);
      if (whole === 12) {
        feet += 1;
        whole = 0;
        sixteenths = 0;
      }
      return `${sign}${feet}′ ${whole}${fractionSuffix(sixteenths)}″`; // prime, double prime
    }
    default:
      return `${sign}${abs.toFixed(2)}m`;
  }
}

/** Both unit systems side by side, e.g. for a measurement label chip. */
export function formatDual(meters: number): { metric: string; imperial: string } {
  return { metric: formatLength(meters, 'm'), imperial: formatLength(meters, 'ftin') };
}

// Reverse of the glyphs formatLength emits, so parseLength can round-trip its own output.
const FRACTION_GLYPHS: Record<string, string> = {
  '⅛': '1/8',
  '¼': '1/4',
  '⅜': '3/8',
  '½': '1/2',
  '⅝': '5/8',
  '¾': '3/4',
  '⅞': '7/8',
};

function expandFractionGlyphs(s: string): string {
  return s.replace(/(\d)?([⅛¼⅜½⅝¾⅞])/g, (_, digit: string | undefined, glyph: string) => {
    const expanded = FRACTION_GLYPHS[glyph] ?? '';
    return digit ? `${digit} ${expanded}` : expanded;
  });
}

const FRACTION_RE = /^(\d+)\s*\/\s*(\d+)$/;

function parseInchesToken(token: string): number | null {
  const t = token.trim();
  if (!t) return 0;
  const parts = t.split(/[\s-]+/).filter(Boolean);
  if (parts.length === 2) {
    const whole = Number(parts[0]);
    const fracMatch = parts[1]?.match(FRACTION_RE);
    if (!Number.isNaN(whole) && fracMatch) {
      const num = Number(fracMatch[1]);
      const den = Number(fracMatch[2]);
      if (den === 0) return null;
      return whole + num / den;
    }
    return null;
  }
  if (parts.length === 1 && parts[0] !== undefined) {
    const fracMatch = parts[0].match(FRACTION_RE);
    if (fracMatch) {
      const num = Number(fracMatch[1]);
      const den = Number(fracMatch[2]);
      if (den === 0) return null;
      return num / den;
    }
    const n = Number(parts[0]);
    return Number.isNaN(n) ? null : n;
  }
  return null;
}

/**
 * Parses freeform user input into meters. Accepts an explicit unit suffix (mm, cm, m, in, ", ft/in
 * combos like 7'3", 2'6, 11-5/8") regardless of `defaultUnit`; a bare number is interpreted in
 * `defaultUnit` ('ftin' bare numbers are treated as inches, matching how imperial dimension fields
 * are typed in practice). Returns null when unparseable.
 */
export function parseLength(input: string, defaultUnit: DisplayUnit = 'm'): number | null {
  const s = expandFractionGlyphs(input.trim()).replace(/[′″]/g, (m) => (m === '′' ? "'" : '"'));
  if (!s) return null;

  const ftInMatch = s.match(/^(-?\d+(?:\.\d+)?)\s*'\s*(.*?)"?\s*$/);
  if (ftInMatch?.[1] !== undefined) {
    const feet = Number(ftInMatch[1]);
    if (Number.isNaN(feet)) return null;
    const rest = ftInMatch[2] ?? '';
    const inches = rest ? parseInchesToken(rest) : 0;
    if (inches === null) return null;
    const sign = feet < 0 ? -1 : 1;
    return sign * (Math.abs(feet) * M_PER_FT + inches * (1 / IN_PER_M));
  }

  const mmMatch = s.match(/^(-?\d+(?:\.\d+)?)\s*mm$/i);
  if (mmMatch?.[1] !== undefined) return Number(mmMatch[1]) / MM_PER_M;

  const cmMatch = s.match(/^(-?\d+(?:\.\d+)?)\s*cm$/i);
  if (cmMatch?.[1] !== undefined) return Number(cmMatch[1]) / CM_PER_M;

  const mMatch = s.match(/^(-?\d+(?:\.\d+)?)\s*m$/i);
  if (mMatch?.[1] !== undefined) return Number(mMatch[1]);

  const inMatch = s.match(/^(-?(?:\d+(?:\.\d+)?(?:[\s-]+\d+\/\d+)?|\d+\/\d+))\s*(?:in|")$/i);
  if (inMatch?.[1] !== undefined) {
    const inches = parseInchesToken(inMatch[1]);
    return inches === null ? null : inches * (1 / IN_PER_M);
  }

  // Bare number: interpret using defaultUnit's natural unit.
  const bare = Number(s);
  if (Number.isNaN(bare)) return null;
  switch (defaultUnit) {
    case 'mm':
      return bare / MM_PER_M;
    case 'cm':
      return bare / CM_PER_M;
    case 'in':
    case 'ftin':
      return bare * (1 / IN_PER_M);
    default:
      return bare;
  }
}
