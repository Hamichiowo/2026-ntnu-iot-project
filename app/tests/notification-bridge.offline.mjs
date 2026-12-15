// Run with Node 22.22+: node --experimental-transform-types app/tests/notification-bridge.offline.mjs
// Uses the actual TypeScript modules. All HTTP and native bridge operations are mocked.
import { registerHooks } from 'node:module';
import assert from 'node:assert/strict';

registerHooks({
  resolve(specifier, context, next) {
    try { return next(specifier, context); }
    catch (error) {
      if (error.code === 'ERR_MODULE_NOT_FOUND' && specifier.startsWith('.')) return next(specifier + '.ts', context);
      throw error;
    }
  },
});
const events = [];
const installationId = '11111111-1111-4111-8111-111111111111';
const deviceId = '22222222-2222-4222-8222-222222222222';
let ticket = '', enabled = false, boundUser, boundDevice, loginUser = 1, failDisable = false;
let registerGate, registerStarted, loginGate, loginStarted, logoutGate, logoutStarted, meGate, oldGate;
function gate() {
  let release;
  const promise = new Promise(resolve => { release = resolve; });
  return { promise, release };
}
const bridge = {
  onmessage: null,
  postMessage(text) {
    const request = JSON.parse(text);
    events.push('native:' + request.action);
    let success = true;
    if (request.action === 'disable') {
      if (failDisable) success = false;
      else { enabled = false; boundUser = undefined; boundDevice = undefined; ticket = ''; }
    }
    if (request.action === 'enable') { enabled = true; ticket = request.id; }
    if (request.action === 'status' && enabled) ticket = request.id;
    if (request.action === 'bind') {
      success = enabled && request.id === ticket;
      if (success) { boundUser = request.userId; boundDevice = request.deviceId; ticket = ''; }
    }
    const reply = { id: request.id, success, permission: true, enabled, installationId, userId: boundUser, deviceId: boundDevice };
    if ((request.action === 'enable' || request.action === 'status') && enabled) reply.token = 'synthetic-offline-notification-token';
    queueMicrotask(() => bridge.onmessage?.({ data: JSON.stringify(reply) }));
  },
};
Object.defineProperty(globalThis, 'window', { value: { ClothespinNotifications: bridge }, configurable: true });
Object.defineProperty(globalThis, 'location', {
  value: { pathname: '/settings', search: '', hash: '', assign() { throw new Error('Unexpected redirect from stale response'); } },
  configurable: true,
});
const account = id => ({ id, username: 'offline-test-' + id, role: 'viewer' });
globalThis.fetch = async input => {
  const path = String(input), id = loginUser;
  events.push('http:' + path);
  if (path.endsWith('/login')) {
    loginStarted?.(); if (loginGate) await loginGate;
    return Response.json({ success: true, user: account(id), csrfToken: 'offline-csrf' });
  }
  if (path.endsWith('/logout')) {
    logoutStarted?.(); if (logoutGate) await logoutGate;
    return Response.json({ success: true });
  }
  if (path.endsWith('/me')) {
    if (meGate) await meGate;
    return Response.json({ success: true, user: account(id), csrfToken: 'old-csrf' });
  }
  if (path === '/old-session') { await oldGate; return Response.json({ success: false }, { status: 401 }); }
  if (path.endsWith('/notifications/device')) {
    registerStarted?.(); if (registerGate) await registerGate;
    return Response.json({ success: true, device_id: deviceId, user_id: id });
  }
  if (path.endsWith('/notifications')) return Response.json({
    success: true, available: true,
    preferences: { enabled: true, dry_enabled: true, weather_enabled: true },
    devices: [{ id: deviceId, enabled: true, updated_at: new Date().toISOString() }],
  });
  throw new Error('Unexpected offline request ' + path);
};

const auth = await import('../../web/src/composables/useAuth.ts');
const push = await import('../../web/src/composables/usePushNotifications.ts');
assert.equal((await auth.login('one', 'synthetic-password')).ok, true);
assert.deepEqual(events.slice(0, 2), ['native:disable', 'http:/api/v1/auth/login']);
events.length = 0;
await Promise.all([push.enableNativeNotifications(), push.syncNativeNotificationStatus()]);
assert.equal(boundUser, 1);
assert.ok(events.indexOf('native:bind') < events.indexOf('native:status'));

const registration = gate(), registrationEntered = gate();
registerGate = registration.promise; registerStarted = registrationEntered.release;
const pending = push.enableNativeNotifications(), rejected = assert.rejects(pending);
await registrationEntered.promise;
await push.disableNativeNotifications();
registration.release(); await rejected;
assert.equal(enabled, false);
registerGate = undefined; registerStarted = undefined;
await push.enableNativeNotifications();

const old = gate(), me = gate();
oldGate = old.promise; meGate = me.promise;
const oldRequest = auth.apiFetch('/old-session'), checking = auth.checkSession();
const login = gate(), loginEntered = gate();
loginGate = login.promise; loginStarted = loginEntered.release; loginUser = 2;
const switching = auth.login('two', 'synthetic-password');
await loginEntered.promise;
await assert.rejects(push.enableNativeNotifications());
assert.equal((await auth.login('overlap', 'synthetic-password')).ok, false);
login.release(); assert.equal((await switching).ok, true);
loginGate = undefined; loginStarted = undefined;
await push.enableNativeNotifications();
assert.equal(boundUser, 2);
const before = events.length;
old.release(); me.release(); await oldRequest; await checking;
assert.equal(boundUser, 2);
assert.equal(auth.useAuth().user.value.id, 2);
assert.equal(events.length, before);

const logout = gate(), logoutEntered = gate();
logoutGate = logout.promise; logoutStarted = logoutEntered.release;
events.length = 0;
const leaving = auth.logout();
await logoutEntered.promise;
await assert.rejects(push.enableNativeNotifications());
assert.equal(events[0], 'native:disable');
logout.release(); await leaving;
assert.equal(enabled, false);
assert.equal(auth.useAuth().user.value, null);
assert.equal((await auth.login('two', 'synthetic-password')).ok, true);
await push.enableNativeNotifications();
await assert.rejects(auth.endCurrentSession(async () => { throw new Error('Synthetic mutation rejection'); }));
assert.equal(auth.useAuth().user.value.id, 2);
assert.equal(auth.useAuth().transitioning.value, false);
assert.equal(enabled, false);
await push.enableNativeNotifications();
failDisable = true;
let serverRevoked = false;
const ended = await auth.endCurrentSession(async () => { serverRevoked = true; });
assert.equal(serverRevoked, true);
assert.equal(ended.nativeConfirmed, false);
assert.equal(auth.useAuth().user.value, null);
const loginCount = events.filter(event => event === 'http:/api/v1/auth/login').length;
assert.equal((await auth.login('blocked', 'synthetic-password')).ok, false);
assert.equal(events.filter(event => event === 'http:/api/v1/auth/login').length, loginCount);
failDisable = false;
await push.disableNativeNotifications();
console.log('PASS: ticket reuse, serialized registration, cancellation, auth-transition barriers, stale responses, logout and own-session mutation failure paths; zero network calls.');
