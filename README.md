# Google Maps Explorer API

A separate HSR Layout / PIN **560102** explorer with a live web dashboard. Discovery and photo retrieval use **Google Places API (New)** only. The deployed app does not require Chrome, Playwright, or a separate gallery worker. Playwright is a development dependency for offline UI tests only.

The app discovers shops using your original 50 storefront categories, their synonyms, and HSR sectors 1–7. It processes API photo slots one by one with jsQR. Every photo goes through full-image passes, a higher-resolution pass for large photos, and all nine overlapping half-frame sections (a 3×3 grid with approximately 50% overlap). Each section is passed to jsQR at the normalized source resolution, both normally and with contrast enhancement. Scanning continues after a match so other sections are checked too. Live Activity reports the completed section count. The 80-second worker timeout still applies; an interrupted scan stays retryable instead of being marked complete. Positive shops appear immediately and can be downloaded as a four-column CSV: name, category, Maps link, UPI IDs.

## Included starter list

`starter/shops.csv` contains the complete **487-row snapshot** of the existing `google-maps-shop-scraper/output/locations-3000/shops.csv` supplied for this project. The original CSV is untouched. The snapshot stays in the new project and is included in Vercel's deployment files.

Every run automatically queues any not-yet-completed starter shops **before** new category discovery. Place IDs come directly from their existing Google Maps links, so these shops do not need another Text Search request. Their name/category/link are reused; old UPI IDs and reader-status columns in the CSV are not treated as newly decoded results. The starter data is trusted as the previously verified HSR discovery list; it is not searched or re-geocoded again.

After a shop finishes successfully, its working record is deleted from the pending queue. Positive results remain in the UPI list; negatives retain their completed Place ID/status; compact photo audit records are stored separately from operational progress. The starter CSV itself is preserved, and completed IDs prevent it from being scanned again on subsequent runs. Errors remain pending for a later retry. A run's shop limit includes starter shops. After the starter queue, selected category queries continue normally; **clear all category selections** before starting if you want to scan only the starter list.

The dashboard shows the starter total and completed/remaining counts. To update the dataset later, replace `starter/shops.csv`, restart/redeploy, and start a new run. All rows remain in the snapshot; duplicate Place IDs are queued once, and links lacking a supported Place ID are reported as invalid rather than resolved through an extra paid search. Existing queue progress and completed results are preserved.

**API workflow photos stay in memory.** Original API photos and QR sections stay in memory inside a workflow step. Photo bytes never pass through Redis. Local scans can show a temporary thumbnail of the exact downloaded photo, with Google Maps/photo-author attribution. It expires after five minutes and is deleted after decoding. Cloud scans disable previews entirely, so image bytes never pass through Redis. QR analysis and all overlapping section passes still run.

The authenticated `/api/preview` endpoint serves only the current local task's thumbnail, with browser/CDN caching disabled. Viewing it does not trigger extra Google requests. The browser removes completed previews on the next update; fast photos can finish between polls. Photos and raw payment payloads are never stored in workspace state, workflow output, or CSV exports.

## Redis bandwidth controls

- State is stored as individual Redis hash records. A mutation writes changed records only. Warm server processes read revisions/deltas using a bounded journal; cold processes or those behind by more than 128 revisions fetch a full snapshot once.
- The dashboard reads a separate gzip-compressed summary, with no pending-shop metadata or seen/query maps. It displays the latest 60 log events; the workspace retains 300. Unchanged dashboard polls transfer only a revision.
- Polling runs every 15 seconds during scans and every 60 seconds when idle. It stops while the tab is hidden, avoids overlapping requests, and backs off to five minutes after repeated errors. Background workflows keep running.
- Cloud thumbnails are disabled. Local thumbnails are held in memory and do not use Redis.
- The dashboard's transfer counter measures Redis JSON request/response bodies observed by that particular server process. It resets on restart and is **not** an account-wide or monthly meter; HTTP/TLS overhead and traffic from other processes/apps are excluded. Use the Upstash console for authoritative monthly usage.

