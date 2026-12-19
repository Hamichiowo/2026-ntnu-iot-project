import { describe, expect, it } from 'bun:test';
import { HttpError } from '../src/lib/errors';
import { CODE_LENGTH, claimCodeFor, codeMatches, normalizeCode, parseClaim, parseDeviceId } from '../src/services/clothes/claims.service';

const SECRET = 'a'.repeat(64);

describe('clip claim codes', () => {
  it('are 8 characters without look-alikes, the same every time for the same clip', () => {
    const code = claimCodeFor(SECRET, 'FC012CD245E0');
    expect(code).toHaveLength(CODE_LENGTH);
    expect(code).toMatch(/^[2-9A-HJ-NP-Z]{8}$/);
    expect(claimCodeFor(SECRET, 'FC012CD245E0')).toBe(code);
  });

  it('differ per clip and per site', () => {
    expect(claimCodeFor(SECRET, 'FC012CD245E0')).not.toBe(claimCodeFor(SECRET, 'FC012CD245E1'));
    expect(claimCodeFor(SECRET, 'FC012CD245E0')).not.toBe(claimCodeFor('b'.repeat(64), 'FC012CD245E0'));
  });

  it('match whatever case, spaces or dashes were typed, and nothing else', () => {
    const code = claimCodeFor(SECRET, 'FC012CD245E0');
    const typed = `${code.slice(0, 4).toLowerCase()}- ${code.slice(4)}`;
    expect(normalizeCode(typed)).toBe(code);
    expect(codeMatches(SECRET, 'FC012CD245E0', typed)).toBe(true);
    expect(codeMatches(SECRET, 'FC012CD245E1', code)).toBe(false);
    expect(codeMatches(SECRET, 'FC012CD245E0', code.slice(0, 7))).toBe(false);
    expect(codeMatches(SECRET, 'FC012CD245E0', '')).toBe(false);
  });
});

describe('claim input', () => {
  it('accepts a device id in any case and with colons', () => {
    expect(parseDeviceId('fc:01:2c:d2:45:e0')).toBe('FC012CD245E0');
    expect(() => parseDeviceId('FC012CD245')).toThrow(HttpError);
    expect(() => parseDeviceId('GG012CD245E0')).toThrow(HttpError);
  });

  it('needs a device id and a code; the name is optional', () => {
    expect(parseClaim({ device_id: 'FC012CD245E0', code: 'K7Q2-M9XD' })).toEqual({ deviceId: 'FC012CD245E0', code: 'K7Q2-M9XD', name: null });
    expect(parseClaim({ device_id: 'FC012CD245E0', code: 'x', name: ' 陽台 ' }).name).toBe('陽台');
    expect(parseClaim({ device_id: 'FC012CD245E0', code: 'x', name: '' }).name).toBeNull();
    expect(() => parseClaim({ device_id: 'FC012CD245E0' })).toThrow('認領碼');
    expect(() => parseClaim({ device_id: 'FC012CD245E0', code: 'x', name: 'x'.repeat(41) })).toThrow('40');
    expect(() => parseClaim({ device_id: 'FC012CD245E0', code: 'x', extra: 1 })).toThrow(HttpError);
  });
});
