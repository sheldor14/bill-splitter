// Bill state persistence. No server: the bill lives in localStorage, and share links carry
// the whole bill in the URL hash so whoever opens the link gets a copy.

const STORAGE_KEY = 'bill-splitter:v1';

export const newId = () => Math.random().toString(36).slice(2, 8);

export function blankItem(people) {
  return { id: newId(), name: '', qty: '1', price: '', mode: 'each', people: people.map((p) => p.id), uneven: false, weights: {} };
}

export function defaultState() {
  const people = [
    { id: newId(), name: '', venmo: '' },
    { id: newId(), name: '', venmo: '' },
  ];
  return {
    title: '',
    people,
    items: [blankItem(people)],
    tax: { mode: 'percent', value: '' },
    tip: { mode: 'percent', value: '', base: 'pretax' },
    fees: '',
    discount: '',
    // true = share equally among people who ordered something; false = in proportion to what they ordered
    evenly: { tax: true, fees: true, discount: true },
    payer: null,
    pennyTo: null, // who takes a penny that can't split evenly; null = first person in the tie
  };
}

/** Fill in anything missing so older or hand-edited data can't crash the app. */
export function normalize(raw) {
  const base = defaultState();
  if (!raw || typeof raw !== 'object') return base;
  const people = Array.isArray(raw.people) ? raw.people.map((p) => ({ id: String(p.id), name: String(p.name ?? ''), venmo: String(p.venmo ?? '') })) : base.people;
  const items = Array.isArray(raw.items)
    ? raw.items.map((it) => ({
        id: String(it.id ?? newId()),
        name: String(it.name ?? ''),
        qty: String(it.qty ?? '1'),
        price: String(it.price ?? ''),
        mode: it.mode === 'total' ? 'total' : 'each',
        people: Array.isArray(it.people) ? it.people.map(String) : [],
        uneven: it.uneven === true,
        weights: it.weights && typeof it.weights === 'object'
          ? Object.fromEntries(Object.entries(it.weights).map(([k, v]) => [String(k), String(v)]))
          : {},
      }))
    : base.items;
  return {
    title: String(raw.title ?? ''),
    people,
    items,
    tax: { ...base.tax, ...(raw.tax || {}) },
    tip: { ...base.tip, ...(raw.tip || {}) },
    fees: String(raw.fees ?? ''),
    discount: String(raw.discount ?? ''),
    evenly: { ...base.evenly, ...(raw.evenly || {}) },
    payer: people.some((p) => p.id === raw.payer) ? raw.payer : null,
    pennyTo: people.some((p) => p.id === raw.pennyTo) ? raw.pennyTo : null,
  };
}

export function loadSaved() {
  try {
    const text = localStorage.getItem(STORAGE_KEY);
    return text ? normalize(JSON.parse(text)) : null;
  } catch {
    return null;
  }
}

export function save(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Private browsing or a full quota: the app still works, it just won't remember.
  }
}

// base64url so the encoded bill survives being pasted into chats that mangle "+" and "/".
export function encodeShare(state) {
  const bytes = new TextEncoder().encode(JSON.stringify(state));
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeShare(code) {
  try {
    const b64 = code.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return normalize(JSON.parse(new TextDecoder().decode(bytes)));
  } catch {
    return null;
  }
}