**Existing deployments:** pause the scan in the old deployment and wait until its status is `paused` before deploying this storage change. The first successful mutation migrates old `:state` data to `:v2:*` records atomically under the existing lock. It preserves the old key as a backup. Migration refuses an active legacy scan to prevent old/new deployments from writing separate copies. After migration, use only the new deployment; resuming the old one writes to the backup instead of the new records. Do not change `EXPLORER_NAMESPACE` to migrate: that selects a separate workspace.

Lower traffic does not guarantee staying below 10 GB/month. Scan volume, cold starts, number of open dashboards, result count and other database clients still matter. An already exhausted provider quota cannot be restored by this change; pause usage until the allowance renews or adjust the provider plan. No billing settings are changed by the app.

## Local startup

Use **Node.js 22**. The older scraper can continue using Node 18. With Node 22 selected:

```bash
cd /home/anurag132200/Desktop/btp/google-maps-explorer-api
npm ci
npm run dev
```

Open **http://localhost:3100**. If your terminal still uses Node 18, you can launch with an isolated Node 22 package instead of replacing the system runtime:

```bash
npm ci
npm run dev:node22
```

The Node 18 `npm ci` may print engine warnings; the application itself must run on Node 22. Use Node 22 for a production build as well.

For local use, the key loader reads an exported `GOOGLE_MAPS_API_KEY`, this project's `.env.local`/`.env`, then **`../google-maps-shop-scraper/.env`**. It reads the existing key without copying or displaying it. That last fallback only exists locally; on Vercel set the key in the dashboard. Prefer the replacement for any key previously shared in chat. Enabling APIs and supplying a key do not establish permission for every use of the data.

Local application data is stored in `data/state.json` with atomic writes and process locks. Workflow execution state is maintained by Workflow SDK under `.workflow-data/`. Both directories are ignored by Git. A local run requires the local server/computer to remain on. No scan begins on startup: the **Start API scan** button creates a job.

## Deploy to Vercel Hobby

The project is structured for **Vercel's free Hobby plan**: small HTTP handlers, a durable Workflow, one photo per processing step, bounded reader timeouts, and external persistent storage. A completed local production build is necessary but does not provision your cloud account or verify its quotas.

1. Push this project to your Git repository, excluding `.env*`, `data`, `.workflow-data`, and `node_modules`.
2. Import the repository into Vercel. If the repository contains the BTP root, set **Root Directory** to `google-maps-explorer-api`. Select Next.js and Node.js **22.x**. Use the default `npm run build` build command.
3. Create/connect an **Upstash Redis** database through the Vercel Marketplace or Upstash console. A compatible free plan can be used within its allowances. Supply its REST URL and token; no TCP Redis connection or Redis server on your laptop is needed.
4. Set these server environment variables for the deployment:

| Variable | Value |
| --- | --- |
| `GOOGLE_MAPS_API_KEY` | Your key with Places API (New) enabled and billing configured |
| `APP_PASSWORD` | A private workspace password you choose |
| `UPSTASH_REDIS_REST_URL` | Redis HTTPS REST endpoint |
| `UPSTASH_REDIS_REST_TOKEN` | Redis REST token with read/write permission |
| `EXPLORER_NAMESPACE` | Optional; default `maps-explorer-v1` |

5. In Vercel **Settings → Environment Variables**, enable **Enable access to System Environment Variables** before deploying. Workflow SDK needs `VERCEL_DEPLOYMENT_ID` at build and runtime to generate the managed queue handler and select Vercel's durable backend. Do not set `WORKFLOW_TARGET_WORLD=local` on Vercel. Redeploy after changing this setting.
6. Deploy and open the app. Sign in with `APP_PASSWORD`. Confirm the setup notice is gone, select categories, and start with a small shop/request limit.

Use a distinct namespace/database for Preview deployments so previews do not write production scan state. Preview and Production environment variables are configured separately in Vercel. The app refuses cloud scanning without hosted storage, and cloud access fails closed if `APP_PASSWORD` is absent. API keys are only read by the server and never placed in browser JavaScript. If your key is restricted to your laptop's public IP, adjust its restrictions for the cloud execution environment; otherwise Vercel calls will return permission errors. Keep its API restrictions limited to the required Places API.

The Workflow integration installs the managed queue routes automatically. It has no cron dependency and does not depend on an open browser tab. On Vercel, after the job starts, you can close the tab and turn off your computer. Vercel executes the steps and Redis retains results/progress. Reopen the same app to see current progress and download CSV results. Dashboard polls only read progress and do not drive the worker; its adaptive schedule is described above.

