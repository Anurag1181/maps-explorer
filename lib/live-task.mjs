const live = ['running', 'starting', 'pausing'];
const engineName = engine => engine === 'jsqr' ? 'jsQR' : '';

export function taskView(job, logs = [], now = Date.now()) {
  const current = job?.current;
  if (!current) return { title: 'Ready when you are', detail: 'Choose categories and start your scan.', showPhoto: false };
  if (current.phase === 'discovery') return { title: current.tag, detail: current.query, showPhoto: false };
  if (!current.photo) return { title: current.shop || current.tag, detail: 'Fetching shop photo availability.', showPhoto: false };
  const samePhoto = entry => entry.shop === current.shop && entry.photo === current.photo;
  const lastEvent = logs.findLast(entry => samePhoto(entry) && ['PHOTO_DOWNLOAD', 'READER_START', 'READER_RESULT', 'PHOTO_DISCARDED'].includes(entry.event));
  // Older runs did not reliably clear the current engine/phase after deleting a photo.
  const finished = current.phase === 'photo_done' || current.stage === 'finished' || lastEvent?.event === 'PHOTO_DISCARDED';
  const label = `Photo ${current.photo} of ${current.total}`;
  if (finished) return { title: current.shop, detail: `${label} finished. No photo is being analysed.`, showPhoto: false, finished: true };
  const failure = current.previewError || logs.findLast(entry => samePhoto(entry) && entry.event === 'PREVIEW_UNAVAILABLE')?.message;
  let placeholder = 'Preparing the current photo…';
  if (current.stage === 'downloading') placeholder = 'Downloading the current photo…';
  else if (current.stage === 'preparing_preview') placeholder = 'Preparing the current thumbnail…';
  else if (current.previewStatus === 'disabled') placeholder = 'Photo previews are disabled in cloud scans to save bandwidth. QR analysis continues.';
  else if (failure) placeholder = failure;
  else if (current.preview?.expiresAt <= now) placeholder = 'The temporary preview has expired.';
  else if (current.engine && !current.preview) placeholder = 'The current worker has no thumbnail. Restart the server to load preview support.';
  const preview = live.includes(job.status) && current.preview?.expiresAt > now ? current.preview : null;
  return { title: current.shop, detail: `${label}${engineName(current.engine) ? ` · ${engineName(current.engine)}` : ''}`,
    showPhoto: live.includes(job.status), preview, placeholder, photo: current.photo, total: current.total };
}
