// Supported supermarkets and their loyalty schemes (Aldi has none: cardName is empty).
export const STORES = [
  { id: 'tesco', name: 'Tesco', color: '#00539F', cardName: 'Tesco Clubcard', priceLabel: 'Clubcard Price' },
  { id: 'sainsburys', name: "Sainsbury's", color: '#F06C00', cardName: "Nectar (Sainsbury's)", priceLabel: 'Nectar Price' },
  { id: 'asda', name: 'Asda', color: '#5A9E1A', cardName: 'Asda Rewards', priceLabel: 'Rewards Price' },
  { id: 'morrisons', name: 'Morrisons', color: '#00563F', cardName: 'Morrisons More Card', priceLabel: 'More Card Price' },
  { id: 'aldi', name: 'Aldi', color: '#1B2F7A', cardName: '', priceLabel: '' },
];

export const STORE_IDS = STORES.map((s) => s.id);
export const storeOf = (id) => STORES.find((s) => s.id === id) || { id, name: id, color: '#888', cardName: '', priceLabel: '' };
