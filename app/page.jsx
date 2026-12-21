'use client';
import { useEffect, useRef, useState } from 'react';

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
  if (gone) return null;
  return <figure className="photo-preview" aria-label="Current photo preview">
    {image ? <img src={image} alt={`Photo ${photo} of ${total} being analysed for ${shop}`} /> : <div className="photo-loading">Loading current photo…</div>}
    <figcaption><span>Photo {photo}/{total} · Live preview</span><a href={mapUrl(preview.mapsUrl || 'https://maps.google.com/')} target="_blank" rel="noreferrer">Google Maps ↗</a></figcaption>
    {preview.authors?.length > 0 && <div className="photo-authors">Photo: {preview.authors.map((author, index) => <span key={`${author.name}-${index}`}>{index > 0 ? ', ' : ''}{author.url ? <a href={mapUrl(author.url)} target="_blank" rel="noreferrer">{author.name}</a> : author.name}</span>)}</div>}
  </figure>;
}

export default function Dashboard() {
  const [data, setData] = useState(null), [error, setError] = useState(''), [locked, setLocked] = useState(false);
  const [password, setPassword] = useState(''), [busy, setBusy] = useState(false), [selected, setSelected] = useState(null);
  const [tagSearch, setTagSearch] = useState(''), [shopSearch, setShopSearch] = useState('');
  const [maxShops, setMaxShops] = useState(500), [requestBudget, setRequestBudget] = useState(12000), [bothReaders, setBothReaders] = useState(false);
  const [copied, setCopied] = useState(''), [connection, setConnection] = useState('Connecting');
  const initialized = useRef(false);
  async function refresh() {
    try {
      const response = await fetch('/api/state', { cache: 'no-store' });
      const value = await response.json();
      if (response.status === 401) { setLocked(true); setConnection('Private workspace'); return; }
      if (!response.ok) throw new Error(value.error);
      setData(value); setLocked(false); setConnection('Live updates');
      if (!initialized.current) {
        const existing = value.job && [...liveStatuses, 'paused', 'error'].includes(value.job.status) ? value.job.options : null;
        setSelected(existing?.tags || value.categories.map(tag => tag.id));
        if (existing) { setMaxShops(existing.maxShops); setRequestBudget(existing.requestBudget); setBothReaders(existing.bothReaders); }
        initialized.current = true;
      }
    } catch (error) { setConnection('Reconnecting'); setError(error.message || 'Cannot reach the server'); }
  }
  useEffect(() => { refresh(); const timer = setInterval(refresh, 2500); return () => clearInterval(timer); }, []);
  async function control(action) {
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/control', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, options: { tags: selected, maxShops: Number(maxShops), requestBudget: Number(requestBudget), bothReaders } }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error);
      await refresh();
    } catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }
  async function login(event) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const response = await fetch('/api/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
      const body = await response.json(); if (!response.ok) throw new Error(body.error);
      setPassword(''); await refresh();
    } catch (error) { setError(error.message); } finally { setBusy(false); }
  }
  const active = liveStatuses.includes(data?.job?.status);
  const results = (data?.positives || []).filter(row => `${row.shop_name} ${row.shop_outlet_section} ${row.upi_ids.join(' ')}`.toLowerCase().includes(shopSearch.toLowerCase()));
  const current = data?.job?.current;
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
          {data && !data.ready && <div className="notice setup">Setup needed: {!data.keyReady ? 'add GOOGLE_MAPS_API_KEY to the server environment. ' : ''}{!data.storageReady ? 'Connect Upstash Redis and configure its REST URL and token. ' : ''}Your API key stays on the server.</div>}
          <section className="stats-grid">
            {[['UPI merchants', stats.positives, 'Decoded IDs ready to export', 'green'], ['Places checked', stats.processed, `${number(stats.pending)} waiting to be processed`, ''], ['Photos analysed', stats.photos, 'Temporary preview · cleared after analysis', ''], ['API requests', stats.requests, data?.job ? `${number(data.job.requests)} / ${number(data.job.options.requestBudget)} this run` : 'Requests begin when you start a scan', '']].map(([title, value, subtitle, color]) => <div className={`stat ${color}`} key={title}><div className="stat-label">{title}<span>↗</span></div><strong>{number(value)}</strong><small>{subtitle}</small></div>)}
          </section>
          <div className="content-grid"><div className="left-column">
            <section className="panel run-panel"><div className="section-heading"><div><h2>Discovery controls</h2><p>Your 50 storefront categories. One continuous API workflow.</p></div><span className={`status ${active ? 'running' : ''}`}>{pretty(status)}</span></div>
              <div className="controls-row"><label>New shops per run<input aria-label="New shops per run" type="number" min="1" max="3000" value={maxShops} onChange={event => setMaxShops(event.target.value)} disabled={active} /></label><label>API request limit<input aria-label="API request limit" type="number" min="1" max="50000" value={requestBudget} onChange={event => setRequestBudget(event.target.value)} disabled={active} /></label><div className="run-actions">{active ? <button className="button secondary" onClick={() => control('pause')} disabled={busy || status === 'pausing'}>{status === 'pausing' ? 'Pausing…' : 'Ⅱ Pause scan'}</button> : <>{['paused', 'error'].includes(status) && <button className="button secondary" disabled={busy || !data?.ready} onClick={() => control('resume')}>Resume</button>}<button className="button primary" disabled={busy || !data?.ready || !selected?.length} onClick={() => control('start')}>{busy ? 'Starting…' : 'Start API scan →'}</button></>}</div></div>
              <label className="checkbox"><input type="checkbox" checked={bothReaders} onChange={event => setBothReaders(event.target.checked)} disabled={active} /> Always run both readers <span>Default: ZXing first, jsQR fallback</span></label>
              <div className="tag-toolbar"><input className="search" aria-label="Filter categories" placeholder="Search categories…" value={tagSearch} onChange={event => setTagSearch(event.target.value)} /><span>{selected?.length || 0}/50 selected</span><button disabled={active} onClick={() => setSelected(data?.categories.map(tag => tag.id) || [])}>Select all</button><button disabled={active} onClick={() => setSelected([])}>Clear</button></div>
              <div className="tags">{data?.categories.filter(tag => tag.name.includes(tagSearch.toLowerCase())).map(tag => <button title={`${tag.queriesDone}/${tag.queriesTotal} queries complete`} key={tag.id} className={`tag ${selected?.includes(tag.id) ? 'selected' : ''}`} disabled={active} onClick={() => toggle(tag.id)}><span>{selected?.includes(tag.id) ? '✓' : '+'}</span>{tag.name}{tag.queriesDone > 0 && <small>{tag.queriesDone}/{tag.queriesTotal}</small>}</button>)}</div>
              <div className="control-note"><span>◉</span> HSR + PIN verified · Deduplicated by Place ID · Up to 10 API photos per shop</div>
            </section>
            <section className="panel results-panel"><div className="section-heading"><div><h2>UPI merchants <span className="count">{number(stats.positives)}</span></h2><p>Only shops with a successfully decoded UPI ID appear here.</p></div><span className="tiny-live"><i /> Updated live</span></div><div className="results-search"><input className="search" aria-label="Search UPI results" placeholder="Search shop, category or UPI ID…" value={shopSearch} onChange={event => setShopSearch(event.target.value)} /></div>
              {results.length ? <div className="table-wrap"><table><thead><tr><th>SHOP / CATEGORY</th><th>UPI ID</th><th>LOCATION</th></tr></thead><tbody>{results.map(row => <tr key={row.google_maps_link}><td><strong>{row.shop_name}</strong><small>{row.shop_outlet_section}</small></td><td>{row.upi_ids.map(id => <button className="upi" title="Copy UPI ID" key={id} onClick={async () => { try { await navigator.clipboard.writeText(id); setCopied(id); setTimeout(() => setCopied(''), 2000); } catch { setError('Unable to copy. Select the UPI ID to copy it manually.'); } }}>{id}<span>{copied === id ? '✓' : '⧉'}</span></button>)}</td><td><a className="map-link" href={mapUrl(row.google_maps_link)} target="_blank" rel="noreferrer">Maps ↗</a></td></tr>)}</tbody></table></div> : <div className="empty"><div className="empty-icon">⌁</div><h3>{shopSearch ? 'No matching merchants' : 'Your discoveries will appear here'}</h3><p>{shopSearch ? 'Try a different name, category or UPI ID.' : 'Start a scan. When a photo yields a UPI ID, the shop appears here automatically.'}</p><span>No image archive. Just the IDs you need.</span></div>}
            </section>
          </div><aside className="right-column"><section className="panel activity-panel"><div className="section-heading"><h2>Live activity</h2><span className="activity-dot" /></div><div className="current-task"><div className="eyebrow">CURRENT TASK</div>{active && current?.preview?.expiresAt > Date.now() && <CurrentPhoto key={current.preview.id} preview={current.preview} shop={current.shop} photo={current.photo} total={current.total} />}<strong>{current?.shop || current?.tag || 'Ready when you are'}</strong><p>{current?.phase === 'discovery' ? current.query : current?.photo ? `Photo ${current.photo} of ${current.total} · ${current.engine === 'zxing' ? 'ZXing-C++' : current.engine === 'jsqr' ? 'jsQR' : 'Downloading'}` : 'Choose categories and start your scan.'}</p></div><div className="activity-list" aria-live="polite">{data?.logs.length ? [...data.logs].reverse().map(entry => <div className={`event ${entry.event.includes('ERROR') ? 'event-error' : ''}`} key={entry.id}><span className="event-point" /><div><div className="event-top"><b>{pretty(entry.event).toLowerCase()}</b><time>{new Date(entry.time).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time></div>{entry.shop && <strong>{entry.shop}</strong>}<p>{entry.message}</p>{(entry.photo || entry.engine) && <small>{entry.photo ? `Photo ${entry.photo}/${entry.total}` : ''}{entry.engine ? ` · ${entry.engine === 'zxing' ? 'ZXing-C++' : 'jsQR'}` : ''}{entry.durationMs ? ` · ${(entry.durationMs / 1000).toFixed(1)}s` : ''}</small>}{entry.ids?.length > 0 && <code>{entry.ids.join(', ')}</code>}</div></div>) : <div className="logs-empty">Scan events will show here as discovery and photo analysis progress.</div>}</div><div className="activity-footer">Latest 300 events · Refreshes every 2.5 seconds</div></section><div className="quiet-note"><strong>Built to keep moving.</strong><p>On Vercel, background scans continue after you close this tab. Reopen this workspace to see progress.</p><p>Google API and hosting allowances apply.</p></div></aside></div>
        </>}
        <footer><span>MAPS EXPLORER <b>·</b> HSR Layout</span><span>API discovery · ZXing-C++ + jsQR · No image archive</span></footer>
      </main>
    </div>
  </div>;
}
