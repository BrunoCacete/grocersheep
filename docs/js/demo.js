// Demo catalogue: realistic (but made-up) UK prices, generated deterministically for each
// supermarket. Used until an Apify account is connected, or if a live search fails.
import { STORES } from './stores.js';
import { unitFromPack } from './units.js';

// [key, emoji, name, pack size, base price, own label?, extra keywords (incl. Portuguese)]
const CATALOGUE = [
  ['milk-semi', '🥛', 'British Semi Skimmed Milk', '2.272L (4 pints)', 1.45, true, 'leite meio gordo semi'],
  ['milk-whole', '🥛', 'British Whole Milk', '2.272L (4 pints)', 1.45, true, 'leite gordo inteiro'],
  ['milk-skim', '🥛', 'British Skimmed Milk', '1.136L (2 pints)', 1.05, true, 'leite magro'],
  ['oat-drink', '🥛', 'Oatly Oat Drink Barista Edition', '1L', 2.10, false, 'aveia bebida vegetal milk leite'],
  ['eggs-6', '🥚', 'Free Range Large Eggs', '6 pack', 1.70, true, 'ovos'],
  ['eggs-12', '🥚', 'Free Range Mixed Weight Eggs', '12 pack', 3.15, true, 'ovos'],
  ['bread-white', '🍞', 'Medium Sliced White Bread', '800g', 0.75, true, 'pão forma branco'],
  ['bread-hovis', '🍞', 'Hovis Soft White Medium Bread', '800g', 1.55, false, 'pão forma branco'],
  ['bread-wm', '🍞', 'Wholemeal Medium Sliced Bread', '800g', 0.85, true, 'pão integral'],
  ['butter-lurpak', '🧈', 'Lurpak Spreadable Slightly Salted Butter', '500g', 4.50, false, 'manteiga'],
  ['butter-own', '🧈', 'British Salted Block Butter', '250g', 1.99, true, 'manteiga'],
  ['cheddar-own', '🧀', 'Mature Cheddar Cheese', '400g', 3.20, true, 'queijo'],
  ['cheddar-cc', '🧀', 'Cathedral City Mature Cheddar', '350g', 3.75, false, 'queijo'],
  ['mozzarella', '🧀', 'Mozzarella Cheese Ball', '125g', 0.85, true, 'queijo'],
  ['yogurt-greek', '🥣', 'Greek Style Natural Yogurt', '500g', 1.40, true, 'iogurte grego'],
  ['yogurt-muller', '🥣', 'Muller Corner Fruit Yogurts', '6 x 124g', 3.25, false, 'iogurte'],
  ['bananas', '🍌', 'Bananas Loose', '5 pack', 0.85, true, 'banana bananas fruta fruit'],
  ['apples', '🍎', 'Gala Apples', '6 pack', 1.20, true, 'maçã maçãs fruta fruit'],
  ['oranges', '🍊', 'Easy Peeler Mandarins', '600g', 1.35, true, 'laranja tangerina fruta fruit'],
  ['tomatoes', '🍅', 'Salad Tomatoes', '6 pack', 0.85, true, 'tomate tomates legumes veg'],
  ['potatoes', '🥔', 'White Potatoes', '2.5kg', 1.45, true, 'batata batatas legumes veg'],
  ['carrots', '🥕', 'Carrots Loose', '1kg', 0.55, true, 'cenoura cenouras legumes veg'],
  ['onions', '🧅', 'Brown Onions', '1kg', 0.90, true, 'cebola cebolas legumes veg'],
  ['broccoli', '🥦', 'Broccoli', '350g', 0.65, true, 'brócolos brocolos legumes veg'],
  ['chicken', '🍗', 'British Chicken Breast Fillets', '650g', 4.35, true, 'frango peito carne meat'],
  ['mince', '🥩', 'British Beef Lean Steak Mince 5% Fat', '500g', 3.95, true, 'carne picada vaca meat'],
  ['bacon', '🥓', 'Unsmoked Back Bacon Rashers', '300g', 2.40, true, 'bacon toucinho meat'],
  ['salmon', '🐟', 'Scottish Salmon Fillets x2', '240g', 4.25, true, 'salmão peixe fish'],
  ['pasta-penne', '🍝', 'Penne Pasta', '500g', 0.65, true, 'massa penne'],
  ['pasta-spag', '🍝', 'Spaghetti', '500g', 0.65, true, 'massa esparguete'],
  ['rice-own', '🍚', 'Basmati Rice', '1kg', 1.85, true, 'arroz'],
  ['rice-tilda', '🍚', 'Tilda Pure Basmati Rice', '1kg', 3.50, false, 'arroz'],
  ['beans', '🥫', 'Heinz Baked Beanz in Tomato Sauce', '415g', 1.40, false, 'feijão beans'],
  ['ketchup', '🥫', 'Heinz Tomato Ketchup', '460g', 2.50, false, 'ketchup molho'],
  ['chopped-tom', '🥫', 'Chopped Tomatoes', '400g', 0.45, true, 'tomate picado lata'],
  ['coke', '🥤', 'Coca-Cola Original Taste', '2L', 2.15, false, 'coca cola refrigerante coke'],
  ['pepsi', '🥤', 'Pepsi Max No Sugar Cola', '2L', 1.85, false, 'cola refrigerante'],
  ['oj', '🧃', 'Pure Orange Juice Smooth', '1L', 1.30, true, 'sumo laranja juice'],
  ['tea-pg', '🫖', 'PG Tips Original Tea Bags', '160 bags', 5.00, false, 'chá tea'],
  ['tea-yorks', '🫖', 'Yorkshire Tea Bags', '160 bags', 5.25, false, 'chá tea'],
  ['coffee', '☕', 'Nescafe Gold Blend Instant Coffee', '200g', 7.50, false, 'café coffee'],
  ['cornflakes', '🥣', "Kellogg's Corn Flakes", '720g', 3.00, false, 'cereais cereal'],
  ['weetabix', '🥣', 'Weetabix Original', '24 pack', 3.10, false, 'cereais cereal'],
  ['oats', '🥣', 'Porridge Oats', '1kg', 0.95, true, 'aveia papas cereal'],
  ['sugar', '🍬', 'Granulated White Sugar', '1kg', 1.15, true, 'açúcar acucar'],
  ['flour', '🌾', 'Plain Flour', '1.5kg', 0.75, true, 'farinha'],
  ['olive-oil', '🫒', 'Extra Virgin Olive Oil', '500ml', 4.50, true, 'azeite oil'],
  ['sunflower', '🌻', 'Sunflower Oil', '1L', 1.80, true, 'óleo girassol oil'],
  ['dairy-milk', '🍫', 'Cadbury Dairy Milk Chocolate Bar', '180g', 2.25, false, 'chocolate'],
  ['walkers', '🥔', 'Walkers Ready Salted Crisps', '6 x 25g', 2.00, false, 'batatas fritas crisps snacks'],
  ['toilet-andrex', '🧻', 'Andrex Classic Clean Toilet Tissue', '9 rolls', 5.50, false, 'papel higiénico'],
  ['toilet-own', '🧻', 'Soft Toilet Tissue', '9 rolls', 3.50, true, 'papel higiénico'],
  ['fairy', '🧴', 'Fairy Original Washing Up Liquid', '640ml', 2.00, false, 'detergente loiça'],
  ['persil', '🧺', 'Persil Bio Laundry Washing Liquid 38 Washes', '1.026L', 7.50, false, 'detergente roupa'],
];

