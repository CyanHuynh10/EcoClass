const assert = require('node:assert/strict');
const test = require('node:test');
const { createCoreApi } = require('../dist/core-api.js');
const { CoreAuth, createAdminRecord, sessionKey } = require('../dist/core-auth.js');

test('admin session, rotation, Origin, CSRF, revoke and expiry through the API', async () => {
  const admin = await createAdminRecord('fixture-admin', 'fixture-only-password');
  const sessions = new Map();
  let now = Date.parse('2026-12-17T00:00:00Z');
  const client = { async send({ input, constructor: command }) {
    switch (command.name) {
      case 'GetCommand':
        assert.equal(input.ConsistentRead, true);
        return { Item: input.TableName === 'config' ? admin : sessions.get(input.Key.PK) };
      case 'TransactWriteCommand':
        for (const { Put, Update } of input.TransactItems) {
          if (Put) sessions.set(Put.Item.PK, Put.Item);
          if (Update) sessions.get(Update.Key.PK).revokedAt = Update.ExpressionAttributeValues[':now'];
        }
        return {};
      case 'UpdateCommand':
        sessions.get(input.Key.PK).revokedAt = input.ExpressionAttributeValues[':now'];
        return {};
      default:
        assert.fail(command.name);
    }
  } };
  const origin = 'https://fixture.example';
  const service = { listClassrooms: () => ({ items: [], nextCursor: null }) };
  const api = createCoreApi(service, new CoreAuth(client, 'config', 'sessions', 'test', origin, () => new Date(now)));
  const send = (method, path, headers = {}, body) => api({
    httpMethod: method,
    path: '/api/v1' + path,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const input = { username: 'fixture-admin', password: 'fixture-only-password' };
  assert.equal((await send('GET', '/classrooms')).statusCode, 401);
  assert.equal((await send('POST', '/auth/login', {}, input)).statusCode, 403);
  assert.equal((await send('POST', '/auth/login', { Origin: origin }, { ...input, password: 'wrong' })).statusCode, 401);
  const first = await send('POST', '/auth/login', { Origin: origin }, input);
  assert.equal(first.statusCode, 200);
  const rawCookie = first.headers['Set-Cookie'];
  assert.match(rawCookie, /Path=\/api\/v1; Max-Age=28800; HttpOnly; Secure; SameSite=Strict/);
  const cookie = rawCookie.split(';')[0];
  const token = cookie.split('=')[1];
  const body = JSON.parse(first.body);
  assert.equal(Date.parse(body.expiresAt) - now, 28_800_000);
  assert.ok(!first.body.includes(token));
  assert.ok(!JSON.stringify([...sessions.values()]).includes(token));
  assert.ok(sessions.has(sessionKey(token).PK));
  assert.equal((await send('GET', '/auth/session', { Cookie: cookie })).statusCode, 200);
  assert.equal((await send('GET', '/classrooms', { Cookie: cookie })).statusCode, 200);
  assert.equal((await send('POST', '/auth/logout', {
    Cookie: cookie, Origin: 'https://untrusted.example', 'X-CSRF-Token': body.csrfToken,
  })).statusCode, 403);
  assert.equal((await send('POST', '/auth/logout', {
    Cookie: cookie, Origin: origin, 'X-CSRF-Token': 'wrong',
  })).statusCode, 403);
  const rotated = await send('POST', '/auth/login', { Origin: origin, Cookie: cookie }, input);
  assert.equal(rotated.statusCode, 200);
  const rotatedCookie = rotated.headers['Set-Cookie'].split(';')[0];
  assert.notEqual(rotatedCookie, cookie);
  assert.equal((await send('GET', '/auth/session', { Cookie: cookie })).statusCode, 401);
  const logout = await send('POST', '/auth/logout', {
    Cookie: rotatedCookie, Origin: origin, 'X-CSRF-Token': JSON.parse(rotated.body).csrfToken,
  });
  assert.equal(logout.statusCode, 204);
  assert.match(logout.headers['Set-Cookie'], /Max-Age=0/);
  assert.equal((await send('GET', '/auth/session', { Cookie: rotatedCookie })).statusCode, 401);
  const expiring = await send('POST', '/auth/login', { Origin: origin }, input);
  assert.equal(expiring.statusCode, 200);
  now += 28_800_000;
  assert.equal((await send('GET', '/auth/session', {
    Cookie: expiring.headers['Set-Cookie'].split(';')[0],
  })).statusCode, 401);
});
