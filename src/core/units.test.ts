import { describe, expect, it } from 'vitest';
import { formatDual, formatLength, parseLength } from './units';

describe('formatLength', () => {
  it('formats metric units', () => {
    expect(formatLength(0.6, 'mm')).toBe('600mm');
    expect(formatLength(0.6, 'cm')).toBe('60.0cm');
    expect(formatLength(2.4256, 'm')).toBe('2.43m');
  });

  it('formats inches with sixteenth fractions', () => {
    expect(formatLength(0.0254, 'in')).toBe('1″');
    expect(formatLength(0.0254 * 1.625, 'in')).toBe('1⅝″');
  });

  it('formats feet-inches, rounding the inch remainder up to a foot when needed', () => {
    expect(formatLength(2.4257, 'ftin')).toBe('7′ 11½″');
    expect(formatLength(0.3048 - 0.0001, 'ftin')).toBe('1′ 0″');
  });

  it('handles negative lengths', () => {
    expect(formatLength(-0.6, 'm')).toBe('-0.60m');
  });
});

describe('formatDual', () => {
  it('returns both unit systems', () => {
    expect(formatDual(2.4257)).toEqual({ metric: '2.43m', imperial: '7′ 11½″' });
  });
});

describe('parseLength', () => {
  it('parses explicit-unit strings regardless of defaultUnit', () => {
    expect(parseLength('600mm')).toBeCloseTo(0.6, 6);
    expect(parseLength('60cm')).toBeCloseTo(0.6, 6);
    expect(parseLength('1.5m')).toBeCloseTo(1.5, 6);
    expect(parseLength('32in')).toBeCloseTo(32 * 0.0254, 6);
    expect(parseLength('32"')).toBeCloseTo(32 * 0.0254, 6);
  });

  it('parses feet-inches combos', () => {
    expect(parseLength(`7' 3"`)).toBeCloseTo(7 * 0.3048 + 3 * 0.0254, 6);
    expect(parseLength(`2'6`)).toBeCloseTo(2 * 0.3048 + 6 * 0.0254, 6);
    expect(parseLength(`7'`)).toBeCloseTo(7 * 0.3048, 6);
  });

  it('parses fractional inches', () => {
    expect(parseLength(`11-5/8"`)).toBeCloseTo(11.625 * 0.0254, 6);
    expect(parseLength(`11 5/8in`)).toBeCloseTo(11.625 * 0.0254, 6);
    expect(parseLength(`5/8in`)).toBeCloseTo(0.625 * 0.0254, 6);
  });

  it('interprets bare numbers using defaultUnit', () => {
    expect(parseLength('600', 'mm')).toBeCloseTo(0.6, 6);
    expect(parseLength('60', 'cm')).toBeCloseTo(0.6, 6);
    expect(parseLength('1.5', 'm')).toBeCloseTo(1.5, 6);
    expect(parseLength('32', 'in')).toBeCloseTo(32 * 0.0254, 6);
    expect(parseLength('32', 'ftin')).toBeCloseTo(32 * 0.0254, 6);
  });

  it('round-trips format -> parse for a range of values', () => {
    const values = [0.01, 0.6, 1.234, 2.4257, 10.001];
    for (const v of values) {
      for (const unit of ['mm', 'cm', 'm', 'in', 'ftin'] as const) {
        const formatted = formatLength(v, unit);
        const parsed = parseLength(formatted, unit);
        expect(parsed).not.toBeNull();
        // Each unit's display precision bounds its own round-trip error: mm rounds to whole
        // millimeters, m to centimeters, in/ftin to sixteenths of an inch.
        const tolerance = unit === 'mm' ? 0.0006 : unit === 'm' ? 0.006 : 0.002;
        expect(Math.abs((parsed as number) - v)).toBeLessThan(tolerance);
      }
    }
  });

  it('returns null for garbage input', () => {
    expect(parseLength('')).toBeNull();
    expect(parseLength('abc')).toBeNull();
    expect(parseLength('12/0"')).toBeNull();
  });
});