const OWN_LABEL = { tesco: 'Tesco', sainsburys: "Sainsbury's", asda: 'ASDA', morrisons: 'Morrisons', aldi: 'Aldi' };
const STORE_FACTOR = { tesco: 1.0, sainsburys: 1.03, asda: 0.97, morrisons: 1.01, aldi: 0.9 };

function hash(str) {
  let h = 2166136261;
  for (const c of str) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

const round2 = (n) => Math.round(n * 100) / 100;
// Typical shelf prices: ending in 0, 5 or 9.
function shelfPrice(n, h) {
  const p = Math.max(0.25, Math.round(n * 20) / 20);
  return round2(h % 3 === 0 ? p - 0.01 : p);
}

function buildProducts() {
  const products = [];
  for (const [key, emoji, name, packSize, base, own, extra] of CATALOGUE) {
    for (const { id: store, priceLabel } of STORES) {
      const h = hash(store + ':' + key);
      const noise = 0.9 + (h % 23) / 100; // 0.90 – 1.12
      const price = shelfPrice(base * STORE_FACTOR[store] * noise, h);
      let loyaltyPrice = null;
      let wasPrice = null;
      let promotionText = null;
      if (priceLabel && h % 4 === 0) {
        loyaltyPrice = shelfPrice(price * (0.72 + (h % 9) / 100), h >> 3);
        if (loyaltyPrice >= price) loyaltyPrice = round2(price - 0.25);
        promotionText = `${priceLabel} £${loyaltyPrice.toFixed(2)}`;
      } else if (h % 7 === 0) {
        wasPrice = shelfPrice(price * 1.2, h >> 2);
        promotionText = 'Price drop';
      }
      const fullName = own ? `${OWN_LABEL[store]} ${name}` : name;
      products.push({
        id: `demo-${store}-${key}`,
        store,
        name: fullName,
        brand: own ? OWN_LABEL[store] : fullName.split(' ')[0],
        packSize,
        price,
        wasPrice,
        loyaltyPrice,
        promotionText,
        unit: unitFromPack(price, packSize, fullName),
        imageUrl: null,
        emoji,
        url: null,
        _search: `${fullName} ${extra}`.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''),
      });
    }
  }
  return products;
}

const PRODUCTS = buildProducts();

function normalize(s) {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
}

export async function searchDemo(query, stores) {
  const terms = normalize(query).split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const inStores = PRODUCTS.filter((p) => stores.includes(p.store));
  let hits = inStores.filter((p) => terms.every((t) => p._search.includes(t)));
  if (!hits.length) hits = inStores.filter((p) => terms.some((t) => t.length > 2 && p._search.includes(t)));
  return hits.map(({ _search, ...p }) => p);
}
