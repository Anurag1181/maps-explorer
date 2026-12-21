import test from 'node:test';
import assert from 'node:assert/strict';
import { readState, updateState } from '../lib/store.mjs';
import { publishPreview, deletePreview, PREVIEW_SECONDS } from '../lib/preview.mjs';
import QRCode from 'qrcode';

test('durable storage uses remote state and serializes concurrent updates without local files', async () => {
  const original = { fetch: globalThis.fetch, vercel: process.env.VERCEL, url: process.env.UPSTASH_REDIS_REST_URL, token: process.env.UPSTASH_REDIS_REST_TOKEN };
  const values = new Map();
  const commands = [];
  process.env.VERCEL = '1'; process.env.UPSTASH_REDIS_REST_URL = 'https://redis.fixture'; process.env.UPSTASH_REDIS_REST_TOKEN = 'offline-token';
  globalThis.fetch = async (url, options) => {
    assert.equal(url, 'https://redis.fixture');
    assert.equal(options.headers.Authorization, 'Bearer offline-token');
    const [command, ...args] = JSON.parse(options.body);
    commands.push([command, ...args]);
    let result;
    if (command === 'GET') result = values.get(args[0]) || null;
    else if (command === 'SET') {
      if (args.includes('NX') && values.has(args[0])) result = null;
      else { values.set(args[0], args[1]); result = 'OK'; }
    } else if (command === 'EVAL') {
      const [, keys, lock, ...rest] = args;
      if (keys === '2') {
        const [stateKey, token, state] = rest;
        result = values.get(lock) === token ? (values.set(stateKey, state), 1) : 0;
      } else result = values.get(lock) === rest[0] ? (values.delete(lock), 1) : 0;
    } else if (command === 'DEL') result = values.delete(args[0]) ? 1 : 0;
    else throw new Error('Unexpected Redis operation');
    return new Response(JSON.stringify({ result }), { headers: { 'Content-Type': 'application/json' } });
  };
  try {
    await Promise.all(Array.from({ length: 5 }, () => updateState(state => state.stats.photos++)));
    assert.equal((await readState()).stats.photos, 5);
    assert.equal([...values.keys()].filter(key => key.endsWith(':lock')).length, 0);
    const image = await QRCode.toBuffer('upi://pay?pa=fixture@bank', { width: 250 });
    const preview = await publishPreview(image);
    const key = [...values.keys()].find(key => key.includes(':preview:'));
    assert(key);
    const set = commands.find(command => command[0] === 'SET' && command[1] === key);
    assert.deepEqual(set.slice(-2), ['EX', String(PREVIEW_SECONDS)]);
    assert.equal(PREVIEW_SECONDS, 300, 'a crashed worker leaves a preview for at most five minutes');
    assert(!(await readState()).job, 'image bytes do not enter durable workspace state');
    await deletePreview(preview.id);
    assert(!values.has(key), 'normal cleanup issues DEL immediately');
  } finally {
    globalThis.fetch = original.fetch;
    for (const [key, value] of [['VERCEL', original.vercel], ['UPSTASH_REDIS_REST_URL', original.url], ['UPSTASH_REDIS_REST_TOKEN', original.token]]) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }
});