## What “free-tier deployable” means

This is a compatible architecture, **not a guarantee that every scan is free**. Vercel Hobby currently limits each function/step to 300 seconds and includes 4 active CPU-hours monthly. Workflow event/data limits, Redis free allowances, and Google API quotas/billing apply independently. Image decoding consumes CPU; a 500-shop, 5,000-image run can exceed a free compute allowance. The API request limit controls outgoing Places requests, not dollars or CPU time.

jsQR runs in an isolated worker with an 80-second timeout. Photo metadata, media lookup and image download have 20-second request timeouts each. One photo step is designed to stay below the Hobby duration limit. A platform termination still may interrupt a step. Durable workflows recover completed steps; a crash after an external request but before its completion is saved can cause a repeated request on recovery. Exactly-once external billing is not guaranteed.

References: [Vercel Function limits](https://vercel.com/docs/functions/limitations), [Hobby allowances](https://vercel.com/docs/plans/hobby), [Workflow pricing](https://vercel.com/docs/workflows/pricing), [Upstash pricing](https://upstash.com/pricing/redis).

## API-only photo quality and full-image access

Every scan requests `maxWidthPx=4800&maxHeightPx=4800`. Google preserves the returned image's aspect ratio; the app does not crop or re-encode the downloaded response. Preview and decoder working copies are separate. A small API source stays small: these maximum dimensions do not reconstruct missing detail or guarantee the camera original.

Recovering UPI does **not** stop the remaining API photo slots. The app continues scanning all returned slots with jsQR, subject to the selected shop/request limits and pause controls. It has no browser-gallery fallback. Google returns up to ten selected photos, so a photo visible in Maps can be absent from the API response entirely. The missing Ismoke monitor photo is one such example; higher dimension parameters cannot add a missing photo.

Use **Photo details** in a merchant's results row to see the saved dimensions, format and scan status. **Open full API image** requests fresh references and redirects your browser to Google's current largest-allowed image response. Save the image from that browser tab. It sends neither the image bytes nor API key through the browser app's JavaScript, Redis, or a Vercel image proxy. The API key stays on the server. Google's photo selection/order can change, so this opens the current numbered API photo and is not guaranteed to reproduce a historical scan byte-for-byte. Manual photo opens make fresh Google API requests and are separate from the background scan request budget.

Compact API photo audit records are stored separately from operational snapshots (90-day TTL in Redis). The authenticated `GET /api/photos?placeId=...` endpoint reads them on demand. Saved browser-inspection files and retired worker records, if present from earlier diagnostics, are retained as historical data but are no longer scheduled or used by the app.

jsQR remains the only decoder. All nine overlapping sections are checked. A finder-pattern heuristic proposes focused/perspective-corrected attempts and reports **possible QR, unreadable** rather than asserting that a visible-looking code was decoded. Readable non-UPI codes and failed/incomplete scans have separate outcomes.

## Inspect the exact downloaded photos

For a local diagnostic report with numbered original downloads, previews, a contact sheet and per-photo jsQR results:

```bash
node scripts/inspect-place.mjs "FULL_GOOGLE_MAPS_PLACE_LINK_OR_PLACE_ID" test-results/place-inspection
```

Run with Node 22 and the configured Google API key. Open `index.html` in the output folder; `report.json` and `report.csv` contain dimensions, original API dimensions, download/scan failures, decoded symbol counts, UPI IDs and section coverage. The script downloads every API-returned photo before scanning and uses no Redis. It allows up to four minutes per local scan, longer than the hosted worker limit. It does not modify the starter CSV or workspace results. Google limits the API to ten photos; this report does not establish complete Maps gallery coverage. The photos are saved locally for this explicit inspection workflow, under the Git-ignored `test-results` directory by default; the app's background scans still do not archive images.

## Add a shop from a Google Maps link

Use **Add a Google Maps shop** on the dashboard, paste a place link, and select **Find QR & add shop**. The server resolves the place and queues its available photos for jsQR. When no scan is running, this starts a link-only background scan; it does not start the starter list or category searches. During an active scan, imported shops join its queue with priority and share its remaining shop/request limits. Pending imports survive a stopped run. Adding a shop when a scan is paused starts a new link scan; other pending shops remain saved for the next discovery run.

Supported inputs include full links containing `query_place_id`, `!19s`, or a Place ID in `!1s`, and `maps.app.goo.gl` / `goo.gl/maps` share links that expand to a supported place. Links with a shop name and precise place coordinates are resolved only when exactly one API result has the same name within 100 metres. Ambiguous links return an error rather than adding a guessed shop. Explicit imports can be outside the discovery area.

Decoded UPI IDs appear in **UPI merchants** and the CSV export. Existing positive shops are deduplicated; a previous negative shop can be checked again. Up to 10 API photos are checked, so a payment QR may not be available or readable. Photos are temporary; the app saves decoded UPI IDs rather than QR image files. API access and persistent storage must be configured. The linked-place lookup counts in the workspace request total; background photo work uses the active scan budget.

## Discovery, photos and resume behavior

- Text Search requests use category/synonym phrases for HSR overall and sectors 1–7, with pagination. The response requests only the name, category, Maps URI, address components and address needed for verification. Structured postal code must equal `560102`, and the address must identify HSR. Missing or mismatched addresses are excluded conservatively.
- Discovery is ranked and bounded by Google's API; it does not guarantee all shops, 500 shops per category, or complete area coverage. Completed queries and seen Place IDs are deduplicated across runs.
- Photo access is **up to 10 API-returned photos per place**, not the entire Google Maps gallery. Photo references are fetched fresh inside each photo step and never cached in workflow results. The selected photo ordering may change between requests; coverage of a single fixed gallery snapshot cannot be guaranteed.
- A positive ID is saved as soon as a reader succeeds, before the shop finishes. All remaining photo slots are still processed. An empty results table means no successful UPI decode has been recorded; it does not prove no QR exists in the shop's gallery.
- “New shops per run” counts completed/partial shop attempts, not the number of positive shops. On a limit stop, start another run to continue the saved discovery/pending queue. Already completed shops are skipped, including negatives.
- **Pause** takes effect after an in-flight request/reader. **Resume** continues that job with its existing limits and partial photo-reader results. Completed photo steps are skipped. An unfinished photo may need another download to run unfinished jsQR analysis, because original images are never stored.
- API errors, billing/permission errors and exhausted request budgets stop the run rather than creating a request loop. Inspect activity, fix the configuration if needed, and start/resume appropriately. Failed shops remain pending for a later run; the same run does not hammer them repeatedly.
- Results are observations decoded from photos, not independent verification of the current owner of a payment address. There are no payment requests or transactions.

Review the [Places documentation](https://developers.google.com/maps/documentation/places/web-service/text-search), [photo limits](https://developers.google.com/maps/documentation/places/web-service/place-photos), and [Google Maps Platform content-use terms](https://cloud.google.com/maps-platform/terms), including extraction and derived-content restrictions, for your intended use. The local inspection script saves files only when explicitly run; storage choices alone do not establish compliance with all API terms.

## Checks

```bash
npm test
npm run build
```

With a production build and Chrome installed, `npm run test:ui` performs a fully offline browser/workflow smoke test. It uses a separate temporary dataset, a fake API key and mocked API responses; it never starts a real discovery run. Set `BROWSER_PATH` if Chrome is installed elsewhere. Screenshots are written to the ignored `test-results/` directory. The fixture closes the browser tab while its workflow runs, then reopens the results and verifies a downloadable CSV.

Tests use local state, mocked Google responses and generated QRs. The Redis integration test runs real Lua commands against a temporary local Redis process through a synthetic REST adapter; it never contacts Upstash. Set `EXPLORER_TEST_REDIS_SERVER` to the path of a Redis server binary to run it, or install Redis at `/usr/bin/redis-server`. It is skipped when that binary is unavailable. They cover the original categories, strict locality filtering, pagination, duplicate prevention, a positive in photo 10, negative-record cleanup, immediate result persistence, request limits, owner authentication, CSV escaping and the actual jsQR reader. They make no billable calls. Build checks verify workflow compilation and production routing. Live Google access, cloud credentials and Vercel deployment are separate checks requiring your accounts and are not started by installation.
