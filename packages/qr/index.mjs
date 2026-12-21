import { Worker } from 'node:worker_threads';

export async function makePreview(buffer) {
  const { default: sharp } = await import('sharp');
  return sharp(buffer, { limitInputPixels: 60000000 }).rotate()
    .resize({ width: 900, height: 650, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' }).jpeg({ quality: 75 }).toBuffer();
}
export async function readQr(buffer, timeout = 80000, { signal } = {}) {
  if (signal?.aborted) throw new Error('jsQR reader interrupted');
  const worker = new Worker(new URL('./worker.mjs', import.meta.url));
  try {
    return await new Promise((resolve, reject) => {
      let settled = false;
      const finish = callback => value => {
        if (settled) return;
        settled = true; clearTimeout(timer); signal?.removeEventListener('abort', abort); callback(value);
      };
      const abort = () => finish(reject)(new Error('jsQR reader interrupted'));
      const timer = setTimeout(() => finish(reject)(new Error('jsQR reader timed out')), timeout);
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) { abort(); return; }
      worker.once('error', finish(reject));
      worker.once('exit', finish(code => reject(new Error(`jsQR reader exited (${code})`))));
      worker.on('message', message => {
        if (settled) return;
        if (message.ready) {
          const bytes = Uint8Array.from(buffer); worker.postMessage(bytes, [bytes.buffer]);
        } else if (message.error) finish(reject)(new Error('jsQR reader failed'));
        else finish(resolve)(message);
      });
    });
  } finally { await worker.terminate(); }
}
