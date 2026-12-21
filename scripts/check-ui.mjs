// Production-build test with synthetic API responses only. Never uses the real key.
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import QRCode from 'qrcode';
import { chromium } from 'playwright';

const root = await mkdtemp(join(tmpdir(), 'maps-explorer-ui-'));
const port = 3101, base = `http://127.0.0.1:${port}`;
let server, browser;
let serverLogs = '';
try {
  const qr = await QRCode.toBuffer('upi://pay?pa=offlinefixture@bank&pn=Fixture', { width: 320 });
  await writeFile(join(root, 'fixture.png'), qr);
  const starterCsv = 'shop_name,shop_outlet_section,google_maps_link\nOffline Fixture Shop,Kirana store,https://www.google.com/maps/place/Fixture/data=!19sChIJOfflineFixture\n';
  await writeFile(join(root, 'starter.csv'), starterCsv);
  const preload = join(root, 'mock.mjs');
  await writeFile(preload, `
    import {readFile,appendFile} from 'node:fs/promises';
    import {Worker} from 'node:worker_threads';
    const original=globalThis.fetch;
    const root=${JSON.stringify(root)};
    const id='ChIJOfflineFixture';
    const json=value=>new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}});
    const originalEmit=Worker.prototype.emit;
    Worker.prototype.emit=function(event,message,...rest){
      if(event==='message' && Array.isArray(message?.ids)){setTimeout(()=>originalEmit.call(this,event,message,...rest),20000);return true;}
      return originalEmit.call(this,event,message,...rest);
    };
    globalThis.fetch=async(input,options={})=>{
      const url=new URL(typeof input==='string'?input:input.url||String(input));
      if(['127.0.0.1','localhost','[::1]'].includes(url.hostname))return original(input,options);
      await appendFile(root+'/outgoing.log',url.hostname+url.pathname+'\\n');
      if(url.hostname==='places.googleapis.com'){
        if(url.pathname.endsWith('places:searchText'))return json({places:[{id,displayName:{text:'Offline Fixture Shop'},primaryTypeDisplayName:{text:'Kirana store'},googleMapsUri:'https://www.google.com/maps/search/?api=1&query=Fixture&query_place_id='+id,formattedAddress:'HSR Layout Bengaluru 560102',addressComponents:[{types:['postal_code'],longText:'560102'}]}]});
        if(url.pathname.includes('/media'))return json({photoUri:'https://lh3.googleusercontent.com/p/'+'offline'+'=s4800'});
        const placeId=url.pathname.split('/').at(-1);
        return json({id:placeId,displayName:{text:placeId===id?'Offline Fixture Shop':'Imported Fixture Shop'},googleMapsUri:'https://www.google.com/maps/search/?query_place_id='+placeId,photos:[{name:'places/'+placeId+'/photos/fixture',authorAttributions:[{displayName:'Offline Photographer',uri:'https://www.google.com/maps/contrib/fixture'}]}]});
      }
      if(url.hostname==='lh3.googleusercontent.com')return new Response(await readFile(root+'/fixture.png'),{headers:{'Content-Type':'image/png'}});
      throw new Error('Offline check blocked an unexpected external request');
    };
  `);
  server = spawn(process.execPath, ['--import', pathToFileURL(preload).href, 'node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
    cwd: process.cwd(), env: { ...process.env, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1', VERCEL: '', GOOGLE_MAPS_API_KEY: 'offline-only',
      DATABASE_URL: '', APP_PASSWORD: 'offline-fixture-password', UPSTASH_REDIS_REST_URL: '', UPSTASH_REDIS_REST_TOKEN: '',
      EXPLORER_DATA_DIR: join(root, 'data'), EXPLORER_NAMESPACE: 'offline-only', WORKFLOW_TARGET_WORLD: 'local',
      EXPLORER_STARTER_PATH: join(root, 'starter.csv'),
      WORKFLOW_LOCAL_DATA_DIR: join(root, 'workflow'), WORKFLOW_LOCAL_BASE_URL: base, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', value => { serverLogs += value; });
  server.stderr.on('data', value => { serverLogs += value; });
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(base, { signal: AbortSignal.timeout(1000) })).ok) break; } catch {}
    if (server.exitCode !== null) throw new Error('Preview server exited');
    await wait(500);
  }
  const loginCheck = await fetch(base + '/api/session', { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'offline-fixture-password' }) });
  assert.equal(loginCheck.status, 200, `Fixture login failed: ${await loginCheck.text()}`);
  const stateCheck = await fetch(base + '/api/state', { headers: { Cookie: loginCheck.headers.get('set-cookie').split(';')[0] } });
  assert.equal(stateCheck.status, 200, `Fixture state failed: ${await stateCheck.text()}`);
  console.log('Offline preview authentication and state are ready.');
  browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_PATH || '/usr/bin/google-chrome' });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1080 } });
  let page = await context.newPage();
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(base);
  await page.getByLabel('Workspace password').fill('offline-fixture-password');
  await page.getByRole('button', { name: 'Unlock workspace' }).click();
  try { await page.locator('.tag').first().waitFor(); }
  catch (error) { console.error('Fixture page:', await page.locator('body').innerText()); throw error; }
  assert.equal(await page.locator('.tag').count(), 50);
  assert.equal(await page.getByRole('checkbox').count(), 0, 'single-reader mode has no reader selector');
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await page.locator('.tag').first().click();
  await page.getByLabel('New shops per run').fill('1');
  await page.getByLabel('API request limit').fill('20');
  await page.getByRole('button', { name: 'Start API scan' }).click();
  const cookie = (await context.cookies()).map(value => `${value.name}=${value.value}`).join('; ');
  await page.locator('.photo-preview img').waitFor({ timeout: 60000 });
  assert(await page.locator('.photo-preview img').evaluate(image => image.complete && image.naturalWidth > 0));
  assert(await page.getByText('Offline Photographer').isVisible());
  const during = await (await context.request.get(base + '/api/state')).json();
  const previewId = during.job.current.preview.id;
  const beforePreview = await readFile(join(root, 'outgoing.log'), 'utf8');
  const previewResponse = await context.request.get(base + '/api/preview?id=' + previewId);
  assert.equal(previewResponse.status(), 200);
  assert.match(previewResponse.headers()['cache-control'], /no-store/);
  assert.equal(await readFile(join(root, 'outgoing.log'), 'utf8'), beforePreview, 'viewing a preview does not call Google again');
  assert.equal((await fetch(base + '/api/preview?id=' + previewId)).status, 401);
  await mkdir('test-results', { recursive: true });
  await page.screenshot({ path: 'test-results/current-photo.png', fullPage: true });
  await page.close(); // Verify execution does not depend on a connected browser tab.
  let state;
  for (let i = 0; i < 150; i++) {
    const response = await fetch(base + '/api/state', { headers: { Cookie: cookie }, signal: AbortSignal.timeout(10000) });
    state = await response.json();
    if (state.positives?.length && !['running', 'starting', 'pausing'].includes(state.job?.status)) break;
    if (state.job?.status === 'error') throw new Error('Fixture workflow failed: ' + state.job.error);
    await wait(1000);
  }
  assert.equal(state.positives?.[0]?.upi_ids[0], 'offlinefixture@bank');
  assert.equal(state.job.status, 'shop_limit_reached');
  assert(state.logs.some(entry => entry.event === 'READER_RESULT'));
  assert(state.logs.filter(entry => entry.event === 'READER_START').every(entry => entry.engine === 'jsqr'), 'production workflow uses jsQR only');
  assert(state.logs.filter(entry => entry.event === 'READER_RESULT').every(entry => entry.scan?.complete && entry.scan.tilesScanned === 9 && entry.scan.tilesPlanned === 9), 'every completed photo checks all overlapping sections');
  assert.equal(state.starter.completed, 1);
  assert.equal(state.starter.queued, 0);
  assert.equal(await readFile(join(root, 'starter.csv'), 'utf8'), starterCsv, 'starter CSV remains unchanged');
  assert(!(await readFile(join(root, 'outgoing.log'), 'utf8')).includes('searchText'), 'starter list needs no paid search requests');
  assert.equal((await context.request.get(base + '/api/preview?id=' + previewId)).status(), 404, 'finished image is no longer served');
  page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(base);
  await page.getByRole('cell', { name: 'Offline Fixture Shop' }).waitFor();
  assert.equal(await page.locator('.photo-preview').count(), 0, 'finished photo is removed from Live Activity');
  assert(await page.getByRole('button', { name: /offlinefixture@bank/ }).isVisible());
  const response = await context.request.get(base + '/api/download');
  const csv = await response.text();
  assert(csv.includes('Offline Fixture Shop'));
  assert(csv.includes('offlinefixture@bank'));
  assert.equal(csv.trim().split('\n').length, 2);
  await page.getByLabel('Google Maps link', { exact: true }).fill('https://www.google.com/maps/search/?query_place_id=ChIJImportedFixture');
  await page.getByRole('button', { name: 'Find QR & add shop' }).click();
  await page.getByRole('status').filter({ hasText: 'Imported Fixture Shop queued' }).waitFor();
  await page.getByRole('cell', { name: 'Imported Fixture Shop' }).waitFor({ timeout: 60000 });
  for (let i = 0; i < 60; i++) {
    const imported = await (await context.request.get(base + '/api/state')).json();
    if (imported.job.status === 'completed') break;
    if (imported.job.status === 'error') throw new Error(imported.job.error);
    await wait(500);
  }
  const imported = await (await context.request.get(base + '/api/state')).json();
  assert.equal(imported.positives.length, 2);
  assert.equal(imported.job.manualOnly, true);
  assert.equal(imported.job.status, 'completed');
  await page.getByLabel('Google Maps link', { exact: true }).fill('https://www.google.com/maps/search/?query_place_id=ChIJImportedFixture');
  await page.getByRole('button', { name: 'Find QR & add shop' }).click();
  await page.getByRole('status').filter({ hasText: 'already has UPI results' }).waitFor();
  await mkdir('test-results', { recursive: true });
  await page.getByRole('button', { name: 'Photo details', exact: true }).first().click();
  await page.locator('.photo-record').first().waitFor();
  const imageLink = page.getByRole('link', { name: 'Open full API image' }).first();
  const fullPhoto = await context.request.get(base + await imageLink.getAttribute('href'), { maxRedirects: 0 });
  assert.equal(fullPhoto.status(), 302);
  assert.match(fullPhoto.headers().location, /^https:\/\/lh3\.googleusercontent\.com\//);
  assert(!fullPhoto.headers().location.includes('offline-only'));
  await page.getByRole('button', { name: 'Hide photos', exact: true }).first().click();
  await page.screenshot({ path: 'test-results/desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: 'test-results/mobile.png', fullPage: true });
  const overflow = await page.evaluate(() => ({ overflow: document.documentElement.scrollWidth > innerWidth, elements: [...document.querySelectorAll('body *')].filter(node => node.getBoundingClientRect().right > innerWidth + 1).slice(0, 12).map(node => ({ tag: node.tagName, class: node.className })) }));
  assert.equal(overflow.overflow, false, `mobile layout must not overflow: ${JSON.stringify(overflow.elements)}`);
  assert.deepEqual(errors, []);
  assert(!(await readFile(join(root, 'data/state.json'), 'utf8')).includes('offline-only'));
  console.log('Production UI/workflow check passed: private login, current-photo preview with attribution, no extra Google requests, deletion after decoding, background run after tab close, results/logs, CSV download, Maps link import and duplicate detection. No real API calls.');
} catch (error) {
  // Synthetic fixture logs contain no real keys or production data.
  console.error(serverLogs.slice(-9000));
  throw error;
} finally {
  await browser?.close();
  if (server && server.exitCode === null) {
    server.kill('SIGTERM');
    await Promise.race([new Promise(resolve => server.once('exit', resolve)), wait(5000)]);
    if (server.exitCode === null) server.kill('SIGKILL');
  }
  await rm(root, { recursive: true, force: true });
}
