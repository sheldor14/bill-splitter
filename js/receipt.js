// Turn receipt text (pasted, from an email file, or read from a photo) into items and extras.
// Pure functions, no DOM, so they can be tested in Node. It's a best guess: the import dialog
// always shows the result for review before anything touches the bill.

// A price at the very end of a line: "12.99", "$1,299.00", "-$2.00", "($2.00)", "2.00-", "12,99" (OCR),
// optionally followed by a short tax flag some printers add ("12.99 T", "4.50 F").
const PRICE_AT_END =
  /(?:^|[\s:])([-−–]?)\s*\(?\s*(?:USD\s*)?\$?\s*(\d{1,3}(?:,\d{3})+|\d+)[.,](\d{2})\)?\s*(-?)\s*(?:[A-Z]{1,3})?$/;
// OCR sometimes drops the decimal point ("$7950"). Only trusted with a "$", since receipts print cents.
const DOLLARS_NO_POINT = /(?:^|[\s:])\$\s*(\d{3,6})$/;

const RULES = [
  // Order matters: "subtotal" must win over "total", and mixed "fees & taxes" counts as fees.
  // Tip guides printed under the total ("18% = $9.00") are suggestions, not charges.
  ['skip', /\bsuggest|\btip guide\b|^\d{1,2}(\.\d+)?\s*%\s*(tip|gratuity)?\s*=?$|^(order|check|table|guest|server|receipt|invoice|ticket)\s*(#|no\.?|number)/],
  ['skip', /\b(change|cash|tender(ed)?|visa|mastercard|master card|amex|american express|discover|debit|credit card|card\s*#|auth|approval|ending in|paid with|payment method|points? (earned|balance)|you saved)\b/],
  ['subtotal', /\bsub\s*-?\s*total\b|\bitem(s)? (sub)?total\b|\bfood\s*(&|and)\s*(bev|beverage)s?\b|\bnet total\b/],
  ['total', /^(grand\s+|order\s+|final\s+)?total(\s*(due|charged|paid|amount|usd|\(.*\)))?$|\bamount (due|paid|charged)\b|\bbalance( due)?\b|\byou paid\b/],
  ['fees', /\bfees?\b|\bservice charge\b|\bsurcharge\b|\bdelivery\b|\bbag (fee|charge)\b|\bsmall order\b|\bregulatory\b|\bpackaging\b|\bcorkage\b|\bcover charge\b/],
  ['tax', /\btax(es)?\b|\bgst\b|\bhst\b|\bpst\b|\bqst\b|\bvat\b/],
  ['tip', /\btip\b|\bgratuity\b/],
  ['discount', /\bdiscount\b|\bpromo(tion)?\b|\bcoupon\b|\bsavings?\b|\bvoucher\b|\breward\b|\bcredit\b|\b\d+% off\b|\boff\b|\bcomp(ed)?\b/],
];

const QTY_UNITS = /^(oz|lb|lbs|g|kg|ml|l|in|inch|pc|pcs|piece|pieces|ct|pack|pk)\b/i;

/** Pull a quantity off an item label: "2 Burger", "2x Burger", "Burger x2", "Burger (2)", "2 @ 3.50". */
export function splitQty(label) {
  let name = label;
  let qty = 1;
  let m;
  const at = /(\d{1,2})\s*@\s*\$?\d+[.,]\d{2}\s*(ea(ch)?)?/i.exec(name);
  if (at) {
    qty = Number(at[1]) || 1;
    name = `${name.slice(0, at.index)} ${name.slice(at.index + at[0].length)}`.trim();
  } else if ((m = /^(\d{1,2})\s*[x×]?\s+(.+)$/i.exec(name) || /^(\d{1,2})\s*[x×]\s*(.+)$/i.exec(name)) && Number(m[1]) > 0 && !QTY_UNITS.test(m[2])) {
    qty = Number(m[1]);
    name = m[2];
  } else if ((m = /^(.+?)\s*(?:[x×]\s*(\d{1,2})|\((\d{1,2})\))$/i.exec(name))) {
    qty = Number(m[2] ?? m[3]) || 1;
    name = m[1];
  }
  return { qty, explicit: name !== label, name: name.replace(/^[-–•*·.\s]+|[\s.:…]+$/g, '').trim() };
}

function classify(label, cents) {
  const l = label.toLowerCase();
  for (const [kind, re] of RULES) if (re.test(l)) return kind;
  return cents < 0 ? 'discount' : 'item';
}

/** Lines that are just prices pair with the text line above them (common in HTML emails). */
function looksLikeLabel(line) {
  return /[a-z]/i.test(line) && line.length <= 80
    && !/^(order|receipt|invoice|date|time|server|table|guest|check|phone|tel|www\.|http)/i.test(line)
    && !/\b(guests?|covers?|party of|seats?|table)\b/i.test(line);
}

/** A short text line that can finish the wrapped name of the item above ("Double)", "IPA"). */
function isNameFragment(line) {
  return looksLikeLabel(line) && line.length <= 40 && !/thank|visit|www\.|http|@|survey|feedback/i.test(line);
}

/** Tidy a wrapped-name fragment: OCR often reads a lone "$" (or "S") left over from the price column. */
const cleanFragment = (line) => line.replace(/\s+[$S]$/, '').replace(/^[-–•*·\s]+/, '').trim();

/** Find the price at the end of a line: { cents, label } or null. */
function priceOf(line) {
  const m = PRICE_AT_END.exec(line);
  if (m) {
    const negative = m[1] !== '' || m[4] === '-' || /\(\s*\$?\s*[\d,]+[.,]\d{2}\s*\)/.test(line);
    const cents = Number(m[2].replace(/,/g, '')) * 100 + Number(m[3]);
    const cut = m.index + (/[\s:]/.test(line[m.index]) ? 1 : 0);
    return { cents: negative ? -cents : cents, label: line.slice(0, cut).replace(/[:\s]+$/, '').trim() };
  }
  const d = DOLLARS_NO_POINT.exec(line);
  if (d) {
    const cut = d.index + (/[\s:]/.test(line[d.index]) ? 1 : 0);
    return { cents: Number(d[1]), label: line.slice(0, cut).replace(/[:\s]+$/, '').trim() };
  }
  return null;
}

/** Name for an option line under a "$0.00" parent: "Big Hawaiian Pizza (SIXER)" already says it all. */
function optionName(parentName, childName) {
  const p = parentName.toLowerCase();
  const c = childName.toLowerCase();
  if (c.includes(p)) return childName;
  if (p.includes(c)) return parentName;
  return `${parentName}: ${childName}`;
}

/**
 * Parse receipt text. Amounts are in cents; extras are null when the receipt doesn't mention them.
 * Returns { items: [{ name, qty, cents }], subtotal, tax, tip, fees, discount, total }.
 *
 * Besides "name ... price" lines it copes with layouts that online orders and photos produce:
 *  - names that wrap over several lines, with the price beside any one of them;
 *  - the price alone on the line under its name;
 *  - an item printed at $0.00 with its real price on the option line below
 *    ("1 Big Hawaiian Pizza $0.00" / "Big Hawaiian Pizza (SIXER) $22.80").
 */
export function parseReceipt(text) {
  const out = { items: [], subtotal: null, tax: null, tip: null, fees: null, discount: null, total: null };
  const add = (key, cents) => (out[key] = (out[key] ?? 0) + cents);

  let buffer = []; // text lines seen since the last price
  let named = null; // the item (or $0.00 parent) whose wrapped name later text lines continue
  let parent = null; // a $0.00 item waiting for its priced option line: { name, qty }

  // Text lines that don't start a new item finish the name of whatever came just before.
  const flushIntoName = (lines) => {
    const words = lines.filter(isNameFragment).map(cleanFragment).filter(Boolean).join(' ');
    if (named && words) named.name = `${named.name} ${words}`;
  };
  const lastQtyLine = () => {
    for (let i = buffer.length - 1; i >= 0; i--) if (splitQty(buffer[i]).explicit) return i;
    return -1;
  };

  const lines = String(text ?? '')
    .split(/\r?\n/)
    .map((l) => l.replace(/[\t ]+/g, ' ').replace(/\s{2,}/g, ' ').trim())
    .filter(Boolean);

  for (const line of lines) {
    const price = priceOf(line);
    if (!price) {
      if (!looksLikeLabel(line)) continue;
      // A new "2 Something" line ends any wrapped name above it.
      if (splitQty(line).explicit) {
        flushIntoName(buffer);
        buffer = [];
      }
      buffer.push(line);
      continue;
    }

    let { cents, label } = price;
    const q = lastQtyLine();
    if (!/[a-z]/i.test(label)) {
      // Price on its own line: its name is the "2 Something…" line above (plus any wrap), or just the line above.
      if (buffer.length === 0) continue;
      const from = q >= 0 ? q : buffer.length - 1;
      flushIntoName(buffer.slice(0, from));
      label = `${label ? `${label} ` : ''}${buffer.slice(from).join(' ')}`.trim();
    } else if (q >= 0 && buffer.length - q <= 2 && !splitQty(label).explicit) {
      // Price beside the 2nd/3rd line of a wrapped name: "1 Dogfish Head 60 Minute" / "IPA $8.00".
      flushIntoName(buffer.slice(0, q));
      label = `${buffer.slice(q).join(' ')} ${label}`;
    } else {
      flushIntoName(buffer);
    }
    buffer = [];

    const kind = classify(label, cents);
    if (kind !== 'item') {
      named = null;
      parent = null;
    }
    if (kind === 'skip') continue;
    if (kind === 'total') {
      out.total = Math.max(out.total ?? 0, Math.abs(cents)); // the biggest "total" is the one that matters
    } else if (kind === 'subtotal') {
      out.subtotal = Math.abs(cents);
    } else if (kind === 'discount') {
      add('discount', Math.abs(cents));
    } else if (kind !== 'item') {
      add(kind, cents);
    } else if (/^\s*(\+|add\b|extra\b|sub\b|w\/)/i.test(label) && out.items.length) {
      // Modifier like "+ bacon 2.00": fold it into the item above.
      const prev = out.items[out.items.length - 1];
      prev.cents += cents;
      prev.name += ` (${label.replace(/^\s*\+\s*/, '').trim()})`;
    } else {
      const { qty, name, explicit } = splitQty(label);
      if (!name) continue;
      if (cents === 0) {
        // "$0.00" with a quantity is usually a parent whose option line carries the price.
        parent = explicit ? { name, qty } : parent;
        named = explicit ? parent : named;
        continue;
      }
      const item = parent && !explicit
        ? { name: optionName(parent.name, name), qty: parent.qty, cents }
        : { name, qty, cents };
      parent = null;
      out.items.push(item);
      named = item;
    }
  }
  flushIntoName(buffer);
  return out;
}

/** How well the parsed pieces add up, so the review screen can say "matches the receipt" or not. */
export function receiptCheck(r) {
  const items = r.items.reduce((a, it) => a + it.cents, 0);
  const computed = (r.subtotal ?? items) - (r.discount ?? 0) + (r.tax ?? 0) + (r.tip ?? 0) + (r.fees ?? 0);
  return {
    items,
    computed,
    subtotalMatches: r.subtotal === null ? null : r.subtotal === items,
    totalMatches: r.total === null ? null : r.total === computed,
  };
}

// ---------- email files (.eml) ----------

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', dollar: '$', ndash: '–', mdash: '—', times: '×', middot: '·', bull: '•', reg: '®', trade: '™', copy: '©', hellip: '…' };

/** Very small HTML-to-text: keeps table rows and line breaks as lines, cells side by side. */
export function htmlToText(html) {
  return String(html)
    .replace(/<(head|style|script|title)[\s\S]*?<\/\1>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h[1-6]|table|section|header|footer)>/gi, '\n')
    .replace(/<\/(td|th)>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, code) => {
      if (code[0] === '#') {
        const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
        return Number.isFinite(n) ? String.fromCodePoint(n) : all;
      }
      return ENTITIES[code.toLowerCase()] ?? all;
    })
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

function decodeBytes(bytes, charset = 'utf-8') {
  try {
    return new TextDecoder(charset.toLowerCase()).decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

function decodeQuotedPrintable(body, charset) {
  const soft = body.replace(/=\r?\n/g, '');
  const bytes = [];
  for (let i = 0; i < soft.length; i++) {
    if (soft[i] === '=' && /^[0-9A-F]{2}$/i.test(soft.slice(i + 1, i + 3))) {
      bytes.push(parseInt(soft.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      // Characters above 0x7F shouldn't appear in QP, but encode them properly if they do.
      for (const b of new TextEncoder().encode(soft[i])) bytes.push(b);
    }
  }
  return decodeBytes(Uint8Array.from(bytes), charset);
}

function decodeBase64(body, charset) {
  const bin = atob(body.replace(/[^A-Za-z0-9+/=]/g, ''));
  return decodeBytes(Uint8Array.from(bin, (c) => c.charCodeAt(0)), charset);
}

/** "=?UTF-8?Q?Your_order_from_Joe=27s?=" → "Your order from Joe's" */
function decodeHeaderWords(value) {
  // Whitespace between two encoded words is not part of the text.
  return value.replace(/\?=\s+=\?/g, '?==?').replace(/=\?([^?]+)\?([QB])\?([^?]*)\?=/gi, (all, charset, enc, text) => {
    try {
      return enc.toUpperCase() === 'B'
        ? decodeBase64(text, charset)
        : decodeQuotedPrintable(text.replace(/_/g, ' '), charset);
    } catch {
      return all;
    }
  });
}

function parseHeaders(block) {
  const headers = {};
  for (const line of block.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i > 0) headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  }
  return headers;
}

const param = (header, name) => new RegExp(`${name}\\s*=\\s*"?([^";]+)"?`, 'i').exec(header || '')?.[1];

/** Collect the text/plain and text/html bodies of a MIME message, decoded. */
function mimeParts(raw, found = { plain: [], html: [] }) {
  const split = /\r?\n\r?\n/.exec(raw);
  const headers = parseHeaders(split ? raw.slice(0, split.index) : raw);
  const body = split ? raw.slice(split.index + split[0].length) : '';
  const type = (headers['content-type'] || 'text/plain').toLowerCase();

  if (type.startsWith('multipart/')) {
    const boundary = param(headers['content-type'], 'boundary');
    if (boundary) {
      const pieces = body.split(`--${boundary}`).slice(1);
      for (const piece of pieces) {
        if (piece.startsWith('--')) break; // closing boundary
        mimeParts(piece.replace(/^\r?\n/, ''), found);
      }
    }
    return found;
  }
  if (!type.startsWith('text/')) return found;

  const charset = param(headers['content-type'], 'charset') || 'utf-8';
  const enc = (headers['content-transfer-encoding'] || '').toLowerCase();
  let text = body;
  try {
    if (enc === 'quoted-printable') text = decodeQuotedPrintable(body, charset);
    else if (enc === 'base64') text = decodeBase64(body, charset);
  } catch {
    // Leave it as-is; a garbled part is better than none.
  }
  (type.startsWith('text/html') ? found.html : found.plain).push(text);
  return found;
}

/**
 * Read a saved email (.eml). Returns { subject, text } where text is the receipt body as plain lines.
 * Prefers the plain-text part when it actually has prices in it; otherwise converts the HTML part.
 */
export function emailToText(raw) {
  const src = String(raw);
  const split = /\r?\n\r?\n/.exec(src);
  const top = parseHeaders(split ? src.slice(0, split.index) : src);
  const subject = top.subject ? decodeHeaderWords(top.subject) : '';
  const { plain, html } = mimeParts(src);

  const priceLines = (t) => t.split('\n').filter((l) => PRICE_AT_END.test(l.trim())).length;
  const plainText = plain.join('\n');
  const htmlText = html.map(htmlToText).join('\n');
  const text = priceLines(plainText) >= 2 || !htmlText ? plainText : htmlText;
  return { subject, text };
}

/** True if a file's text looks like a raw email rather than a plain receipt. */
export function looksLikeEmail(text) {
  return /^(received|from|return-path|delivered-to|mime-version|date|message-id|subject|to):/im.test(text.slice(0, 2000))
    && /\r?\n\r?\n/.test(text);
}
