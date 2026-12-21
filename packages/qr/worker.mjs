import { parentPort } from 'node:worker_threads';
try {
  const { scanPhoto } = await import('./jsqr.mjs');
  parentPort.on('message', async bytes => {
    const start = Date.now();
    try {
      const result = await scanPhoto(Buffer.from(bytes), { thorough: true });
      parentPort.postMessage({ ids: [...new Set(result.matches.flatMap(match => match.upiIds))], decodedSymbols: result.decodedSymbols,
        scan: result.scan, qrStatus: result.qrStatus, candidates: result.candidates, durationMs: Date.now() - start, width: result.width, height: result.height });
    } catch { parentPort.postMessage({ error: true }); }
  });
  parentPort.postMessage({ ready: true });
} catch { parentPort.postMessage({ error: true }); }
