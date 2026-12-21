import { Worker } from 'node:worker_threads';

export async function makePreview(buffer) {
  const { default: sharp } = await import('sharp');
  return sharp(buffer, { limitInputPixels: 60000000 }).rotate()
    .resize({ width: 900, height: 650, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' }).jpeg({ quality: 75 }).toBuffer();
}

export async function readQr(buffer, engine, timeout = 80000) {
  if (!['zxing', 'jsqr'].includes(engine)) throw new Error('Unknown QR reader');
  const worker = new Worker(new URL('./worker.mjs', import.meta.url), { workerData: { engine } });
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { reject(new Error(`${engine} reader timed out`)); void worker.terminate(); }, timeout);
      const finish = callback => value => { clearTimeout(timer); callback(value); };
      worker.once('error', finish(reject));
      worker.once('exit', finish(code => reject(new Error(`${engine} reader exited (${code})`))));
      worker.on('message', message => {
        if (message.ready) {
          const bytes = Uint8Array.from(buffer);
          worker.postMessage(bytes, [bytes.buffer]);
        } else if (message.error) finish(reject)(new Error(`${engine} reader failed`));
        else finish(resolve)(message);
      });
    });
  } finally { await worker.terminate(); }
}
