import { start } from 'workflow/api';
import { explore } from '../../../workflows/explore.mjs';
import { authorized, sameOrigin } from '../../../lib/auth.mjs';
import { apiKey, storageConfigured } from '../../../lib/config.mjs';
import { updateState } from '../../../lib/store.mjs';
import { newJob, pauseJob, markFailed } from '../../../lib/engine.mjs';
export const runtime = 'nodejs';
export const maxDuration = 300;
export async function POST(request) {
  if (!authorized(request)) return Response.json({ error: 'Sign in first' }, { status: 401 });
  if (!sameOrigin(request)) return Response.json({ error: 'Invalid request origin' }, { status: 403 });
  let job;
  try {
    const body = await request.json();
    if (body.action === 'pause') { await pauseJob(); return Response.json({ ok: true }); }
    if (!storageConfigured()) throw new Error('Configure Supabase DATABASE_URL in Vercel environment variables first');
    await apiKey();
    if (body.action === 'start') job = await newJob(body.options || {});
    else if (body.action === 'resume') {
      job = await updateState(state => {
        if (!state.job || !['paused', 'error'].includes(state.job.status)) throw new Error('This scan cannot be resumed; start a new run to continue saved progress');
        state.job.status = 'starting'; state.job.attempted = {}; delete state.job.error;
        return state.job;
      });
    } else throw new Error('Unknown action');
    const run = await start(explore, [job.id]);
    await updateState(state => { if (state.job?.id === job.id) state.job.runId = run.runId; });
    return Response.json({ ok: true, jobId: job.id });
  } catch (error) {
    if (job) await markFailed(job.id, 'Unable to start background workflow. Check the server logs and deployment configuration.');
    return Response.json({ error: job ? 'Unable to start background workflow; see server logs.' : error.message }, { status: 400 });
  }
}
