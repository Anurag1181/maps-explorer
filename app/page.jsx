'use client';
import { useEffect, useRef, useState } from 'react';
import { taskView } from '../lib/live-task.mjs';

const pretty = value => String(value || '').replaceAll('_', ' ');
const number = value => new Intl.NumberFormat('en-IN').format(value || 0);
const liveStatuses = ['running', 'starting', 'pausing'];
const mapUrl = value => { try { const url = new URL(value); return url.protocol === 'https:' ? url.href : '#'; } catch { return '#'; } };

function CurrentPhoto({ preview, shop, photo, total }) {
  const [image, setImage] = useState(null), [gone, setGone] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl, disposed = false;
    const release = () => { if (objectUrl) URL.revokeObjectURL(objectUrl); objectUrl = undefined; };
    const expiry = setTimeout(() => { disposed = true; controller.abort(); release(); setImage(null); setGone(true); }, Math.max(0, preview.expiresAt - Date.now()));
    async function load() {
      try {
        const response = await fetch(`/api/preview?id=${encodeURIComponent(preview.id)}`, { cache: 'no-store', credentials: 'same-origin', signal: controller.signal });
        if (!response.ok) { if (!disposed) setGone(true); return; }
        const blob = await response.blob();
        if (disposed) return;
        objectUrl = URL.createObjectURL(blob); setImage(objectUrl);
      } catch { if (!disposed) setGone(true); }
    }
    load();
    return () => { disposed = true; controller.abort(); clearTimeout(expiry); release(); };
  }, [preview.id, preview.expiresAt]);
  if (gone) return <div className="photo-loading">This temporary photo is no longer available. Waiting for the next photo…</div>;
  return <figure className="photo-preview" aria-label="Current photo preview">
    {image ? <img src={image} alt={`Photo ${photo} of ${total} being analysed for ${shop}`} /> : <div className="photo-loading">Loading current photo…</div>}
    <figcaption><span>Photo {photo}/{total} · Live preview</span><a href={mapUrl(preview.mapsUrl || 'https://maps.google.com/')} target="_blank" rel="noreferrer">Google Maps ↗</a></figcaption>
    {preview.authors?.length > 0 && <div className="photo-authors">Photo: {preview.authors.map((author, index) => <span key={`${author.name}-${index}`}>{index > 0 ? ', ' : ''}{author.url ? <a href={mapUrl(author.url)} target="_blank" rel="noreferrer">{author.name}</a> : author.name}</span>)}</div>}
  </figure>;
}

function PhotoDetails({ placeId }) {
  const [open, setOpen] = useState(false), [photos, setPhotos] = useState(null), [error, setError] = useState('');
  async function load() {
    setError('');
    try {
      const response = await fetch(`/api/photos?placeId=${encodeURIComponent(placeId)}`, { cache: 'no-store' });
      const value = await response.json(); if (!response.ok) throw new Error(value.error);
      setPhotos(value.photos || []);
    } catch (error) { setError(error.message); }
  }
  return <div className="photo-details"><button onClick={() => { if (!open && !photos) load(); setOpen(!open); }}>{open ? 'Hide photos' : 'Photo details'}</button>{open && <div>
    <p>API download dimensions and scan results. Full-image links use Google's current photo selection, which may have changed since the scan. Opening a photo makes fresh Google API requests.</p>
    <button onClick={load}>Refresh photo records</button>
    {error && <p role="alert">{error}</p>}
    {photos ? photos.length ? photos.map((photo, index) => <div className="photo-record" key={photo.digest || `${photo.index}-${index}`}><strong>Photo {photo.index} · {pretty(photo.status)}</strong><small>{photo.width || '?'} × {photo.height || '?'} · {photo.format || 'format unavailable'}</small>{photo.candidateCount > 0 && <small>{photo.candidateCount} possible QR regions</small>}{photo.index >= 1 && photo.index <= 10 && <a href={`/api/photo?placeId=${encodeURIComponent(placeId)}&photo=${photo.index}`} target="_blank" rel="noreferrer">Open full API image ↗</a>}{photo.ids?.length > 0 && <code>{photo.ids.join(', ')}</code>}</div>) : <p>No photo records yet. <a href={`/api/photo?placeId=${encodeURIComponent(placeId)}&photo=1`} target="_blank" rel="noreferrer">Open current API photo 1 ↗</a></p> : <p>Loading photo records…</p>}
  </div>}</div>;
}

