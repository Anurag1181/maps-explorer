import { parentPort, workerData } from 'node:worker_threads';
try {
  const { scanPhoto } = await import(workerData.engine === 'zxing' ? './zxing.mjs' : './jsqr.mjs');
  parentPort.on('message', async bytes => {
    const start = Date.now();
    try {
      const result = await scanPhoto(Buffer.from(bytes), { thorough: true, strategy: 'adaptive' });
      parentPort.postMessage({ ids: [...new Set(result.matches.flatMap(match => match.upiIds))], decodedSymbols: result.decodedSymbols,
        durationMs: Date.now() - start, width: result.width, height: result.height });
    } catch { parentPort.postMessage({ error: true }); }
  });
  parentPort.postMessage({ ready: true });
} catch { parentPort.postMessage({ error: true }); }
