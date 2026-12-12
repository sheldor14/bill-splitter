// "Import receipt" dialog: get text from a paste, an email file or a photo, parse it, and let the
// person review and fix the result before it's added to the bill.
import { centsToInput, formatCents, parseMoney, parseNumber } from './money.js';
import { emailToText, htmlToText, looksLikeEmail, parseReceipt } from './receipt.js';

// Photo reading runs entirely in the browser; the library and English data load from a CDN on first use.
const TESSERACT_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist/tesseract.esm.min.js';
const EXTRAS = [
  ['tax', 'Tax'],
  ['tip', 'Tip'],
  ['fees', 'Fees'],
  ['discount', 'Discount'],
];

const $ = (sel) => document.querySelector(sel);

/**
 * @param {object} opts
 * @param {() => boolean} opts.hasItems  whether the bill already has real items (offer "replace")
 * @param {(result) => void} opts.onApply  called with { items, extras, replace, subject }
 */
export function initImport({ hasItems, onApply }) {
  const dialog = $('#import');
  const textBox = $('#import-text');
  const status = (msg, isError = false) => {
    $('#import-status').textContent = msg;
    $('#import-status').classList.toggle('error', isError);
  };
  let review = null; // { items: [{name, qty, price, on}], extras: {tax: {value, on}}, total, subtotal }
  let subject = '';
  let busy = false;

  const showStep = (step) => {
    $('#import-source').hidden = step !== 'source';
    $('#import-review').hidden = step !== 'review';
  };

  $('#import-open').addEventListener('click', () => {
    showStep('source');
    status('');
    dialog.showModal();
    textBox.focus();
  });
  dialog.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => dialog.close()));
  // Clicking the dimmed backdrop closes the dialog, like most modals.
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close();
  });

  // ---------- getting text in ----------

  $('#import-file').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // let the same file be picked again
    if (file) handleFile(file);
  });

  const drop = $('#import-drop');
  for (const ev of ['dragenter', 'dragover']) {
    dialog.addEventListener(ev, (e) => {
      e.preventDefault();
      drop.classList.add('over');
    });
  }
  for (const ev of ['dragleave', 'drop']) dialog.addEventListener(ev, () => drop.classList.remove('over'));
  dialog.addEventListener('drop', (e) => {
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (file) handleFile(file);
    else if (e.dataTransfer?.getData('text')) {
      textBox.value = e.dataTransfer.getData('text');
      readText();
    }
  });
  // Pasting a screenshot (Ctrl+V / ⌘V) anywhere in the dialog reads it as a photo.
  dialog.addEventListener('paste', (e) => {
    const file = [...(e.clipboardData?.files || [])].find((f) => f.type.startsWith('image/'));
    if (file) {
      e.preventDefault();
      handleFile(file);
    }
  });

  $('#import-read').addEventListener('click', readText);

  async function handleFile(file) {
    if (busy) return;
    subject = '';
    try {
      if (file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|heic)$/i.test(file.name)) {
        textBox.value = await readPhoto(file);
      } else {
        const raw = await file.text();
        if (/\.eml$/i.test(file.name) || file.type === 'message/rfc822' || looksLikeEmail(raw)) {
          const email = emailToText(raw);
          subject = email.subject;
          textBox.value = email.text;
        } else if (/\.html?$/i.test(file.name) || /^\s*<(!doctype|html)/i.test(raw)) {
          textBox.value = htmlToText(raw);
        } else {
          textBox.value = raw;
        }
      }
      readText();
    } catch (err) {
      status(err.message || String(err), true);
    }
  }

  async function readPhoto(file) {
    busy = true;
    $('#import-read').disabled = true;
    try {
      status('Loading the photo reader (the first time downloads a few MB)…');
      const { default: Tesseract } = await import(TESSERACT_URL);
      const worker = await Tesseract.createWorker('eng', 1, {
        logger: (m) => {
          if (m.status === 'recognizing text') status(`Reading photo… ${Math.round(m.progress * 100)}%`);
        },
      });
      try {
        // PSM 6 = "one uniform block of text". The default layout analysis (and PSM 4) treats the
        // price column as separate text and loses which price belongs to which line.
        await worker.setParameters({ tessedit_pageseg_mode: '6' });
        const { data } = await worker.recognize(await prepareImage(file));
        return data.text;
      } finally {
        await worker.terminate();
      }
    } catch (err) {
      throw new Error(
        /fetch|import|network|load/i.test(String(err?.message))
          ? "Couldn't load the photo reader. Check your connection, or paste the receipt text instead."
          : `Couldn't read that photo (${err?.message || err}). Try a clearer, flatter shot, or paste the text.`,
      );
    } finally {
      busy = false;
      $('#import-read').disabled = false;
    }
  }

  // ---------- parse + review ----------

  function readText() {
    const text = textBox.value.trim();
    if (!text) return status('Paste some receipt text, or choose a photo or email file.', true);
    const parsed = parseReceipt(text);
    if (parsed.items.length === 0 && parsed.total === null) {
      return status("Couldn't find any prices in that. Check the text below and try again.", true);
    }
    review = {
      items: parsed.items.map((it) => ({
        name: it.name,
        qty: String(it.qty),
        price: centsToInput(it.cents),
        on: true,
      })),
      extras: Object.fromEntries(
        EXTRAS.map(([key]) => [key, { value: parsed[key] === null ? '' : centsToInput(parsed[key]), on: parsed[key] !== null }]),
      ),
      subtotal: parsed.subtotal,
      total: parsed.total,
    };
    status('');
    renderReview();
    showStep('review');
  }

  const cents = (text) => {
    const c = parseMoney(text);
    return c === null || Number.isNaN(c) ? 0 : c;
  };

  function renderReview() {
    const row = (it, i) => {
      const tr = document.createElement('tr');
      tr.className = it.on ? '' : 'off';
      tr.innerHTML = `
        <td><input type="checkbox" aria-label="Include this line"></td>
        <td><input type="text" class="r-name" aria-label="Item name"></td>
        <td><input type="text" class="r-qty" inputmode="decimal" aria-label="Quantity"></td>
        <td><span class="money-field dollar"><input type="text" class="r-price" inputmode="decimal" aria-label="Line total"></span></td>
        <td><button type="button" class="icon" aria-label="Remove line">×</button></td>`;
      const [check, name, qty, price] = tr.querySelectorAll('input');
      check.checked = it.on;
      name.value = it.name;
      qty.value = it.qty;
      price.value = it.price;
      check.addEventListener('change', () => {
        it.on = check.checked;
        tr.className = it.on ? '' : 'off';
        updateCheck();
      });
      name.addEventListener('input', () => (it.name = name.value));
      qty.addEventListener('input', () => (it.qty = qty.value));
      price.addEventListener('input', () => {
        it.price = price.value;
        price.classList.toggle('invalid', price.value.trim() !== '' && Number.isNaN(parseNumber(price.value)));
        updateCheck();
      });
      price.addEventListener('focus', () => price.select());
      tr.querySelector('button').addEventListener('click', () => {
        review.items.splice(i, 1);
        renderReview();
      });
      return tr;
    };
    $('#review-items').replaceChildren(...review.items.map(row));

    $('#review-extras').replaceChildren(
      ...EXTRAS.map(([key, label]) => {
        const ex = review.extras[key];
        const wrap = document.createElement('label');
        wrap.className = 'review-extra';
        wrap.innerHTML = `<input type="checkbox"> <span>${label}</span>
          <span class="money-field dollar"><input type="text" inputmode="decimal" placeholder="0.00"></span>`;
        const [check, input] = wrap.querySelectorAll('input');
        check.checked = ex.on;
        input.value = ex.value;
        check.addEventListener('change', () => {
          ex.on = check.checked;
          updateCheck();
        });
        input.addEventListener('input', () => {
          ex.value = input.value;
          ex.on = input.value.trim() !== '';
          check.checked = ex.on;
          updateCheck();
        });
        return wrap;
      }),
    );

    const replaceRow = $('#review-replace-row');
    replaceRow.hidden = !hasItems();
    $('#review-replace').checked = false;
    updateCheck();
  }

  /** Compare what we'll add against the receipt's own subtotal/total so mistakes are obvious. */
  function updateCheck() {
    const itemsSum = review.items.filter((it) => it.on).reduce((a, it) => a + cents(it.price), 0);
    const ex = (key) => (review.extras[key].on ? cents(review.extras[key].value) : 0);
    const computed = itemsSum - ex('discount') + ex('tax') + ex('tip') + ex('fees');
    const parts = [`Items ${formatCents(itemsSum)}`];
    let ok = true;
    if (review.subtotal !== null && review.subtotal !== itemsSum) {
      parts.push(`receipt subtotal ${formatCents(review.subtotal)}`);
      ok = false;
    }
    parts.push(`total ${formatCents(computed)}`);
    if (review.total !== null) {
      const diff = computed - review.total;
      if (diff !== 0) {
        parts.push(`receipt says ${formatCents(review.total)} (${diff > 0 ? 'over' : 'short'} by ${formatCents(Math.abs(diff))})`);
        ok = false;
      }
    }
    const line = $('#review-check');
    line.textContent = `${ok && review.total !== null ? '✓ Matches the receipt · ' : ''}${parts.join(' · ')}`;
    line.className = `check-line ${review.total === null ? '' : ok ? 'ok' : 'bad'}`;
  }

  $('#review-add').addEventListener('click', () => {
    review.items.push({ name: '', qty: '1', price: '', on: true });
    renderReview();
    $('#review-items').lastElementChild?.querySelector('.r-name')?.focus();
  });
  $('#review-back').addEventListener('click', () => showStep('source'));
  $('#review-apply').addEventListener('click', () => {
    const items = review.items
      .filter((it) => it.on && (it.name.trim() || cents(it.price) !== 0))
      .map((it) => ({ name: it.name.trim(), qty: it.qty.trim() || '1', cents: cents(it.price) }));
    const extras = Object.fromEntries(
      EXTRAS.filter(([key]) => review.extras[key].on).map(([key]) => [key, cents(review.extras[key].value)]),
    );
    onApply({ items, extras, replace: $('#review-replace').checked, subject });
    dialog.close();
    textBox.value = '';
  });
}

/**
 * Resize and grayscale before OCR. Big phone photos are shrunk (faster); small screenshots are
 * enlarged, because Tesseract misreads ~10px text badly ("$25.80" came out as "525.80").
 * Tested on a 291×343 screenshot: anything from 2× to 3.5× read every price correctly.
 */
async function prepareImage(file) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("this browser can't open that image type — try a JPG or PNG (or a screenshot)");
  }
  const long = Math.max(bitmap.width, bitmap.height);
  const scale = long < 1000 ? Math.min(3, 1000 / long) : Math.min(1, 2000 / long);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d');
  ctx.filter = 'grayscale(1) contrast(1.3)';
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  return canvas;
}