export default function Dashboard() {
  const [data, setData] = useState(null), [error, setError] = useState(''), [locked, setLocked] = useState(false);
  const [password, setPassword] = useState(''), [busy, setBusy] = useState(false), [selected, setSelected] = useState(null);
  const [tagSearch, setTagSearch] = useState(''), [shopSearch, setShopSearch] = useState('');
  const [maxShops, setMaxShops] = useState(500), [requestBudget, setRequestBudget] = useState(12000);
  const [copied, setCopied] = useState(''), [connection, setConnection] = useState('Connecting');
  const [mapsLink, setMapsLink] = useState(''), [importing, setImporting] = useState(false), [importMessage, setImportMessage] = useState('');
  const initialized = useRef(false);
  const polling = useRef({ version: '', failures: 0, pending: null });
  async function refresh() {
    if (polling.current.pending) return polling.current.pending;
    const task = (async () => {
      try {
        const since = polling.current.version;
        const response = await fetch(`/api/state${since ? `?since=${encodeURIComponent(since)}` : ''}`, { cache: 'no-store', signal: AbortSignal.timeout(20000) });
        if (response.status === 204) { polling.current.failures = 0; setLocked(false); setConnection('Live updates'); return; }
        const value = await response.json();
        if (response.status === 401) { setLocked(true); setConnection('Private workspace'); return; }
        if (!response.ok) throw new Error(value.error);
        polling.current.version = response.headers.get('X-Explorer-Version') || '';
        polling.current.failures = 0;
        setData(value); setLocked(false); setConnection('Live updates');
        if (!initialized.current) {
          const existing = value.job && [...liveStatuses, 'paused', 'error'].includes(value.job.status) ? value.job.options : null;
          setSelected(existing?.tags || value.categories.map(tag => tag.id));
          if (existing) { setMaxShops(existing.maxShops); setRequestBudget(existing.requestBudget); }
          initialized.current = true;
        }
      } catch (error) {
        polling.current.failures++;
        setConnection('Reconnecting'); setError(error.message || 'Cannot reach the server');
      } finally { polling.current.pending = null; }
    })();
    polling.current.pending = task;
    return task;
  }
  useEffect(() => {
    let timer, stopped = false;
    async function poll() {
      if (stopped || document.hidden) return;
      await refresh();
      if (stopped || document.hidden) return;
      const failures = polling.current.failures;
      const delay = failures ? Math.min(300000, 15000 * 2 ** Math.min(failures, 5)) : liveStatuses.includes(data?.job?.status) ? 15000 : 60000;
      clearTimeout(timer); timer = setTimeout(poll, delay);
    }
    function visibility() { clearTimeout(timer); if (!document.hidden) poll(); }
    poll(); document.addEventListener('visibilitychange', visibility);
    return () => { stopped = true; clearTimeout(timer); document.removeEventListener('visibilitychange', visibility); };
  }, [data?.job?.status]);
  async function control(action) {
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/control', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, options: { tags: selected, maxShops: Number(maxShops), requestBudget: Number(requestBudget) } }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error);
      await refresh();
    } catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }
  async function importLink(event) {
    event.preventDefault(); setImporting(true); setError(''); setImportMessage('');
    try {
      const response = await fetch('/api/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: mapsLink }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setImportMessage(result.status === 'already_found' ? `${result.name} already has UPI results below.` : `${result.name} queued. Follow Live activity for QR results; scanning may take several minutes.`);
      setMapsLink(''); await refresh();
    } catch (error) { setError(error.message); } finally { setImporting(false); }
  }
  async function login(event) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const response = await fetch('/api/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
      const body = await response.json(); if (!response.ok) throw new Error(body.error);
      polling.current.version = ''; setPassword(''); await refresh();
    } catch (error) { setError(error.message); } finally { setBusy(false); }
  }
  const active = liveStatuses.includes(data?.job?.status);
  const results = (data?.positives || []).filter(row => `${row.shop_name} ${row.shop_outlet_section} ${row.upi_ids.join(' ')}`.toLowerCase().includes(shopSearch.toLowerCase()));
  const task = taskView(data?.job, data?.logs || []);
  const status = data?.job?.status || 'ready';
  const stats = data?.stats || {};
  const toggle = id => setSelected(current => current.includes(id) ? current.filter(value => value !== id) : [...current, id]);
  return <div className="shell">
    <aside className="rail"><div className="brand-symbol">m<span>·</span></div><div className="rail-mark active">⌘</div><div className="rail-mark">▤</div><div className="rail-bottom">HSR</div></aside>
    <div className="workspace">
      <header><a href="/" className="wordmark">maps<span>explorer</span><small>WORKSPACE</small></a><div className="header-right"><span className={`connection ${connection === 'Live updates' ? 'online' : ''}`}><i />{connection}</span><span className="avatar">A</span></div></header>
      <main>
        <div className="breadcrumb">Merchant discovery <span>/</span> HSR Layout</div>
        <section className="page-heading"><div><div className="eyebrow">BENGALURU · 560102</div><h1>Find the shops.<br className="mobile" /> Follow the payments.</h1><p>Discover local merchants and collect UPI IDs from their API photos.</p></div><a className={`button secondary export ${!data?.positives?.length ? 'disabled' : ''}`} href={data?.positives?.length ? '/api/download' : undefined}>↓ &nbsp; Export UPI list <span>CSV</span></a></section>
        {error && <div role="alert" className="notice error"><span>{error}</span><button aria-label="Dismiss error" onClick={() => setError('')}>×</button></div>}
        {locked ? <section className="login panel"><div className="eyebrow">PRIVATE WORKSPACE</div><h2>Welcome back.</h2><p>Enter your workspace password to view results and manage scans.</p><form onSubmit={login}><label>Workspace password<input autoComplete="current-password" type="password" value={password} onChange={event => setPassword(event.target.value)} required /></label><button className="button primary" disabled={busy}>Unlock workspace →</button></form><small>On Vercel, configure APP_PASSWORD before opening your workspace.</small></section> : <>
          {data && !data.ready && <div className="notice setup">Setup needed: {!data.keyReady ? 'add GOOGLE_MAPS_API_KEY to the server environment. ' : ''}{!data.storageReady ? 'Connect Upstash Redis and configure its REST URL and token. ' : ''}{data.starter && !data.starter.available ? 'Include starter/shops.csv in the deployment. ' : ''}Your API key stays on the server.</div>}
          <section className="stats-grid">
            {[['UPI merchants', stats.positives, 'Decoded IDs ready to export', 'green'], ['Places checked', stats.processed, `${number(stats.pending)} waiting to be processed`, ''], ['Photos analysed', stats.photos, 'Temporary preview · cleared after analysis', ''], ['API requests', stats.requests, data?.job ? `${number(data.job.requests)} / ${number(data.job.options.requestBudget)} this run` : 'Requests begin when you start a scan', '']].map(([title, value, subtitle, color]) => <div className={`stat ${color}`} key={title}><div className="stat-label">{title}<span>↗</span></div><strong>{number(value)}</strong><small>{subtitle}</small></div>)}
          </section>
          <div className="content-grid"><div className="left-column">
            <section className="panel run-panel"><div className="section-heading"><div><h2>Discovery controls</h2><p>Starter shops run first, then your selected discovery categories.</p></div><span className={`status ${active ? 'running' : ''}`}>{pretty(status)}</span></div>
              <div className="starter-note"><strong>{number(data?.starter?.total)} starter shops</strong><span>{number(data?.starter?.completed)} completed · {number(Math.max(0, (data?.starter?.total || 0) - (data?.starter?.completed || 0)))} remaining</span><p>Loaded automatically before discovery. Completed shops leave the queue; the starter CSV stays intact. Clear category selection to scan only the starter list.</p></div><div className="controls-row"><label>New shops per run<input aria-label="New shops per run" type="number" min="1" max="3000" value={maxShops} onChange={event => setMaxShops(event.target.value)} disabled={active} /></label><label>API request limit<input aria-label="API request limit" type="number" min="1" max="50000" value={requestBudget} onChange={event => setRequestBudget(event.target.value)} disabled={active} /></label><div className="run-actions">{active ? <button className="button secondary" onClick={() => control('pause')} disabled={busy || status === 'pausing'}>{status === 'pausing' ? 'Pausing…' : 'Ⅱ Pause scan'}</button> : <>{['paused', 'error'].includes(status) && <button className="button secondary" disabled={busy || !data?.ready} onClick={() => control('resume')}>Resume</button>}<button className="button primary" disabled={busy || !data?.ready || (!selected?.length && !(data?.starter?.total > data?.starter?.completed))} onClick={() => control('start')}>{busy ? 'Starting…' : 'Start API scan →'}</button></>}</div></div>
              <div className="tag-toolbar"><input className="search" aria-label="Filter categories" placeholder="Search categories…" value={tagSearch} onChange={event => setTagSearch(event.target.value)} /><span>{selected?.length || 0}/50 selected</span><button disabled={active} onClick={() => setSelected(data?.categories.map(tag => tag.id) || [])}>Select all</button><button disabled={active} onClick={() => setSelected([])}>Clear</button></div>
              <div className="tags">{data?.categories.filter(tag => tag.name.includes(tagSearch.toLowerCase())).map(tag => <button title={`${tag.queriesDone}/${tag.queriesTotal} queries complete`} key={tag.id} className={`tag ${selected?.includes(tag.id) ? 'selected' : ''}`} disabled={active} onClick={() => toggle(tag.id)}><span>{selected?.includes(tag.id) ? '✓' : '+'}</span>{tag.name}{tag.queriesDone > 0 && <small>{tag.queriesDone}/{tag.queriesTotal}</small>}</button>)}</div>
              <div className="control-note"><span>◉</span> API only · Full frame up to 4800 px · Up to 10 API photos per shop</div>
            </section>
            <section className="panel import-panel"><div className="section-heading"><div><h2>Add a Google Maps shop</h2><p>Check a linked shop’s available photos for a payment QR.</p></div></div>
              <form onSubmit={importLink}><label>Google Maps link<input type="url" aria-label="Google Maps link" placeholder="https://maps.app.goo.gl/…" value={mapsLink} onChange={event => setMapsLink(event.target.value)} required maxLength={8192} /></label><button className="button primary" disabled={importing || !data?.keyReady || !data?.storageReady}>{importing ? 'Adding…' : 'Find QR & add shop →'}</button></form>
              <p className="import-help">Full place links and supported share links accepted. Up to 10 API photos are checked; decoded UPI IDs are saved below. A readable payment QR may not be available.</p>
              {importMessage && <p role="status">{importMessage}</p>}
            </section>
            <section className="panel results-panel"><div className="section-heading"><div><h2>UPI merchants <span className="count">{number(stats.positives)}</span></h2><p>Only shops with a successfully decoded UPI ID appear here.</p></div><span className="tiny-live"><i /> Updated live</span></div><div className="results-search"><input className="search" aria-label="Search UPI results" placeholder="Search shop, category or UPI ID…" value={shopSearch} onChange={event => setShopSearch(event.target.value)} /></div>
              {results.length ? <div className="table-wrap"><table><thead><tr><th>SHOP / CATEGORY</th><th>UPI ID</th><th>LOCATION</th></tr></thead><tbody>{results.map(row => <tr key={row.google_maps_link}><td><strong>{row.shop_name}</strong><small>{row.shop_outlet_section}</small></td><td>{row.upi_ids.map(id => <button className="upi" title="Copy UPI ID" key={id} onClick={async () => { try { await navigator.clipboard.writeText(id); setCopied(id); setTimeout(() => setCopied(''), 2000); } catch { setError('Unable to copy. Select the UPI ID to copy it manually.'); } }}>{id}<span>{copied === id ? '✓' : '⧉'}</span></button>)}</td><td><a className="map-link" href={mapUrl(row.google_maps_link)} target="_blank" rel="noreferrer">Maps ↗</a>{row.placeId && <PhotoDetails placeId={row.placeId} />}</td></tr>)}</tbody></table></div> : <div className="empty"><div className="empty-icon">⌁</div><h3>{shopSearch ? 'No matching merchants' : 'Your discoveries will appear here'}</h3><p>{shopSearch ? 'Try a different name, category or UPI ID.' : 'Start a scan. When a photo yields a UPI ID, the shop appears here automatically.'}</p><span>No image archive. Just the IDs you need.</span></div>}
            </section>
          </div><aside className="right-column"><section className="panel activity-panel"><div className="section-heading"><h2>Live activity</h2><span className="activity-dot" /></div><div className="current-task"><div className="eyebrow">CURRENT TASK</div>{task.preview ? <CurrentPhoto key={task.preview.id} preview={task.preview} shop={task.title} photo={task.photo} total={task.total} /> : task.showPhoto && <div className="photo-loading">{task.placeholder}</div>}<strong>{task.title}</strong><p>{task.detail}</p></div><div className="activity-list" aria-live="polite">{data?.logs.length ? [...data.logs].reverse().map(entry => <div className={`event ${entry.event.includes('ERROR') ? 'event-error' : ''}`} key={entry.id}><span className="event-point" /><div><div className="event-top"><b>{pretty(entry.event).toLowerCase()}</b><time>{new Date(entry.time).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time></div>{entry.shop && <strong>{entry.shop}</strong>}<p>{entry.message}</p>{(entry.photo || entry.engine) && <small>{entry.photo ? `Photo ${entry.photo}/${entry.total}` : ''}{entry.engine === 'jsqr' ? ' · jsQR' : ''}{entry.durationMs ? ` · ${(entry.durationMs / 1000).toFixed(1)}s` : ''}</small>}{entry.ids?.length > 0 && <code>{entry.ids.join(', ')}</code>}</div></div>) : <div className="logs-empty">Scan events will show here as discovery and photo analysis progress.</div>}</div><div className="activity-footer">Latest 60 events · 15s while scanning · 60s when idle</div></section><div className="quiet-note"><strong>Built to keep moving.</strong><p>API scans continue on Vercel after you close this tab. No separate gallery worker is required.</p><p>Google API and hosting allowances apply.</p>{data?.storageTraffic?.requests > 0 && <p>Redis transfer observed by this server process: {((data.storageTraffic.bytesSent + data.storageTraffic.bytesReceived) / 1000000).toFixed(2)} MB. Resets on server restart; check Upstash for monthly totals.</p>}</div></aside></div>
        </>}
        <footer><span>MAPS EXPLORER <b>·</b> HSR Layout</span><span>API discovery · jsQR · No image archive</span></footer>
      </main>
    </div>
  </div>;
}
