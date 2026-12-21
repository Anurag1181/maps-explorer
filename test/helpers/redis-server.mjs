import { spawn } from 'node:child_process';
import { createConnection } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

// Minimal RESP transport for isolated integration tests; no production dependency.
function parse(buffer, offset = 0) {
  const end = buffer.indexOf('\r\n', offset);
  if (end < 0) return null;
  const type = String.fromCharCode(buffer[offset]), text = buffer.toString('utf8', offset + 1, end);
  let next = end + 2;
  if (type === '+' || type === '-') return { value: type === '-' ? new Error(text) : text, next };
  if (type === ':') return { value: Number(text), next };
  if (type === '$') {
    const length = Number(text);
    if (length === -1) return { value: null, next };
    if (buffer.length < next + length + 2) return null;
    return { value: buffer.toString('utf8', next, next + length), next: next + length + 2 };
  }
  if (type === '*') {
    const length = Number(text), values = [];
    if (length === -1) return { value: null, next };
    for (let i = 0; i < length; i++) {
      const child = parse(buffer, next); if (!child) return null;
      values.push(child.value); next = child.next;
    }
    return { value: values, next };
  }
  throw new Error('Unsupported Redis test response');
}
export async function startRedis(binary) {
  const dir = await mkdtemp(join(tmpdir(), 'explorer-redis-'));
  const path = join(dir, 'redis.sock');
  const server = spawn(binary, ['--port', '0', '--unixsocket', path, '--save', '', '--appendonly', 'no', '--dir', dir], { stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  server.stdout.on('data', value => { logs += value; }); server.stderr.on('data', value => { logs += value; });
  const command = (...parts) => new Promise((resolve, reject) => {
    const socket = createConnection(path); let buffer = Buffer.alloc(0);
    socket.setTimeout(10000, () => socket.destroy(new Error('Redis test request timed out')));
    socket.on('error', reject);
    socket.on('connect', () => {
      const chunks = [Buffer.from(`*${parts.length}\r\n`)];
      for (const part of parts) { const bytes = Buffer.from(String(part)); chunks.push(Buffer.from(`$${bytes.length}\r\n`), bytes, Buffer.from('\r\n')); }
      socket.write(Buffer.concat(chunks));
    });
    socket.on('data', chunk => {
      buffer = Buffer.concat([buffer, chunk]); const result = parse(buffer);
      if (result) { socket.end(); if (result.value instanceof Error) reject(result.value); else resolve(result.value); }
    });
  });
  async function close() {
    if (server.exitCode === null) { const exited = new Promise(resolve => server.once('exit', resolve)); server.kill('SIGTERM'); await exited; }
    await rm(dir, { recursive: true, force: true });
  }
  try {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (server.exitCode !== null) throw new Error(logs || 'Redis test server exited');
      try { if (await command('PING') === 'PONG') return { command, close }; } catch {}
      await wait(20);
    }
    throw new Error('Redis test server did not start');
  } catch (error) { await close(); throw error; }
}
