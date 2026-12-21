// The 50 storefront categories requested for discovery. Synonyms below improve
// recall without adding new business categories to the requested list.
export const STOREFRONT_50 = [
  'paan shops',
  'cigarette and tobacco shops',
  'kirana stores',
  'small grocery stores',
  'provision stores',
  'general stores',
  'vegetable shops',
  'fruit shops',
  'dairy shops',
  'milk booths',
  'tea stalls',
  'small coffee stalls',
  'pani puri stalls',
  'chaat shops',
  'bhel puri stalls',
  'juice shops',
  'sugarcane juice stalls',
  'tender coconut sellers',
  'samosa and kachori shops',
  'pakora and bajji stalls',
  'idli and dosa stalls',
  'small breakfast restaurants',
  'tiffin centres and local messes',
  'small street food and fast food shops',
  'local bakeries',
  'sweet shops',
  'ice cream and kulfi stalls',
  'egg shops',
  'chicken shops',
  'butcher shops',
  'fish shops',
  'flower shops',
  'puja material shops',
  'stationery shops',
  'photocopy and printing shops',
  'mobile phone repair shops',
  'mobile accessory shops',
  'barber shops',
  'small beauty parlours',
  'laundry and dry cleaning shops',
  'ironing stalls',
  'tailors and alteration shops',
  'cobblers and shoe repair shops',
  'puncture and tyre repair shops',
  'small two wheeler garages',
  'hardware shops',
  'electrical supply shops',
  'utensil and plastic household shops',
  'flour mills',
  'drinking water can suppliers',
];

export const STOREFRONT_SYNONYMS = [
  'pan shops', 'cigarette shops', 'tobacco shops', 'grocery stores',
  'sabzi shops', 'vegetable stalls', 'fruit stalls', 'milk parlours',
  'tea shops', 'coffee shops', 'panipuri shops', 'coconut shops',
  'samosa shops', 'kachori shops', 'bajji shops', 'dosa shops', 'idli shops',
  'tiffin centres', 'messes', 'fast food restaurants', 'bakeries',
  'ice cream shops', 'kulfi shops', 'pooja stores', 'photocopy shops',
  'printing shops', 'mobile accessories shops', 'beauty parlours',
  'laundry shops', 'dry cleaners', 'ironing shops', 'tailors',
  'clothing alteration services', 'shoe repair shops', 'tyre repair shops',
  'bike repair shops', 'utensil shops', 'plastic goods shops', 'water can suppliers',
];

export function discoveryPreset(name) {
  if (name !== 'storefront-50') throw new Error(`Unknown discovery preset: ${name}. Available: storefront-50`);
  return [...new Set([...STOREFRONT_50, ...STOREFRONT_SYNONYMS])];
}

export function matchesHsrAddress(address) {
  return /\bH\.?\s*S\.?\s*R\.?\b/iu.test(address);
}
