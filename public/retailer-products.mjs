const sproutsImageBase = 'https://d2lnr5mha7bycj.cloudfront.net/product-image/file/';
const sproutsShop = 'https://shop.sprouts.com/store/sprouts/products/';

const products = [
  {
    retailer: 'sprouts',
    barcode: '00190646631529',
    name: 'Oatly Super Basic Oatmilk',
    category: 'dairy',
    aliases: ['Super Basic Oatmilk', 'Super Basic Oat Milk', 'Oatly Super Basic Oatmilk'],
    imageUrl: sproutsImageBase + 'large_a43ab7d6-654d-4002-bea9-7c0f55aae32a.png',
    listing: sproutsShop + '37698498-oatly-oatmilk-oatly-super-basc',
  },
  {
    retailer: 'sprouts',
    barcode: '00646670538278',
    name: 'Sprouts Organic Low Sodium Cannellini Beans',
    category: 'pantry',
    aliases: ['Organic Cannellini Beans', 'Org Canellinni Beans', 'Sprouts Organic Low Sodium Cannellini Beans'],
    imageUrl: sproutsImageBase + 'large_dd0f7a87-8284-4c8e-9c8e-3763aee7362a.png',
    listing: sproutsShop + '111028287-sprouts-organic-low-sodium-cannellini-beans-15-5-oz',
  },
  {
    retailer: 'sprouts',
    barcode: '00098308227717',
    name: 'Better Than Bouillon Reduced Sodium Chicken Base',
    category: 'pantry',
    aliases: ['Reduced Sodium Chick', 'Reduced Sodium Chicken', 'Better Than Bouillon Reduced Sodium Chicken Base'],
    imageUrl: sproutsImageBase + 'large_52284df7-ce05-431b-94df-e284e517b1cf.png',
    listing: sproutsShop + '56572-better-than-bouillon-roasted-chicken-base-reduced-sodium-8-oz',
  },
];

/** @param {string} value */
function normalized(value) {
  return value.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
}

/** @param {string} barcode */
export function retailerProductByBarcode(barcode) {
  const digits = barcode.replace(/^0+/, '');
  return products.find((product) => product.barcode.replace(/^0+/, '') === digits);
}

/** @param {string} store @param {string} name */
export function retailerProductForItem(store, name) {
  return products.find((product) => product.retailer === store
    && product.aliases.some((alias) => normalized(alias) === normalized(name)));
}
