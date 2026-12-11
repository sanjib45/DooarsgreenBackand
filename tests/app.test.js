const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

// Set deterministic test env before requiring app.js (dotenv does not overwrite existing vars)
process.env.NODE_ENV = 'test';
process.env.ALLOWED_ORIGINS = 'https://app.example.com';

const app = require('../app');
const { buildDayRangeFilter, startOfDayIST, endOfDayIST } = require('../utils/dateRange');
const { getRefreshCookieOptions, getClearRefreshCookieOptions } = require('../utils/cookieOptions');

let server;
let baseUrl;

test.before(async () => {
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
});

test.after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('GET / returns running health payload', async () => {
  const res = await fetch(`${baseUrl}/`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.success, true);
  assert.equal(body.status, 'running');
});

test('GET /api/auth/config returns auth policy and cookie flags', async () => {
  const res = await fetch(`${baseUrl}/api/auth/config`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.success, true);
  assert.ok(['public', 'invite', 'disabled'].includes(body.data.registerMode));
  assert.equal(typeof body.data.cookieSecure, 'boolean');
  assert.ok(['lax', 'none'].includes(body.data.cookieSameSite));
});

test('Protected routes reject requests without Bearer token', async () => {
  const endpoints = ['/api/dashboard', '/api/merchants', '/api/factory', '/api/labor'];
  for (const endpoint of endpoints) {
    const res = await fetch(`${baseUrl}${endpoint}`);
    assert.equal(res.status, 401, `${endpoint} should return 401`);
    const body = await res.json();
    assert.equal(body.success, false);
    assert.equal(body.code, 'NO_TOKEN');
  }
});

test('Unknown route returns 404 JSON', async () => {
  const res = await fetch(`${baseUrl}/api/does-not-exist`);
  assert.equal(res.status, 404);
  const body = await res.json();
  assert.equal(body.success, false);
  assert.equal(body.message, 'Route not found');
});

test('CORS allows configured origin and blocks disallowed origin', async () => {
  const allowed = await fetch(`${baseUrl}/`, {
    headers: { Origin: 'https://app.example.com' },
  });
  assert.equal(allowed.status, 200);
  assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://app.example.com');
  assert.equal(allowed.headers.get('access-control-allow-credentials'), 'true');

  const blocked = await fetch(`${baseUrl}/`, {
    headers: { Origin: 'https://evil.example.com' },
  });
  assert.equal(blocked.status, 500);
});

test('IST dateRange helpers build +05:30 day boundaries', () => {
  const start = startOfDayIST('2026-07-16');
  const end = endOfDayIST('2026-07-16');
  assert.equal(start.toISOString(), '2026-07-15T18:30:00.000Z');
  assert.equal(end.toISOString(), '2026-07-16T18:29:59.999Z');

  const filter = buildDayRangeFilter('2026-07-16', '2026-07-16');
  assert.equal(filter.$gte.toISOString(), start.toISOString());
  assert.equal(filter.$lte.toISOString(), end.toISOString());
  assert.equal(buildDayRangeFilter(undefined, undefined), null);
});

test('cookieOptions enforces SameSite=None and Secure in production', () => {
  const prev = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    const prodOpts = getRefreshCookieOptions();
    assert.equal(prodOpts.sameSite, 'none');
    assert.equal(prodOpts.secure, true);
    assert.equal(prodOpts.httpOnly, true);

    const clearOpts = getClearRefreshCookieOptions();
    assert.equal(clearOpts.sameSite, 'none');
    assert.equal(clearOpts.secure, true);
    assert.equal('maxAge' in clearOpts, false);

    process.env.NODE_ENV = 'development';
    const devOpts = getRefreshCookieOptions();
    assert.equal(devOpts.sameSite, 'lax');
    assert.equal(devOpts.secure, false);
  } finally {
    process.env.NODE_ENV = prev;
  }
});
