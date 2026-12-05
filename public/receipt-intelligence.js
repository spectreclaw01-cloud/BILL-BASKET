(() => {
  'use strict';

  const root = typeof window === 'object' ? window : globalThis;
  const RECEIPT_CATEGORY_HEADER = /^(GROCERY|DAIRY|PRODUC(?:E)?|BAKERY|MEAT|SEAFOOD|FROZEN|PANTRY|HOUSEHOLD|HEALTH|SNACKS?)\s*:?$/i;

  const STORE_PROFILES = Object.freeze([
    {
      id: 'trader-joes',
      name: "Trader Joe's",
      patterns: [/\btrader\s*joe'?s?\b/i, /\btrdr\s*joes?\b/i, /^\s*trad(?:er|ek)(?:\s+joe'?s?)?\s*$/im, /\btj'?s\b/i]
    },
    {
      id: 'whole-foods',
      name: 'Whole Foods Market',
      patterns: [/\bwhole\s*foods?(?:\s*market)?\b/i, /\bwfm\b/i]
    },
    {
      id: 'sprouts',
      name: 'Sprouts Farmers Market',
      patterns: [/\b(?:s)?prouts?(?:\s*farmers?\s*market)?\b/i, /\bsfm\b/i]
    },
    {
      id: 'grocery-outlet',
      name: 'Grocery Outlet',
      patterns: [/\bgrocery\s*outlet\b/i, /\bbargain\s*market\b/i]
    }
  ]);

  // Conservative starter aliases. Household-confirmed aliases take precedence and
  // are the main source of store-specific accuracy over time.
  const STARTER_PRODUCTS = Object.freeze([
    {"name":"BBQ Pork Fried Rice","category":"other","stores":["trader-joes"],"aliases":["FRIED RICE BBQ PORK"]},
    {"name":"Jambalaya","category":"other","stores":["trader-joes"],"aliases":["JAMBALAYA"]},
    {"name":"Brown Beech Mushrooms","category":"other","stores":["trader-joes"],"aliases":["R-MUSHROOMS BROWN BEECH"]},
    {"name":"Holiday Sardine Cat Toy","category":"other","stores":["trader-joes"],"aliases":["HOL SARDINE CAT TOY"]},
    {"name":"Organic Pho Bouillon","category":"other","stores":["trader-joes"],"aliases":["ORG PHO BOUILLON"]},
    {"name":"Ginger Drink Mix","category":"other","stores":["trader-joes"],"aliases":["GINGER DRINK MIX"]},
    {"name":"Extra Virgin Olive Oil Rich Taste","category":"other","stores":["trader-joes"],"aliases":["EVOO RICH TASTE"]},
    {"name":"Ground Lamb","category":"other","stores":["trader-joes"],"aliases":["TF GROUND LAMB"]},
    { name: 'Bananas', category: 'produce', aliases: ['banana', 'bananas', 'org bananas', 'organic bananas', '4011', '94011'] },
    { name: 'Hass Avocado', category: 'produce', aliases: ['hass avocado', 'hass avocados', 'avocado', 'avocados', '4046', '4225'] },
    { name: 'Gala Apples', category: 'produce', aliases: ['gala apple', 'gala apples', '4133'] },
    { name: 'Fuji Apples', category: 'produce', aliases: ['fuji apple', 'fuji apples', '4129'] },
    { name: 'Lemons', category: 'produce', aliases: ['lemon', 'lemons', '4053'] },
    { name: 'Limes', category: 'produce', aliases: ['lime', 'limes', '4048'] },
    { name: 'Cilantro', category: 'produce', aliases: ['cilantro', 'coriander', '4889'] },
    { name: 'Yellow Onions', category: 'produce', aliases: ['yellow onion', 'yellow onions', '4093'] },
    { name: 'Russet Potatoes', category: 'produce', aliases: ['russet potato', 'russet potatoes', 'potato russet'] },
    { name: 'Roma Tomatoes', category: 'produce', aliases: ['roma tomato', 'roma tomatoes', '4087'] },
    { name: 'Baby Spinach', category: 'produce', aliases: ['baby spinach', 'spinach baby', 'organic spinach'] },
    { name: 'Strawberries', category: 'produce', aliases: ['strawberry', 'strawberries', 'strawberries 1 lb'] },
    { name: 'Blueberries', category: 'produce', aliases: ['blueberry', 'blueberries'] },
    { name: 'Whole Milk', category: 'dairy', aliases: ['whole milk', 'milk whole', 'organic whole milk', 'milk organic gallon whol', 'milk organic gallon n whol'] },
    { name: 'Oat Milk', category: 'dairy', aliases: ['oat milk', 'oat beverage', 'oatmilk'] },
    { name: 'Almond Milk', category: 'dairy', aliases: ['almond milk', 'almond beverage', 'almondmilk'] },
    { name: 'Large Eggs', category: 'dairy', aliases: ['large eggs', 'eggs large', 'dozen eggs', '12 ct eggs'] },
    { name: 'Butter', category: 'dairy', aliases: ['butter', 'unsalted butter', 'salted butter'] },
    { name: 'Cheddar Cheese', category: 'dairy', aliases: ['cheddar cheese', 'cheese cheddar', 'sharp cheddar'] },
    { name: 'Greek Yogurt', category: 'dairy', aliases: ['greek yogurt', 'yogurt greek', 'greek yoghurt'] },
    { name: 'Sourdough Bread', category: 'bakery', aliases: ['sourdough bread', 'sourdough loaf', 'bread sourdough'] },
    { name: 'Flour Tortillas', category: 'bakery', aliases: ['flour tortillas', 'tortilla flour', 'tortillas flour'] },
    { name: 'Bagels', category: 'bakery', aliases: ['bagel', 'bagels'] },
    { name: 'Chicken Breast', category: 'meat', aliases: ['chicken breast', 'chkn breast', 'boneless chicken breast'] },
    { name: 'Ground Beef', category: 'meat', aliases: ['ground beef', 'grnd beef', 'beef ground'] },
    { name: 'Atlantic Salmon', category: 'meat', aliases: ['atlantic salmon', 'salmon atl', 'salmon fillet'] },
    { name: 'Bacon', category: 'meat', aliases: ['bacon', 'smoked bacon'] },
    { name: 'Pasta', category: 'pantry', aliases: ['pasta', 'spaghetti', 'penne', 'rigatoni'] },
    { name: 'White Rice', category: 'pantry', aliases: ['white rice', 'rice white', 'jasmine rice'] },
    { name: 'Olive Oil', category: 'pantry', aliases: ['olive oil', 'extra virgin olive oil', 'evoo'] },
    { name: 'Black Beans', category: 'pantry', aliases: ['black beans', 'beans black'] },
    { name: 'Pasta Sauce', category: 'pantry', aliases: ['pasta sauce', 'marinara sauce', 'tomato sauce'] },
    { name: 'Cereal', category: 'pantry', aliases: ['cereal', 'breakfast cereal'] },
    { name: 'Peanut Butter', category: 'pantry', aliases: ['peanut butter', 'pb creamy', 'pb crunchy'] },
    { name: 'Coffee', category: 'coffee', aliases: ['coffee', 'ground coffee', 'whole bean coffee'] },
    { name: 'Tea', category: 'coffee', aliases: ['tea', 'tea bags'] },
    { name: 'Paper Towels', category: 'household', aliases: ['paper towel', 'paper towels', 'ppr towels'] },
    { name: 'Toilet Paper', category: 'household', aliases: ['toilet paper', 'bath tissue', 'tp tissue'] },
    { name: 'Dish Soap', category: 'household', aliases: ['dish soap', 'dish liquid', 'dish detergent'] },
    { name: 'Laundry Detergent', category: 'household', aliases: ['laundry detergent', 'laundry soap', 'detergent laundry'] },
    { name: 'Trash Bags', category: 'household', aliases: ['trash bags', 'garbage bags', 'kitchen bags'] },
    { name: 'Tortilla Chips', category: 'snacks', aliases: ['tortilla chips', 'corn chips'] },
    { name: 'Crackers', category: 'snacks', aliases: ['cracker', 'crackers'] },
    { name: 'Chocolate', category: 'snacks', aliases: ['chocolate', 'dark chocolate', 'milk chocolate'] },
    { name: 'Mandarin Orange Chicken', category: 'meat', stores: ['trader-joes'], aliases: ['mandarin orange chicken', 'mandarin chkn', 'mand orange chicken'] },
    { name: 'Cauliflower Gnocchi', category: 'pantry', stores: ['trader-joes'], aliases: ['cauliflower gnocchi', 'cauli gnocchi'] },
    { name: 'Unexpected Cheddar', category: 'dairy', stores: ['trader-joes'], aliases: ['unexpected cheddar', 'unexp cheddar'] },
    { name: 'Everything but the Bagel Seasoning', category: 'pantry', stores: ['trader-joes'], aliases: ['everything but the bagel', 'ebtb seasoning'] },
    { name: 'Barebells Chocolate Dough', category: 'snacks', stores: ['trader-joes'], aliases: ['barebells chocolate dough', 'barebells chocolate doug'] },
    { name: 'Barebells Creamy Crisp', category: 'snacks', stores: ['trader-joes'], aliases: ['barebells creamy crisp'] },
    { name: 'Barebells Caramel Cashew', category: 'snacks', stores: ['trader-joes'], aliases: ['barebells caramel cashew'] },
    { name: 'Spindrift Orange Mango', category: 'snacks', stores: ['trader-joes'], aliases: ['spindrift orange mango', 't spindrift orange mango 8'] },
    { name: 'Classic Greek Salad', category: 'produce', stores: ['trader-joes'], aliases: ['classic greek salad'] },
    { name: 'Cobb Salad', category: 'produce', stores: ['trader-joes'], aliases: ['cobb salad'] },
    { name: 'Red Bell Pepper', category: 'produce', stores: ['trader-joes'], aliases: ['pepper bell red xl each', 'red bell pepper'] },
    { name: 'Chicken Soup Dumplings', category: 'meat', stores: ['trader-joes'], aliases: ['chicken soup dumplings', 'chkn soup dumpling'] },
    { name: 'Hashbrowns', category: 'pantry', stores: ['trader-joes'], aliases: ['hashbrowns', 'hash brown patties'] },
    { name: 'Chili Lime Rolled Corn Tortilla Chips', category: 'snacks', stores: ['trader-joes'], aliases: ['chili lime rolled corn tortilla chips', 'chili lime rolled chips'] },
    { name: "Joe-Joe's Cookies", category: 'snacks', stores: ['trader-joes'], aliases: ['joe joes cookies', 'joe joes'] },
    { name: 'Speculoos Cookie Butter', category: 'pantry', stores: ['trader-joes'], aliases: ['speculoos cookie butter', 'cookie butter'] },
    { name: 'Organic Brown Rice', category: 'pantry', stores: ['trader-joes'], aliases: ['organic brown rice', 'org brown rice'] },
    { name: 'Frozen Jasmine Rice', category: 'pantry', stores: ['trader-joes'], aliases: ['frozen jasmine rice', 'jasmine rice frozen'] },
    { name: 'Hold the Cone', category: 'snacks', stores: ['trader-joes'], aliases: ['hold the cone', 'hold cone'] },
    { name: 'Dark Chocolate Peanut Butter Cups', category: 'snacks', stores: ['trader-joes'], aliases: ['dark chocolate peanut butter cups', 'dk choc pb cups'] },
    { name: 'Sparkling Mineral Water', category: 'snacks', stores: ['trader-joes'], aliases: ['sparkling mineral water', 'sparkling water'] },
    { name: 'Bottle Deposit', category: 'other', aliases: ['bottle deposit', 't bottle deposit', 'botle deposit', 'bottle deposd', '801tledepusit', 'bottlfdeiusi'] },
    { name: 'Bag Fee', category: 'other', aliases: ['bag fee', 'bag fee.'] },
    { name: '365 Organic Whole Milk', category: 'dairy', stores: ['whole-foods'], aliases: ['365 org whole milk', '365 organic whole milk'] },
    { name: '365 Large Brown Eggs', category: 'dairy', stores: ['whole-foods'], aliases: ['365 lg brown eggs', '365 large brown eggs'] },
    { name: 'Brou Brown Ale', category: 'snacks', stores: ['whole-foods'], aliases: ['brou brown ale', 'brou bruw n ale', 'brou bruwn ale'] },
    { name: "Driscoll's Strawberries", category: 'produce', stores: ['whole-foods'], aliases: ['drscl strawberries', 'driscoll strawberries', 'drscl siramberrtes', 'orscl sirawserries'] },
    { name: 'Organic Large Eggs', category: 'dairy', stores: ['whole-foods'], aliases: ['ovf og lg eggs', 'ovf 06 lg eggs', 'ovf 06 1g eggs'] },
    { name: '365 Whole Milk', category: 'dairy', stores: ['whole-foods'], aliases: ['365 whl mlk', '365 whl hlk', '365 whlmlk'] },
    { name: 'Noosa Honey Yogurt', category: 'dairy', stores: ['whole-foods'], aliases: ['noosa honey yoghurt', 'nousa honey yoghurt', 'noosahuney yoghurt'] },
    { name: '365 Organic Romaine', category: 'produce', stores: ['whole-foods'], aliases: ['365 og romaine bag', '265 og romaine bag', '0g romaine bag', '2650gromainebag'] },
    { name: '365 Salted Corn Chips', category: 'snacks', stores: ['whole-foods'], aliases: ['365 salted corn chips', '365 salted cork chips', '365 saited corh chips'] },
    { name: 'White Baguette', category: 'bakery', stores: ['whole-foods'], aliases: ['white baguette', 'povg white bagtt', 'povg witebagti'] },
    { name: '365 Peanut Butter Balls', category: 'snacks', stores: ['whole-foods'], aliases: ['365 pnbtr balls og', '365pnbtr balls og', 'pnbtr balls'] },
    { name: '365 Jumbo Paper Towels', category: 'household', stores: ['whole-foods'], aliases: ['365 jmbo paper towels', '365 jmbg paper towels', '365jm8o paper tunels'] },
    { name: '365 Chunky Salsa', category: 'pantry', stores: ['whole-foods'], aliases: ['365 chunky salsa', '365 chuiky salsa', '365ciuky salsa'] },
    { name: 'LaCroix Grapefruit', category: 'snacks', stores: ['whole-foods'], aliases: ['lacroix grapefruit', 'lacrx grapefruit', 'lacra grapefruit', 'lacrxgrapefruii'] },
    { name: '85/15 Ground Beef', category: 'meat', stores: ['whole-foods'], aliases: ['pnlnd grnd beef 85/15 1b', 'pnnd grndbeef ss/i5ir', 'ground beef 85/15'] },
    { name: '365 Cage-Free Eggs', category: 'dairy', stores: ['whole-foods'], aliases: ['365 cage free eggs', '365 cf eggs'] },
    { name: '365 Almond Milk', category: 'dairy', stores: ['whole-foods'], aliases: ['365 almond milk', '365 alm milk'] },
    { name: '365 Oat Milk', category: 'dairy', stores: ['whole-foods'], aliases: ['365 oat milk', '365 oatmilk'] },
    { name: '365 Extra Virgin Olive Oil', category: 'pantry', stores: ['whole-foods'], aliases: ['365 extra virgin olive oil', '365 evoo'] },
    { name: '365 Spring Water', category: 'snacks', stores: ['whole-foods'], aliases: ['365 spring water', '365 water'] },
    { name: '365 Organic Baby Spinach', category: 'produce', stores: ['whole-foods'], aliases: ['365 organic baby spinach', '365 org baby spinach'] },
    { name: '365 Organic Frozen Berries', category: 'produce', stores: ['whole-foods'], aliases: ['365 organic frozen berries', '365 org frozen berries'] },
    { name: '365 Organic Pasta Sauce', category: 'pantry', stores: ['whole-foods'], aliases: ['365 organic pasta sauce', '365 org pasta sauce'] },
    { name: 'Sprouts Bulk Almonds', category: 'pantry', stores: ['sprouts'], aliases: ['bulk almonds', 'almonds bulk', 'almonds rw bulk'] },
    { name: 'Sprouts Rotisserie Chicken', category: 'meat', stores: ['sprouts'], aliases: ['rotisserie chicken', 'sprouts rotis chkn', 'rotis chicken'] },
    { name: 'Organic Cannellini Beans', category: 'pantry', stores: ['sprouts'], aliases: ['org cannellini beans', 'organic cannellini beans', 'org canellini beans', 'org canellinni beans'] },
    { name: 'Reduced Sodium Chicken', category: 'meat', stores: ['sprouts'], aliases: ['reduced sodium chick', 'reduced sodium chicken', 'red sodium chick'] },
    { name: 'Super Basic Oatmilk', category: 'dairy', stores: ['sprouts'], aliases: ['super basic oatmilk', 'super basic oat milk', 'super basic oatmllk'] },
    { name: 'Sprouts Organic Whole Milk', category: 'dairy', stores: ['sprouts'], aliases: ['sprouts organic whole milk', 'sfm org whole milk'] },
    { name: 'Sprouts Cage-Free Eggs', category: 'dairy', stores: ['sprouts'], aliases: ['sprouts cage free eggs', 'sfm cage free eggs'] },
    { name: 'Sprouts Almond Milk', category: 'dairy', stores: ['sprouts'], aliases: ['sprouts almond milk', 'sfm almond milk'] },
    { name: 'Sprouts Coconut Water', category: 'snacks', stores: ['sprouts'], aliases: ['sprouts coconut water', 'sfm coconut water'] },
    { name: 'Sprouts Sparkling Water', category: 'snacks', stores: ['sprouts'], aliases: ['sprouts sparkling water', 'sfm sparkling water'] },
    { name: 'Garden Salad', category: 'produce', stores: ['grocery-outlet'], aliases: ['garden salad'] },
    { name: 'Whole Milk Gallon', category: 'dairy', stores: ['grocery-outlet'], aliases: ['whole milk gallon', 'milk whole gallon'] },
    { name: 'Large Eggs Dozen', category: 'dairy', stores: ['grocery-outlet'], aliases: ['large eggs dozen', 'lrg eggs dozen'] },
    { name: 'White Bread', category: 'bakery', stores: ['grocery-outlet'], aliases: ['white bread', 'old home white bread'] },
    { name: 'Broccoli', category: 'produce', stores: ['grocery-outlet'], aliases: ['broccoli', 'broccoli crown'] },
    { name: 'Mango', category: 'produce', stores: ['grocery-outlet'], aliases: ['mango', 'mangos'] },
    { name: 'Canned Tuna', category: 'pantry', stores: ['grocery-outlet'], aliases: ['canned tuna', 'starkist tuna', 'tuna can'] },
    { name: 'Sliced Provolone Cheese', category: 'dairy', stores: ['grocery-outlet'], aliases: ['sliced provolone cheese', 'provolone cheese'] }
  ]);

  function roundMoney(value) {
    return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
  }

  function cleanText(value, max = 240) {
    return String(value || '')
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max);
  }

  function normalizeAlias(value) {
    return cleanText(value)
      .toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/\b(?:organic|org)\b/g, ' org ')
      .replace(/\b(?:ea|each)\b/g, ' ')
      .replace(/\b\d+(?:\.\d+)?\s*(?:fl\s*)?(?:oz|lb|lbs|ct|pk|gal|ml|l)\b/g, ' ')
      .replace(/[^a-z0-9]+/g, ' ')
      .replace(/\b(?:taxable|non-tax|nontax|grocery)\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function identifyStore(merchant, rawText = '') {
    const source = `${merchant || ''}\n${rawText || ''}`;
    return STORE_PROFILES.find((store) => store.patterns.some((pattern) => pattern.test(source))) || null;
  }

  function levenshtein(left, right) {
    if (left === right) return 0;
    if (!left.length) return right.length;
    if (!right.length) return left.length;
    let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
    for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
      const current = [leftIndex];
      for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
        const cost = left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1;
        current[rightIndex] = Math.min(
          current[rightIndex - 1] + 1,
          previous[rightIndex] + 1,
          previous[rightIndex - 1] + cost
        );
      }
      previous = current;
    }
    return previous[right.length];
  }

  function similarity(leftValue, rightValue) {
    const left = normalizeAlias(leftValue);
    const right = normalizeAlias(rightValue);
    if (!left || !right) return 0;
    if (left === right) return 1;
    if (/^\d{4,14}$/.test(left) || /^\d{4,14}$/.test(right)) return 0;
    const leftTokens = new Set(left.split(' '));
    const rightTokens = new Set(right.split(' '));
    const intersection = [...leftTokens].filter((token) => rightTokens.has(token)).length;
    const union = new Set([...leftTokens, ...rightTokens]).size;
    const jaccard = union ? intersection / union : 0;
    const distance = levenshtein(left, right);
    const edit = 1 - distance / Math.max(left.length, right.length);
    const extraLetter = intersection >= 2 && leftTokens.size === rightTokens.size
      && Math.abs(left.length - right.length) === 1 && distance === 1 && !/\d/.test(left + right);
    const subset = intersection === Math.min(leftTokens.size, rightTokens.size) && intersection >= 2 ? 0.94 : 0;
    return Math.max(extraLetter ? 0.91 : 0, subset, jaccard * 0.68 + edit * 0.32);
  }

  function safeProductImage(value) {
    const source = cleanText(value, 500);
    if (/^assets\/products\/[a-z0-9._-]+$/i.test(source)) return source;
    if (/^\/api\/products\/\d{8,14}\/image$/i.test(source)) return source;
    if (/^\/api\/media\/product-[a-z0-9-]{8,100}$/i.test(source)) return source;
    return '';
  }

  function normalizeProductLibrary(entries) {
    if (!Array.isArray(entries)) return [];
    const seen = new Set();
    return entries.slice(0, 1000).map((entry, index) => {
      const canonicalName = cleanText(entry?.canonicalName || entry?.name, 120);
      const merchant = cleanText(entry?.merchant, 120);
      const storeId = cleanText(entry?.storeId, 40);
      const key = `${storeId || normalizeAlias(merchant)}|${normalizeAlias(canonicalName)}`;
      if (!canonicalName || seen.has(key)) return null;
      seen.add(key);
      const aliases = [...new Set([
        canonicalName,
        ...(Array.isArray(entry?.aliases) ? entry.aliases : [])
      ].map((alias) => cleanText(alias, 120)).filter(Boolean))].slice(0, 24);
      const barcode = /^\d{8,14}$/.test(String(entry?.barcode || '')) ? String(entry.barcode) : '';
      return {
        id: cleanText(entry?.id, 80) || `product-${index + 1}`,
        canonicalName,
        aliases,
        merchant,
        storeId,
        category: cleanText(entry?.category, 32) || 'other',
        barcode,
        image: safeProductImage(entry?.image),
        lastPrice: roundMoney(Math.max(0, Number(entry?.lastPrice) || 0)),
        timesConfirmed: Math.max(1, Math.min(100000, Number(entry?.timesConfirmed) || 1)),
        lastSeen: /^\d{4}-\d{2}-\d{2}$/.test(String(entry?.lastSeen || '')) ? entry.lastSeen : ''
      };
    }).filter(Boolean);
  }

  function candidateProducts(productLibrary, storeId) {
    const learned = normalizeProductLibrary(productLibrary).map((entry) => ({
      ...entry,
      name: entry.canonicalName,
      source: 'household',
      stores: entry.storeId ? [entry.storeId] : []
    }));
    const starter = STARTER_PRODUCTS.map((entry, index) => ({
      ...entry,
      id: `starter-${index + 1}`,
      source: 'starter'
    }));
    return [...learned, ...starter].filter((entry) => (
      !entry.stores?.length || !storeId || entry.stores.includes(storeId)
    ));
  }

  function matchProduct(rawName, merchant, productLibrary = []) {
    const normalizedRaw = normalizeAlias(rawName);
    if (!normalizedRaw) return null;
    const store = identifyStore(merchant);
    let best = null;
    for (const product of candidateProducts(productLibrary, store?.id || '')) {
      let productScore = 0;
      let matchedAlias = '';
      for (const alias of product.aliases || []) {
        const normalizedAlias = normalizeAlias(alias);
        let score = similarity(normalizedRaw, normalizedAlias);
        if (/^\d{4,14}$/.test(normalizedAlias) && normalizedRaw.split(' ').includes(normalizedAlias)) score = 1;
        if (score > productScore) {
          productScore = score;
          matchedAlias = alias;
        }
      }
      if (product.source === 'household' && product.storeId && product.storeId === store?.id) productScore += 0.025;
      if (product.source === 'household' && product.merchant && normalizeAlias(product.merchant) === normalizeAlias(merchant)) productScore += 0.025;
      productScore = Math.min(1, productScore);
      if (!best || productScore > best.score) best = { product, score: productScore, matchedAlias, store };
    }
    const threshold = best?.product?.source === 'household' ? 0.78 : 0.86;
    return best && best.score >= threshold ? best : null;
  }

  function nameNeedsAction(name) {
    const source = cleanText(name);
    const normalized = normalizeAlias(source);
    if (!normalized || normalized.length < 3) return true;
    if (/^(?:item|product|grocery|unknown|receipt charge|scanned item|misc)$/i.test(source)) return true;
    const letters = (source.match(/[a-z]/gi) || []).length;
    const odd = (source.match(/[^a-z0-9\s'&().-]/gi) || []).length;
    if (letters < 5 || odd > 2) return true;
    if (/\b(?:total|subtotal|tax|cash|visa|debit|credit|change|balance|payment|due)\b/i.test(source)) return true;
    return false;
  }

  function ocrPriceMatches(value) {
    const source = String(value || '')
      .replace(/(\d)[fF]{1,2}(\d{2})/g, '$1.$2')
      .replace(/(\d)[.,]\s+(\d{2})(?!\d)/g, '$1.$2')
      // Grocery receipts often append a one-character tax flag to a price.
      // OCR commonly turns that flag into I, l, or 1 (for example $10.991).
      .replace(/((?:USD|EUR|GBP)?\s*[$€£]?\s*\d{1,5}[.,]\d{2})[iIl1](?=\s|$)/gi, '$1');
    const matches = [];
    const pattern = /(?:USD|EUR|GBP)?\s*[$€£]?\s*(\d{1,5})[.,](\d{2})(?!\d)/gi;
    let match;
    while ((match = pattern.exec(source)) !== null) {
      const amount = Number(`${match[1]}.${match[2]}`);
      if (Number.isFinite(amount) && amount > 0 && amount < 100000) {
        matches.push({ amount: roundMoney(amount), index: match.index, length: match[0].length });
      }
    }
    return matches;
  }

  function cleanOcrItemName(value) {
    return String(value || '')
      .replace(/^[^\p{L}\d]+/u, '')
      .replace(/[|:;]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function parseOcrLineItems(text, options = {}) {
    const rawLines = String(text || '')
      .split(/\r?\n/)
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    const lines = [];
    for (let index = 0; index < rawLines.length; index += 1) {
      const line = rawLines[index];
      const nextLine = rawLines[index + 1] || '';
      if (/^[$€£]?\s*\d{1,5}[.,]$/.test(line) && /^\d{2}$/.test(nextLine)) {
        lines.push(`${line}${nextLine}`);
        index += 1;
      } else {
        lines.push(line);
      }
    }
    const total = roundMoney(Math.max(0, Number(options.total) || 0));
    const confidence = Math.max(0, Math.min(100, Number(options.confidence) || 91));
    const dedupeRepeatedLines = Boolean(options.dedupeRepeatedLines);
    const totalPattern = /\b(grand\s+[tliyf]otal|[tliyf]otal|amount\s+due|balance\s+(?:due|to\s+pay)|(?:ba|e[.]?)?lance\s+due|summe|gesamt|zu\s+zahlen|endbetrag|totaal|te\s+betalen|montant|totale|suma|importe)\b/i;
    const itemSkipPattern = /\b(subtota[l1i]|sub\s+total|sub-total|net\s*sales?|grand\s+[tliyf]otal|[tliyf]otal|summe|gesamt|zu\s+zahlen|endbetrag|totaal|te\s+betalen|montant|totale|suma|importe|tax|vat|mwst|visa|mastercard|amex|discover|cash|change|balance|due|amount\s+due|credit|debit|paid|savings|discount|member|items?\s+sold|sold\s+items?|approval|auth|phone|telephone|store\s*#|transaction|thank you|pin|ref#?|reference|issuer|purchase|card|seq|tid|mid|aid|tvr|tsi|arc|iad)\b/i;
    const nonItemPattern = /\b(cashier|operator|register|terminal|merchant\s*id|invoice|receipt|customer\s+copy|address|street|avenue|road|highway|tel|www\.|\.com|date|time)\b/i;
    const paymentHeader = /^\s*(?:CREDIT|DEBIT|CASH|PAYMENT|APPROVED|VISA|MASTERCARD|AMEX|QTY|QUANTITY|UNIT\s+PRICE)\b/i;
    const promotionalLine = /f[o0]r\s*[$€£]?\s*\d{1,5}[.,]\d{2}/i;
    const totalCompanionIndexes = new Set();

    const priceOnly = (line, entry) => {
      const remainder = `${line.slice(0, entry.index)} ${line.slice(entry.index + entry.length)}`
        // Ignore a trailing taxable/non-taxable marker. OCR often renders the
        // receipt's T/F/I glyph as the digit 1.
        .replace(/[$€£()\s:=-]/g, '')
        .replace(/^[fFtTiIlL1]$/, '');
      return !remainder;
    };

    for (let index = 0; index < lines.length; index += 1) {
      if (!totalPattern.test(lines[index]) || ocrPriceMatches(lines[index]).length) continue;
      const nextAmounts = ocrPriceMatches(lines[index + 1] || '');
      if (nextAmounts.length === 1 && priceOnly(lines[index + 1], nextAmounts[0])) {
        totalCompanionIndexes.add(index + 1);
      }
    }

    const items = [];
    const unpricedCandidates = [];
    const seen = new Set();
    const addItem = (name, price, quantity = 1) => {
      const rawName = cleanOcrItemName(name)
        .replace(/^\d{4,}\s+/, '')
        .replace(/^\d+(?:[.,]\d+)?\s*[xX@]\s*/, '')
        .replace(/(?:\s+(?:USD|EUR|GBP)?\s*[$€£]?\s*\d{1,5}[.,]\d{2})+\s*$/gi, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
      if (rawName.length < 2 || rawName.length > 90 || /^\d[\d\s.,-]*$/.test(rawName) || itemSkipPattern.test(rawName)) return;
      const key = `${normalizeAlias(rawName)}|${roundMoney(price)}|${Number(quantity) || 1}`;
      if (!normalizeAlias(rawName) || (dedupeRepeatedLines && seen.has(key)) || items.length >= 500) return;
      if (dedupeRepeatedLines) seen.add(key);
      items.push({ rawName, price: roundMoney(price), qty: Math.max(0.01, Number(quantity) || 1), confidence });
    };

    let pendingName = '';
    let pendingPrice = 0;
    let sawPricedItem = false;
    let reachedPaymentSection = false;
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      const cleaned = cleanOcrItemName(line);
      if (RECEIPT_CATEGORY_HEADER.test(cleaned)) {
        pendingName = '';
        pendingPrice = 0;
        continue;
      }
      if (totalPattern.test(cleaned) || paymentHeader.test(cleaned) || /^\s*F?['’]?AY\b/i.test(cleaned)) {
        pendingName = '';
        pendingPrice = 0;
        if (sawPricedItem) reachedPaymentSection = true;
        continue;
      }
      if (reachedPaymentSection || itemSkipPattern.test(cleaned) || nonItemPattern.test(cleaned) || /\b\d{1,2}:\d{2}\b/.test(cleaned) || /\b\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}\b/.test(cleaned)) {
        pendingName = '';
        pendingPrice = 0;
        continue;
      }

      const previousItem = items.at(-1);
      if (previousItem) {
        const weightedDetail = cleaned.match(/^(\d{1,3}(?:[.,]\d+)?)\s*(?:lb|lbs|1b)\s*@?\s*[$€£]?\s*(\d{1,5})[.,](\d{2})\b/i);
        if (weightedDetail) {
          const quantity = Number(weightedDetail[1].replace(',', '.')) || 0;
          const unitPrice = Number(`${weightedDetail[2]}.${weightedDetail[3]}`);
          if (quantity > 0 && Math.abs(roundMoney(quantity * unitPrice) - previousItem.price) <= 0.03) {
            previousItem.qty = quantity;
            continue;
          }
        }

        const multiBuyDetail = cleaned.match(/^(\d{1,2})\s*[@0]\s*(\d{1,2})\s*f[o0]r\s*[$€£]?\s*(\d{1,5})[.,](\d{2})\b/i);
        if (multiBuyDetail) {
          const quantity = Number(multiBuyDetail[1]) || 0;
          const dealQuantity = Number(multiBuyDetail[2]) || 0;
          const dealPrice = Number(`${multiBuyDetail[3]}.${multiBuyDetail[4]}`);
          const unitPrice = dealQuantity ? dealPrice / dealQuantity : 0;
          if (quantity > 0 && unitPrice > 0 && Math.abs(roundMoney(quantity * unitPrice) - previousItem.price) <= 0.03) {
            previousItem.qty = quantity;
            continue;
          }
        }

        const simpleQuantityDetail = cleaned.match(/^(\d{1,3})\s+[$€£]?\s*(\d{1,5})[.,](\d{2})(?:\s*[fFtT])?$/i);
        if (simpleQuantityDetail) {
          const quantity = Number(simpleQuantityDetail[1]) || 0;
          const unitPrice = Number(`${simpleQuantityDetail[2]}.${simpleQuantityDetail[3]}`);
          if (quantity > 1 && Math.abs(roundMoney(quantity * unitPrice) - previousItem.price) <= 0.03) {
            previousItem.qty = quantity;
            continue;
          }
        }
      }
      if (/^\d+\s*@\s*\d+\s+f[o0]r\b/i.test(cleaned) || promotionalLine.test(cleaned)) continue;

      const quantityDetail = cleaned.match(/^(\d{1,3}(?:[.,]\d+)?)\s*@?\s*[$€£]\s*(\d{1,5})[.,](\d{2})\b/i);
      if (quantityDetail && items.length) {
        const quantity = Number(quantityDetail[1].replace(',', '.')) || 0;
        const unitPrice = Number(`${quantityDetail[2]}.${quantityDetail[3]}`);
        const previousItem = items.at(-1);
        if (quantity > 1 && Math.abs(roundMoney(quantity * unitPrice) - previousItem.price) <= 0.02) {
          previousItem.qty = quantity;
          continue;
        }
      }

      const amounts = ocrPriceMatches(line);
      if (amounts.length) {
        const lastAmount = amounts.at(-1);
        if (totalCompanionIndexes.has(index)) {
          pendingName = '';
          pendingPrice = 0;
          continue;
        }
        let name = cleanOcrItemName(line.slice(0, lastAmount.index))
          .replace(/(?:\s+(?:USD|EUR|GBP)?\s*[$€£]?\s*\d{1,5}[.,]\d{2})+\s*$/gi, '')
          .trim();
        let quantity = 1;
        let linePrice = lastAmount.amount;
        const quantityMatch = name.match(/^(\d{1,2}(?:[.,]\d+)?)\s*[xX]\s*(.+)$/);
        if (quantityMatch) {
          quantity = Number(quantityMatch[1].replace(',', '.')) || 1;
          name = quantityMatch[2];
        } else if (/^\d{1,2}\s+[A-Za-z]/.test(name) && amounts.length > 1) {
          const leadingQuantity = name.match(/^(\d{1,2})\s+(.+)$/);
          if (leadingQuantity) {
            quantity = Number(leadingQuantity[1]) || 1;
            name = leadingQuantity[2];
          }
        } else {
          const trailingQuantity = name.match(/^(.+?[A-Za-z])\s+(\d{1,2})$/);
          if (trailingQuantity) {
            const candidateQuantity = Number(trailingQuantity[2]) || 1;
            if (candidateQuantity > 1 && total && Math.abs(lastAmount.amount * candidateQuantity - total) <= 0.02) {
              quantity = candidateQuantity;
              name = trailingQuantity[1];
              linePrice = total;
            }
          }
        }
        if ((!name || /^[$€£\d.,\s@xX-]+$/.test(name)) && pendingName) name = pendingName;
        if (!name && priceOnly(line, lastAmount)) {
          pendingPrice = linePrice;
          continue;
        }
        if (quantity === 1) {
          const pendingQuantity = name.match(/^(.+?[A-Za-z])\s+(\d{1,2})$/);
          if (pendingQuantity) {
            const candidateQuantity = Number(pendingQuantity[2]) || 1;
            if (candidateQuantity > 1 && total && Math.abs(linePrice * candidateQuantity - total) <= 0.02) {
              quantity = candidateQuantity;
              name = pendingQuantity[1];
              linePrice = total;
            }
          }
        }
        if (name) {
          addItem(name, linePrice, quantity);
          sawPricedItem = true;
        }
        pendingName = '';
        pendingPrice = 0;
        continue;
      }

      if (/[a-z]/i.test(cleaned) && cleaned.length >= 3 && cleaned.length <= 90 && !/^\W+$/.test(cleaned)) {
        if (pendingPrice) {
          addItem(cleaned, pendingPrice);
          sawPricedItem = true;
          pendingPrice = 0;
          pendingName = '';
          continue;
        }
        if (pendingName && sawPricedItem && pendingName !== cleaned) {
          const combinedName = `${pendingName} ${cleaned}`.replace(/\s+/g, ' ').trim();
          const fragmentLike = (value) => {
            const tokens = normalizeAlias(value).split(' ').filter(Boolean);
            const letters = (String(value).match(/[a-z]/gi) || []).length;
            return tokens.length <= 2 && letters <= 16;
          };
          if (combinedName.length <= 90 && (fragmentLike(pendingName) || fragmentLike(cleaned))) {
            pendingName = combinedName;
            continue;
          }
          unpricedCandidates.push(pendingName);
        }
        pendingName = cleaned;
      }
    }
    if (pendingName && sawPricedItem) unpricedCandidates.push(pendingName);

    return {
      items,
      unpricedCandidates: [...new Set(unpricedCandidates)].slice(0, 20)
    };
  }

  function retainItemsWithUncertainTotal(parsed, candidates) {
    if (!parsed?.items?.length) return parsed;
    const totals = candidates
      .filter((candidate) => candidate?.items?.length && Number(candidate.total) > 0)
      .map((candidate) => Math.round(Number(candidate.total) * 100));
    if (totals.length < 2 || Math.max(...totals) - Math.min(...totals) <= 2) return parsed;
    return { ...parsed, total: 0, subtotal: 0, tax: 0, totalConflict: true };
  }

  function reconcileReceipt(parsed, options = {}) {
    const createId = typeof options.createId === 'function'
      ? options.createId
      : (() => `item-inferred-${Math.random().toString(16).slice(2)}`);
    const imageForName = typeof options.imageForName === 'function' ? options.imageForName : (() => '');
    const items = Array.isArray(parsed?.items) ? parsed.items.map((item) => ({ ...item })) : [];
    const total = roundMoney(Math.max(0, Number(parsed?.total) || 0));
    const printedSubtotal = roundMoney(Math.max(0, Number(parsed?.subtotal) || 0));
    const printedTax = roundMoney(Math.max(0, Number(parsed?.tax) || 0));
    const itemsTotal = roundMoney(items.reduce((sum, item) => sum + (Number(item.price) || 0), 0));
    const expectedSubtotal = printedSubtotal || (printedTax && total > printedTax ? roundMoney(total - printedTax) : 0);
    const unpricedCandidates = [...new Set((parsed?.unpricedCandidates || []).map((name) => cleanText(name, 90)).filter((name) => !nameNeedsAction(name)))];
    let difference = 0;
    let status = 'balanced';
    let message = 'Items and printed totals reconcile.';
    let needsAction = false;

    if (parsed?.totalConflict && items.length) {
      status = 'ocr-total-conflict';
      needsAction = true;
      message = 'Scan passes detected different totals. Check the printed total against the detected items.';
    } else if (total && printedSubtotal && Math.round((printedSubtotal + printedTax) * 100) !== Math.round(total * 100)) {
      status = 'conflict';
      needsAction = true;
      difference = roundMoney(total - printedSubtotal - printedTax);
      message = 'Printed subtotal and tax do not equal the printed total. Verify all three amounts.';
    } else if (expectedSubtotal && total) {
      difference = roundMoney(expectedSubtotal - itemsTotal);
      if (difference > 0) {
        const inferredName = unpricedCandidates.length === 1 ? unpricedCandidates[0] : 'Unidentified receipt item';
        items.push({
          id: createId(),
          name: inferredName,
          rawName: inferredName,
          price: difference,
          qty: 1,
          category: 'other',
          image: imageForName(inferredName),
          assignedTo: '',
          confirmed: false,
          confidence: 0,
          source: 'arithmetic',
          recognitionMethod: 'arithmetic',
          matchScore: 1,
          inferredPrice: true,
          needsAction: true,
          reviewReason: `The printed subtotal is ${difference.toFixed(2)} higher than the readable item lines. Confirm this missing name and price.`
        });
        status = 'inferred';
        needsAction = true;
        message = `A missing ${difference.toFixed(2)} line was inferred from the printed subtotal and needs confirmation.`;
      } else if (difference < 0) {
        status = 'conflict';
        needsAction = true;
        message = `Readable items exceed the printed subtotal by ${Math.abs(difference).toFixed(2)}. Check duplicated or misread prices.`;
      }
    } else if (total) {
      difference = roundMoney(total - itemsTotal);
      const coverage = itemsTotal / total;
      if (difference < 0) {
        status = 'conflict';
        needsAction = true;
        message = `Readable items exceed the receipt total by ${Math.abs(difference).toFixed(2)}. Check duplicated or misread prices.`;
      } else if (coverage < 0.65) {
        status = 'incomplete';
        needsAction = true;
        message = `Readable items explain only ${Math.round(coverage * 100)}% of the receipt total. Add or correct the missing lines.`;
      } else if (difference > Math.max(3, total * 0.12)) {
        status = 'incomplete';
        needsAction = true;
        message = `${difference.toFixed(2)} of the total is not explained by readable item lines, tax, or a printed subtotal. Review the missing lines.`;
      } else if (difference > 0) {
        status = 'incomplete';
        needsAction = true;
        message = `${difference.toFixed(2)} remains for tax, deposits, discounts, or fees; verify it against the photo.`;
      }
    } else if (items.length) {
      status = 'no-total';
      needsAction = true;
      message = 'The receipt total was not readable. Confirm or enter the total before finalizing.';
    } else {
      status = 'empty';
      needsAction = true;
      message = 'No reliable item lines were found.';
    }

    return {
      ...parsed,
      items,
      reconciliation: {
        status,
        needsAction,
        itemsTotal,
        total,
        subtotal: printedSubtotal,
        tax: printedTax,
        difference,
        message
      }
    };
  }

  function enrichReceipt(parsed, options = {}) {
    const merchant = cleanText(parsed?.merchant, 120) || 'Scanned receipt';
    const store = identifyStore(merchant, options.rawText || '');
    const imageForName = typeof options.imageForName === 'function' ? options.imageForName : (() => '');
    const productLibrary = options.productLibrary || [];
    const enrichedItems = (Array.isArray(parsed?.items) ? parsed.items : []).map((item) => {
      const rawName = cleanText(item.rawName || item.name, 120);
      const match = matchProduct(rawName, merchant, productLibrary);
      const confidence = Math.max(0, Math.min(100, Number(item.confidence) || 0));
      if (match) {
        const exactHouseholdMatch = match.product.source === 'household' && match.score >= 0.9;
        const needsAction = !exactHouseholdMatch && match.score < 0.93;
        const canonicalName = match.product.name;
        return {
          ...item,
          name: canonicalName,
          rawName,
          category: match.product.category || item.category || 'other',
          barcode: match.product.barcode || item.barcode || '',
          image: match.product.image || imageForName(canonicalName),
          recognitionMethod: match.product.source,
          matchScore: Math.round(match.score * 100) / 100,
          needsAction,
          reviewReason: needsAction ? `Possible ${canonicalName} match (${Math.round(match.score * 100)}%). Confirm the item.` : ''
        };
      }
      const suspicious = nameNeedsAction(rawName);
      // For supported grocery stores, a readable OCR line is still only a
      // hypothesis until it matches the starter/household catalog. Confirming
      // it teaches the shared household library for future receipts.
      const unmatchedKnownStore = Boolean(store);
      const needsAction = suspicious || !Number(item.price) || confidence < 78 || unmatchedKnownStore;
      return {
        ...item,
        rawName,
        recognitionMethod: 'ocr',
        matchScore: confidence / 100,
        needsAction,
        reviewReason: suspicious
          ? 'The product name is not clear enough. Edit or confirm it.'
          : !Number(item.price)
            ? 'The line price is missing. Enter or confirm it.'
            : confidence < 78
              ? `Low OCR confidence (${Math.round(confidence)}%). Check the name and price.`
              : unmatchedKnownStore
                ? `No exact ${store.name} or household match yet. Confirm the name and price; Bill Basket will remember it.`
                : ''
      };
    });
    return reconcileReceipt({
      ...parsed,
      merchant: store?.name || merchant,
      storeId: store?.id || '',
      items: enrichedItems
    }, options);
  }

  function learnProduct(library, context) {
    const merchant = cleanText(context?.merchant, 120);
    const store = identifyStore(merchant);
    const item = context?.item || {};
    const canonicalName = cleanText(item.name, 120);
    if (!canonicalName || nameNeedsAction(canonicalName) || !Number(item.price)) return normalizeProductLibrary(library);
    const alias = cleanText(item.rawName || item.name, 120);
    const normalized = normalizeProductLibrary(library);
    const identity = `${store?.id || normalizeAlias(merchant)}|${normalizeAlias(canonicalName)}`;
    const existing = normalized.find((entry) => `${entry.storeId || normalizeAlias(entry.merchant)}|${normalizeAlias(entry.canonicalName)}` === identity);
    const barcode = /^\d{8,14}$/.test(String(item.barcode || '')) ? String(item.barcode) : '';
    const image = safeProductImage(item.image);
    if (existing) {
      existing.aliases = [...new Set([...existing.aliases, alias, canonicalName].filter(Boolean))].slice(0, 24);
      existing.category = cleanText(item.category, 32) || existing.category;
      existing.barcode = barcode || existing.barcode;
      existing.image = image || existing.image;
      existing.lastPrice = roundMoney(item.price);
      existing.timesConfirmed = Math.min(100000, existing.timesConfirmed + 1);
      existing.lastSeen = /^\d{4}-\d{2}-\d{2}$/.test(String(context?.date || '')) ? context.date : existing.lastSeen;
      return normalized;
    }
    return normalizeProductLibrary([...normalized, {
      id: cleanText(context?.id, 80) || `product-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      canonicalName,
      aliases: [canonicalName, alias].filter(Boolean),
      merchant,
      storeId: store?.id || '',
      category: cleanText(item.category, 32) || 'other',
      barcode,
      image,
      lastPrice: roundMoney(item.price),
      timesConfirmed: 1,
      lastSeen: /^\d{4}-\d{2}-\d{2}$/.test(String(context?.date || '')) ? context.date : ''
    }]);
  }

  function receiptTextFromBoxes(items) {
    const boxes = items.filter((item) => item.text?.trim()).map(({ text, poly }) => {
      if (!poly?.length || !poly.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y))) return { text };
      const xs = poly.map(([x]) => x);
      const ys = poly.map(([, y]) => y);
      const top = Math.min(...ys);
      const bottom = Math.max(...ys);
      return { text, left: Math.min(...xs), right: Math.max(...xs), center: (top + bottom) / 2, height: bottom - top };
    });
    if (boxes.some((box) => !box.height)) return boxes.map((box) => box.text).join('\n');

    const rows = [];
    for (const box of boxes.sort((left, right) => left.left - right.left || left.center - right.center)) {
      // Anchor on the description column and attach the closest compatible
      // fragment. A section heading should always stay on its own row.
      let nearest = null;
      let distance = Infinity;
      if (!RECEIPT_CATEGORY_HEADER.test(box.text.trim())) {
        for (const row of rows) {
          const gap = Math.abs(box.center - row.anchor.center);
          const previous = row.parts.at(-1);
          const allowedOverlap = Math.min(previous.right - previous.left, box.right - box.left) * 0.2;
          if (row.category || gap >= distance || gap > Math.min(box.height, row.anchor.height) * 0.7
            || box.left < previous.right - allowedOverlap) continue;
          nearest = row;
          distance = gap;
        }
      }
      if (nearest) nearest.parts.push(box);
      else rows.push({ anchor: box, parts: [box], category: RECEIPT_CATEGORY_HEADER.test(box.text.trim()) });
    }
    return rows.sort((left, right) => left.anchor.center - right.anchor.center || left.anchor.left - right.anchor.left)
      .map(({ parts }) => parts.map((box) => box.text).join(' ')).join('\n');
  }

  function longestPaperRun(counts, minimum) {
    let best = null;
    let start = 0;
    for (let index = 0; index <= counts.length; index += 1) {
      if (counts[index] > minimum) continue;
      if (index > start && (!best || index - start > best.end - best.start + 1)) {
        best = { start, end: index - 1 };
      }
      start = index + 1;
    }
    return best;
  }

  function paperBounds(mask, width, height) {
    const columnCounts = new Uint32Array(width);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) columnCounts[x] += mask[y * width + x];
    }
    const horizontalRun = longestPaperRun(columnCounts, height * 0.35);
    if (!horizontalRun) return null;
    const span = horizontalRun.end - horizontalRun.start + 1;
    if (span < width * 0.12) return null;
    const rowCounts = new Uint32Array(height);
    for (let y = 0; y < height; y += 1) {
      for (let x = horizontalRun.start; x <= horizontalRun.end; x += 1) {
        rowCounts[y] += mask[y * width + x];
      }
    }
    const verticalRun = longestPaperRun(rowCounts, span * 0.2);
    if (!verticalRun || verticalRun.end - verticalRun.start + 1 < height * 0.15) return null;
    return { horizontalRun, verticalRun };
  }

  function findReceiptPhotoBounds(pixels, width, height) {
    const brightPaper = new Uint8Array(width * height);
    const shadedPaper = new Uint8Array(brightPaper.length);
    for (let pixel = 0; pixel < brightPaper.length; pixel += 1) {
      const index = pixel * 4;
      const red = pixels[index];
      const green = pixels[index + 1];
      const blue = pixels[index + 2];
      const brightness = (red + green + blue) / 3;
      const chroma = Math.max(red, green, blue) - Math.min(red, green, blue);
      brightPaper[pixel] = brightness > 130 && chroma < 28;
      shadedPaper[pixel] = brightness > 100 && chroma < 50;
    }
    const bright = paperBounds(brightPaper, width, height);
    const shaded = paperBounds(shadedPaper, width, height);
    if (!shaded) return bright;

    // Prefer a wider sheet only when the softer color limits recover the
    // bright region without expanding into most of the photo background.
    const shadedWidth = shaded.horizontalRun.end - shaded.horizontalRun.start + 1;
    if (shadedWidth > width * 0.9) return bright;
    if (!bright) return { ...shaded, shaded: true };
    const brightWidth = bright.horizontalRun.end - bright.horizontalRun.start + 1;
    const margin = height * 0.05;
    if (shadedWidth >= brightWidth * 1.25
      && shaded.horizontalRun.start <= bright.horizontalRun.start
      && shaded.horizontalRun.end >= bright.horizontalRun.end
      && shaded.verticalRun.start <= bright.verticalRun.start + margin
      && shaded.verticalRun.end >= bright.verticalRun.end - margin) {
      return { ...shaded, shaded: true };
    }
    return bright;
  }

  root.BillBasketReceiptIntelligence = Object.freeze({
    STORE_PROFILES,
    STARTER_PRODUCTS,
    enrichReceipt,
    findReceiptPhotoBounds,
    identifyStore,
    learnProduct,
    matchProduct,
    nameNeedsAction,
    normalizeAlias,
    normalizeProductLibrary,
    parseOcrLineItems,
    receiptTextFromBoxes,
    reconcileReceipt,
    retainItemsWithUncertainTotal,
    similarity
  });
})();
