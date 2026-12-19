import { Hono } from 'hono';
import { authRoute } from '../src/routes/auth.route';
import { describe, expect, it } from 'bun:test';
import { apr1 } from '../src/services/auth/session.service';
import {
  digest, mayManageUsers, mayMutate, normalizeUsername, sessionDeadline, shouldRotate, shouldTouch,
  validPassword, validRole, validUsername, SESSION_ABSOLUTE_MS, SESSION_IDLE_MS, SESSION_ROTATE_MS, SESSION_TOUCH_MS,
} from '../src/services/auth/security';

describe('Authentication security', () => {
  it('matches Apache APR1 htpasswd output', () => {
    expect(apr1('adminpassword', 'testsalt')).toBe('$apr1$testsalt$whrPRbusxE1/eicd7bmek.');
  });

  it('uses only the first eight salt characters', () => {
    expect(apr1('adminpassword', '$apr1$testsalt-extra$ignored'))
      .toBe('$apr1$testsalt$whrPRbusxE1/eicd7bmek.');
  });
});

describe('Database authentication rules', () => {
  it('validates account names, passwords and roles at the boundary', () => {
    expect(validUsername('NTNU.admin')).toBe(true);
    expect(validUsername('a')).toBe(false);
    expect(validUsername('bad name')).toBe(false);
    expect(validPassword('twelve-chars')).toBe(true);
    expect(validPassword('short')).toBe(false);
    expect(validRole('administrator')).toBe(true);
    expect(validRole('owner')).toBe(false);
    expect(normalizeUsername('  NTNU.Admin ')).toBe('ntnu.admin');
  });

  it('enforces the role hierarchy', () => {
    expect(mayMutate('administrator')).toBe(true);
    expect(mayMutate('operator')).toBe(true);
    expect(mayMutate('viewer')).toBe(false);
    expect(mayManageUsers('administrator')).toBe(true);
    expect(mayManageUsers('operator')).toBe(false);
  });

  it('hashes bearer material before persistence', () => {
    expect(digest('session-token')).toHaveLength(64);
    expect(digest('session-token')).not.toContain('session-token');
    expect(digest('session-token')).toBe(digest('session-token'));
  });

  it('rotates and touches sessions on bounded intervals', () => {
    const now = Date.now();
    const absolute = now + SESSION_ABSOLUTE_MS;
    expect(sessionDeadline(now, absolute)).toBe(now + SESSION_IDLE_MS);
    expect(shouldRotate(now - SESSION_ROTATE_MS, now)).toBe(true);
    expect(shouldRotate(now - SESSION_ROTATE_MS + 1, now)).toBe(false);
    expect(shouldTouch(now - SESSION_TOUCH_MS, now)).toBe(true);
    expect(shouldTouch(now - SESSION_TOUCH_MS + 1, now)).toBe(false);
  });
});

it('bounds login bodies without trusting Content-Length', async () => {
  const app = new Hono().route('/auth', authRoute);
  const response = await app.request('/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: ' '.repeat(4097) });
  expect(response.status).toBe(413);
});
