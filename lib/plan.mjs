import { STOREFRONT_50 } from './categories.mjs';

const aliases = {
  0: ['pan shops'], 1: ['cigarette shops', 'tobacco shops'], 2: ['kirana shops'],
  3: ['grocery stores'], 6: ['sabzi shops', 'vegetable stalls'], 7: ['fruit stalls'],
  9: ['milk parlours'], 10: ['tea shops'], 11: ['coffee shops'], 12: ['panipuri shops'],
  17: ['coconut shops'], 18: ['samosa shops', 'kachori shops'], 19: ['bajji shops'],
  20: ['idli shops', 'dosa shops'], 22: ['tiffin centres', 'messes'],
  23: ['fast food restaurants'], 24: ['bakeries'], 26: ['ice cream shops', 'kulfi shops'],
  32: ['pooja stores'], 34: ['photocopy shops', 'printing shops'], 36: ['mobile accessories shops'],
  38: ['beauty parlours'], 39: ['laundry shops', 'dry cleaners'], 40: ['ironing shops'],
  41: ['tailors', 'clothing alteration services'], 42: ['shoe repair shops'], 43: ['tyre repair shops'],
  44: ['bike repair shops'], 47: ['utensil shops', 'plastic goods shops'], 49: ['water can suppliers'],
};
export const categories = STOREFRONT_50.map((name, i) => ({ id: String(i), name, terms: [...new Set([name, ...(aliases[i] || [])])] }));
export function queriesFor(ids) {
  return categories.filter(tag => ids.includes(tag.id)).flatMap(tag =>
    ['HSR Layout', ...Array.from({ length: 7 }, (_, i) => `HSR Layout Sector ${i + 1}`)].flatMap((area, areaIndex) =>
      tag.terms.map((term, termIndex) => ({ id: `${tag.id}:${areaIndex}:${termIndex}`, tagId: tag.id, tag: tag.name,
        text: `${term} in ${area}, Bengaluru 560102` }))));
}
export function eligiblePlace(place) {
  const postal = (place.addressComponents || []).find(component => component.types?.includes('postal_code'));
  return (postal?.longText || postal?.shortText) === '560102' && /\bH\.?\s*S\.?\s*R\.?\b/iu.test(place.formattedAddress || '');
}
export function validateOptions(input) {
  const tags = [...new Set(input.tags || [])];
  if (!tags.length || tags.some(id => !categories.some(tag => tag.id === id))) throw new Error('Select valid shop categories');
  const maxShops = Number(input.maxShops ?? 500), requestBudget = Number(input.requestBudget ?? 1000);
  if (!Number.isSafeInteger(maxShops) || maxShops < 1 || maxShops > 3000) throw new Error('Shop limit must be between 1 and 3000');
  if (!Number.isSafeInteger(requestBudget) || requestBudget < 1 || requestBudget > 50000) throw new Error('API request limit must be between 1 and 50000');
  return { tags, maxShops, requestBudget, bothReaders: Boolean(input.bothReaders) };
}
