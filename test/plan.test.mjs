import test from 'node:test';
import assert from 'node:assert/strict';
import { categories, queriesFor, eligiblePlace, validateOptions } from '../lib/plan.mjs';
import { csv, emptyState } from '../lib/store.mjs';

test('all original categories, aliases and sectors are available, with exact structured PIN filtering', () => {
  assert.equal(categories.length, 50);
  const queries = queriesFor(categories.map(tag => tag.id));
  assert.equal(new Set(queries.map(query => query.id)).size, queries.length);
  assert(queries.some(query => query.text === 'messes in HSR Layout Sector 7, Bengaluru 560102'));
  const place = { formattedAddress: 'HSR Layout Bengaluru 560102', addressComponents: [{ types: ['postal_code'], longText: '560102' }] };
  assert(eligiblePlace(place));
  assert(!eligiblePlace({ ...place, addressComponents: [] }));
  assert(!eligiblePlace({ ...place, formattedAddress: 'Koramangala Bengaluru 560102' }));
  assert(!eligiblePlace({ ...place, addressComponents: [{ types: ['postal_code'], longText: '560103' }] }));
  assert.throws(() => validateOptions({ tags: ['unknown'] }));
  assert.throws(() => validateOptions({ tags: ['0'], maxShops: -1 }));
});
test('download includes positives only and protects spreadsheet cells', () => {
  const state = emptyState();
  state.seen.negative = { status: 'no_upi' };
  state.positives.positive = { shop_name: '=untrusted', shop_outlet_section: 'Kirana', google_maps_link: 'https://maps.google.com/', upi_ids: ['one@bank', 'two@bank'] };
  const result = csv(state);
  assert(result.includes("'=untrusted"));
  assert(result.includes('one@bank; two@bank'));
  assert(!result.includes('negative'));
  assert.equal(result.trim().split('\n').length, 2);
});
