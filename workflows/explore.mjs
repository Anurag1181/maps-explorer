import { nextTask, discoverTask, shopTask, photoTask, finishTask, stopTask } from './steps.mjs';

export async function explore(jobId) {
  'use workflow';
  for (;;) {
    const task = await nextTask(jobId);
    if (task.halt || task.value.kind === 'done') { await stopTask(jobId); return; }
    if (task.value.kind === 'search') {
      if ((await discoverTask(jobId, task.value.query)).halt) { await stopTask(jobId); return; }
    } else {
      const placeId = task.value.id;
      const photos = await shopTask(jobId, placeId);
      if (photos.halt || photos.value === null) { await stopTask(jobId); return; }
      for (let index = 0; index < photos.value; index++) {
        const result = await photoTask(jobId, placeId, index);
        if (result.halt || result.value === false) { await stopTask(jobId); return; }
      }
      if ((await finishTask(jobId, placeId)).halt) return;
    }
  }
}
