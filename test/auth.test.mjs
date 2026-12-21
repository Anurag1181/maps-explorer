import test from 'node:test';
import assert from 'node:assert/strict';
import { authorized, sameOrigin, passwordMatches, sessionCookie } from '../lib/auth.mjs';

test('cloud requests require owner login and a valid same-origin session', () => {
  const old = { password: process.env.APP_PASSWORD, vercel: process.env.VERCEL };
  try {
    process.env.VERCEL = '1'; delete process.env.APP_PASSWORD;
    const request = cookie => new Request('https://fixture.example/api/control', { headers: { ...(cookie ? { Cookie: cookie } : {}), Origin: 'https://fixture.example' } });
    assert.equal(authorized(request()), false, 'cloud deployment fails closed without a password');
    delete process.env.VERCEL;
    assert.equal(authorized(request()), false, 'a public host requires a password even if system variables are missing');
    assert.equal(authorized(new Request('http://127.0.0.1:3100/api/state')), true);
    assert.equal(authorized(new Request('http://localhost:3100/api/state', { headers: { Host: 'public.example' } })), false);
    assert.equal(sameOrigin(new Request('http://localhost:3100/api/control', { headers: { Host: '127.0.0.1:3100', Origin: 'http://127.0.0.1:3100' } })), true);
    assert.equal(sameOrigin(new Request('http://localhost:3100/api/control', { headers: { Host: 'public.example', Origin: 'https://elsewhere.example' } })), false);
    process.env.VERCEL = '1';
    process.env.APP_PASSWORD = 'offline-password';
    assert.equal(passwordMatches('wrong'), false);
    assert.equal(passwordMatches('offline-password'), true);
    const cookie = sessionCookie();
    assert(cookie.includes('HttpOnly'));
    assert(cookie.includes('Secure'));
    assert.equal(authorized(request(cookie)), true);
    assert.equal(authorized(request(cookie.replace(/\.[a-f0-9]+;/u, '.invalid;'))), false);
    assert.equal(sameOrigin(request()), true);
    assert.equal(sameOrigin(new Request('https://fixture.example/api/control', { headers: { Origin: 'https://elsewhere.example' } })), false);
  } finally {
    for (const [key, value] of [['APP_PASSWORD', old.password], ['VERCEL', old.vercel]]) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }
});
