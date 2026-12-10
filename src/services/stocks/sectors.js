/**
 * One sector list used everywhere on the Stocks card (companies, trades,
 * bulk import, the Sectors tab). Anything not sure goes to "Other".
 */
export const OTHER = 'Other';

export const SECTORS = [
  'Banking & Finance',
  'IT & Technology',
  'Pharma & Healthcare',
  'Power & Renewable Energy',
  'Oil, Gas & Fuels',
  'Metals & Mining',
  'Automobile & Auto Parts',
  'FMCG & Consumer',
  'Capital Goods & Engineering',
  'Defence & Aerospace',
  'Infrastructure & Construction',
  'Cement & Building Materials',
  'Chemicals',
  'Telecom',
  'Media & Entertainment',
  'Gems & Jewellery',
  'Travel, Transport & Logistics',
  'Hotels & Hospitality',
  'Real Estate',
  'Textiles',
  'ETFs & Funds',
  OTHER,
];

/** A saved sector, normalised to the list ("" / unknown → Other). */
export const sectorOf = s => (SECTORS.includes(s) ? s : OTHER);

// Yahoo industry / sector keywords → our sector. First match wins.
const RULES = [
  [/etf|fund|bees/i, 'ETFs & Funds'],
  [/defen[cs]e|aerospace|shipbuild/i, 'Defence & Aerospace'],
  [
    /bank|financ|insurance|capital markets|credit|asset management|brokerage|exchange/i,
    'Banking & Finance',
  ],
  [
    /software|information technology|it services|internet|semiconductor|computer|electronic components|technology/i,
    'IT & Technology',
  ],
  [/pharma|drug|biotech|medical|health|diagnostic|hospital/i, 'Pharma & Healthcare'],
  [/solar|renewable|utilities|power|electric util/i, 'Power & Renewable Energy'],
  [/oil|gas|petrol|refin|coal|fuel/i, 'Oil, Gas & Fuels'],
  [/steel|alumin|metal|mining|iron|copper|zinc|gold|silver|basic materials/i, 'Metals & Mining'],
  [/auto|vehicle|tyre|tire|motorcycle/i, 'Automobile & Auto Parts'],
  [/cement|building materials|building products/i, 'Cement & Building Materials'],
  [/chemical|fertili|agricultural inputs/i, 'Chemicals'],
  [/telecom|communication services/i, 'Telecom'],
  [/media|entertainment|broadcast|music|publishing|advertising/i, 'Media & Entertainment'],
  [/jewel|luxury goods/i, 'Gems & Jewellery'],
  [/hotel|resort|lodging|restaurant|leisure/i, 'Hotels & Hospitality'],
  [
    /airline|railroad|rail|travel|logistics|transport|marine|shipping|trucking|airport|ports?\b/i,
    'Travel, Transport & Logistics',
  ],
  [/real estate|reit|property/i, 'Real Estate'],
  [/textile|apparel|garment/i, 'Textiles'],
  [
    /construction|engineering & construction|infrastructure|water/i,
    'Infrastructure & Construction',
  ],
  [
    /industrial|machinery|electrical equipment|capital goods|engineering/i,
    'Capital Goods & Engineering',
  ],
  [
    /consumer|food|beverage|tobacco|household|personal products|retail|packaged/i,
    'FMCG & Consumer',
  ],
];

/** Map Yahoo's sector/industry (and the name as a hint) onto our list. */
export function mapSector({ sector = '', industry = '', name = '' } = {}) {
  // Industry is the most specific, then Yahoo's broad sector, then the name.
  for (const text of [industry, sector, name]) {
    if (text) for (const [re, s] of RULES) if (re.test(text)) return s;
  }
  return OTHER;
}
