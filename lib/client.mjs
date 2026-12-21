import { PlacesClient } from './places-base.mjs';
import { apiKey } from './config.mjs';
import { readState, updateState, log } from './store.mjs';

export class StopRequest extends Error { constructor(code) { super(code === 'BUDGET' ? 'API request limit reached' : 'Scan paused'); this.code = code; } }
export async function clientFor(jobId) {
  return new PlacesClient(await apiKey(), { onRequest: async kind => {
    if (kind === 'photo_download') {
      const { job } = await readState();
      if (!job || job.id !== jobId || !['running', 'starting'].includes(job.status)) throw new StopRequest('PAUSED');
      return;
    }
    const status = await updateState(state => {
      const job = state.job;
      if (!job || job.id !== jobId || !['running', 'starting'].includes(job.status)) return 'PAUSED';
      if (job.requests >= job.options.requestBudget) {
        job.status = 'budget_reached'; log(state, 'BUDGET', 'API request limit reached. Start a new run to continue saved progress.'); return 'BUDGET';
      }
      job.requests++; state.stats.requests++; return 'ok';
    });
    if (status !== 'ok') throw new StopRequest(status);
  } });
}
export async function searchPage(client, query, token) {
  return client.request('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST', fields: 'nextPageToken,places.id,places.displayName,places.primaryTypeDisplayName,places.googleMapsUri,places.formattedAddress,places.addressComponents',
    body: { textQuery: query.text, pageSize: 20, languageCode: 'en', regionCode: 'IN', ...(token ? { pageToken: token } : {}) },
  });
}
