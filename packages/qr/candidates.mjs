// A conservative finder-pattern heuristic, not a second QR decoder.
// Three cross-checked 1:1:3:1:1 patterns only indicate a possible unreadable QR.
function ratio(runs) {
  const unit = runs.reduce((a, b) => a + b, 0) / 7;
  return unit >= 1.1 && runs.every((n, i) => Math.abs(n - unit * (i === 2 ? 3 : 1)) <= unit * (i === 2 ? 1.3 : 0.8));
}
export function findCandidates(gray, width, height, limit = 4) {
  const stride = width + 1, integral = new Float64Array(stride * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) { row += gray[y * width + x]; integral[(y + 1) * stride + x + 1] = integral[y * stride + x + 1] + row; }
  }
  const binary = new Uint8Array(width * height), radius = 12;
  const globalFloor = integral[height * stride + width] / (width * height) * 0.45;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const l = Math.max(0, x - radius), r = Math.min(width, x + radius + 1), t = Math.max(0, y - radius), b = Math.min(height, y + radius + 1);
    const mean = (integral[b * stride + r] - integral[t * stride + r] - integral[b * stride + l] + integral[t * stride + l]) / ((r - l) * (b - t));
    binary[y * width + x] = gray[y * width + x] < Math.max(mean - 5, globalFloor) ? 1 : 0;
  }
  function vertical(x, y, horizontal) {
    const runs = [0, 0, 0, 0, 0];
    let top = y, bottom = y + 1, max = Math.ceil(horizontal * 5);
    while (top >= 0 && binary[top * width + x] && runs[2] < max) { runs[2]++; top--; }
    while (bottom < height && binary[bottom * width + x] && runs[2] < max) { runs[2]++; bottom++; }
    while (top >= 0 && !binary[top * width + x] && runs[1] < max) { runs[1]++; top--; }
    while (top >= 0 && binary[top * width + x] && runs[0] < max) { runs[0]++; top--; }
    while (bottom < height && !binary[bottom * width + x] && runs[3] < max) { runs[3]++; bottom++; }
    while (bottom < height && binary[bottom * width + x] && runs[4] < max) { runs[4]++; bottom++; }
    const total = runs.reduce((a, b) => a + b, 0);
    if (!ratio(runs) || Math.abs(total / 7 - horizontal) > horizontal * 0.65) return null;
    return { y: bottom - runs[4] - runs[3] - runs[2] / 2, unit: (horizontal + total / 7) / 2 };
  }
  const patterns = [];
  for (let y = 1; y < height - 1; y += 2) {
    const lengths = [], colors = [];
    let color = binary[y * width], count = 0;
    for (let x = 0; x <= width; x++) {
      const next = x < width ? binary[y * width + x] : 2;
      if (next === color) { count++; continue; }
      lengths.push(count); colors.push(color);
      if (lengths.length > 5) { lengths.shift(); colors.shift(); }
      if (lengths.length === 5 && colors[0] === 1 && ratio(lengths)) {
        const cx = Math.round(x - lengths[4] - lengths[3] - lengths[2] / 2);
        if (cx >= 0 && cx < width) {
          const unit = lengths.reduce((a, b) => a + b, 0) / 7, cross = vertical(cx, y, unit);
          if (cross) {
            const old = patterns.find(p => Math.hypot(p.x - cx, p.y - cross.y) < Math.max(p.unit, cross.unit) * 2.5);
            if (old) { old.x = (old.x * old.count + cx) / (old.count + 1); old.y = (old.y * old.count + cross.y) / (old.count + 1); old.count++; }
            else if (patterns.length < 300) patterns.push({ x: cx, y: cross.y, unit: cross.unit, count: 1 });
          }
        }
      }
      color = next; count = 1;
    }
  }
  const points = patterns.filter(p => p.count >= 2).sort((a, b) => b.count - a.count).slice(0, 40), found = [];
  for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++) for (let k = j + 1; k < points.length; k++) {
    const triple = [points[i], points[j], points[k]], distances = [];
    for (let a = 0; a < 3; a++) for (let b = a + 1; b < 3; b++) distances.push({ a, b, d: (triple[a].x - triple[b].x) ** 2 + (triple[a].y - triple[b].y) ** 2 });
    distances.sort((a, b) => b.d - a.d);
    const [diagonal, legA, legB] = distances, units = triple.map(p => p.unit), unit = units.reduce((a, b) => a + b) / 3;
    if (Math.abs(diagonal.d - legA.d - legB.d) / diagonal.d > 0.22 || legA.d / legB.d > 2.5 || Math.sqrt(legB.d) < unit * 10 || Math.max(...units) / Math.min(...units) > 1.8) continue;
    const tl = triple[3 - diagonal.a - diagonal.b];
    let tr = triple[diagonal.a], bl = triple[diagonal.b];
    if ((tr.x - tl.x) * (bl.y - tl.y) - (tr.y - tl.y) * (bl.x - tl.x) < 0) [tr, bl] = [bl, tr];
    const n = Math.max(21, Math.min(177, 21 + 4 * Math.round(((Math.sqrt(legA.d) + Math.sqrt(legB.d)) / (2 * unit) + 7 - 21) / 4)));
    const ux = { x: (tr.x - tl.x) / (n - 7), y: (tr.y - tl.y) / (n - 7) }, uy = { x: (bl.x - tl.x) / (n - 7), y: (bl.y - tl.y) / (n - 7) };
    const corner = (x, y) => ({ x: tl.x + ux.x * x + uy.x * y, y: tl.y + ux.y * x + uy.y * y });
    const corners = [corner(-4.5, -4.5), corner(n - 2.5, -4.5), corner(n - 2.5, n - 2.5), corner(-4.5, n - 2.5)];
    const left = Math.max(0, Math.floor(Math.min(...corners.map(p => p.x)))), top = Math.max(0, Math.floor(Math.min(...corners.map(p => p.y))));
    const right = Math.min(width, Math.ceil(Math.max(...corners.map(p => p.x)))), bottom = Math.min(height, Math.ceil(Math.max(...corners.map(p => p.y))));
    if (right <= left || bottom <= top || found.some(r => Math.hypot(r.left - left, r.top - top) < Math.max(r.width, right - left) / 3)) continue;
    found.push({ left, top, width: right - left, height: bottom - top, corners, evidence: 'three_finder_patterns', confidence: 'heuristic' });
    if (found.length >= limit) return found;
  }
  return found;
}
