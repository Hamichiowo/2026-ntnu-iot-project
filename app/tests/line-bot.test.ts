import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { createDecipheriv, randomBytes } from 'node:crypto';
import { encryptLineBotToken, parseLineBotToken } from '../src/services/integrations/line-bot.service';
let previous: string | undefined;
let key: Buffer;
beforeEach(() => { previous = process.env.LINE_BOT_TOKEN_ENCRYPTION_KEY; key = randomBytes(32); process.env.LINE_BOT_TOKEN_ENCRYPTION_KEY = key.toString('base64'); });
afterEach(() => { if (previous === undefined) delete process.env.LINE_BOT_TOKEN_ENCRYPTION_KEY; else process.env.LINE_BOT_TOKEN_ENCRYPTION_KEY = previous; });
function decrypt(user: number, value: Buffer) {
  const cipher = createDecipheriv('aes-256-gcm', key, value.subarray(1, 13));
  cipher.setAAD(Buffer.from(`line-bot-token:user:${user}`));
  cipher.setAuthTag(value.subarray(13, 29));
  return Buffer.concat([cipher.update(value.subarray(29)), cipher.final()]).toString('utf8');
}
describe('private LINE token boundary', () => {
  it('only accepts a token, never an account id supplied by the caller', () => {
    const token = randomBytes(32).toString('base64');
    expect(parseLineBotToken({ token: ` ${token} ` })).toBe(token);
    for (const body of [null, [], { token, user_id: 2 }, { token: 'short' }, { token: 'Bearer ' + token }, { token: token + '\r\nInjected: value' }, { token: 'x'.repeat(4097) }]) {
      expect(() => parseLineBotToken(body)).toThrow();
    }
  });
  it('encrypts with fresh nonces and authenticates the owning account', () => {
    const token = randomBytes(48).toString('base64');
    const a = encryptLineBotToken(7, token), b = encryptLineBotToken(7, token);
    expect(a[0]).toBe(1);
    expect(a.equals(b)).toBe(false);
    expect(a.includes(Buffer.from(token))).toBe(false);
    expect(decrypt(7, a)).toBe(token);
    expect(() => decrypt(8, a)).toThrow();
    const modified = Buffer.from(a); modified[modified.length - 1] ^= 1;
    expect(() => decrypt(7, modified)).toThrow();
  });
  it('fails closed when no valid private encryption key is configured', () => {
    delete process.env.LINE_BOT_TOKEN_ENCRYPTION_KEY;
    expect(() => encryptLineBotToken(7, 'x'.repeat(32))).toThrow();
    process.env.LINE_BOT_TOKEN_ENCRYPTION_KEY = randomBytes(16).toString('base64');
    expect(() => encryptLineBotToken(7, 'x'.repeat(32))).toThrow();
  });
});
