import { centsToInput, formatCents, parseMoney, parseNumber } from './money.js';
import { computeSplit, itemWeight } from './split.js';
import { initImport } from './import.js';
import { cleanUsername, venmoLink } from './venmo.js';
import { blankItem, decodeShare, defaultState, encodeShare, loadSaved, newId, normalize, save } from './state.js';

const $ = (sel) => document.querySelector(sel);

let state = loadInitialState();

// ---------- startup ----------

function loadInitialState() {
  const match = location.hash.match(/^#s=(.+)$/);
  if (match) {
    const shared = decodeShare(match[1]);
    // Drop the hash so a refresh doesn't clobber edits made after opening the link.
    history.replaceState(null, '', location.pathname + location.search);
    if (shared) {
      queueMicrotask(() => toast('Loaded shared bill'));
      return shared;
    }
  }
  return loadSaved() ?? defaultState();
}

/** Small element builder so the render code reads like the markup it makes. */
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat().filter((c) => c != null && c !== false));
  return el;
}

const personLabel = (p, i) => p.name.trim() || `Person ${i + 1}`;
const labelFor = (id) => {
  const i = state.people.findIndex((p) => p.id === id);
  return i < 0 ? '?' : personLabel(state.people[i], i);
};

/** Commit a change: save, then refresh the computed parts. Structural changes also rebuild the lists. */
function commit({ structure = false } = {}) {
  save(state);
  if (structure) renderLists();
  renderResults();
}

// ---------- price / number inputs ----------

/**
 * Wire up a money box: selects everything on focus (so typing replaces, no stray leading 0),
 * flags anything unparseable, and tidies the value to 2 decimals when you leave the box.
 */
function moneyInput(input, { get, set, percent = () => false }) {
  input.value = get();
  input.addEventListener('focus', () => selectAll(input));
  input.addEventListener('input', () => {
    set(input.value);
    markValidity(input);
    commit();
  });
  input.addEventListener('blur', () => {
    const raw = input.value.trim();
    if (raw === '') return;
    if (percent()) {
      const n = parseNumber(raw);
      if (!Number.isNaN(n)) input.value = String(Math.round(n * 1000) / 1000);
    } else {
      const c = parseMoney(raw);
      if (!Number.isNaN(c)) input.value = centsToInput(c);
    }
    set(input.value);
    save(state);
  });
  markValidity(input);
}

// Deferred because Safari's mouseup right after a click-to-focus would otherwise clear the selection.
function selectAll(input) {
  input.select();
  setTimeout(() => document.activeElement === input && input.select(), 0);
}

function markValidity(input) {
  const v = input.value.trim();
  const bad = v !== '' && Number.isNaN(parseNumber(v));
  input.classList.toggle('invalid', bad);
  input.setAttribute('aria-invalid', bad ? 'true' : 'false');
}

// ---------- people ----------

function renderPeople() {
  const list = $('#people');
  list.replaceChildren(
    ...state.people.map((person, i) =>
      h('li', { class: 'person' },
        h('input', {
          type: 'text',
          value: person.name,
          placeholder: `Person ${i + 1}`,
          'aria-label': `Name of person ${i + 1}`,
          autocomplete: 'off',
          oninput: (e) => {
            person.name = e.target.value;
            save(state);
            refreshNames();
          },
          onkeydown: (e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              addPerson();
            }
          },
        }),
        h('button', {
          type: 'button',
          class: 'icon',
          title: 'Remove person',
          'aria-label': `Remove ${personLabel(person, i)}`,
          onclick: () => removePerson(person.id),
        }, '×'),
        h('span', { class: 'venmo-field' },
          h('input', {
            type: 'text',
            value: person.venmo ?? '',
            placeholder: 'Venmo username',
            'aria-label': `Venmo username for person ${i + 1} (optional)`,
            autocomplete: 'off',
            autocapitalize: 'off',
            spellcheck: 'false',
            oninput: (e) => {
              person.venmo = e.target.value;
              const v = e.target.value.trim();
              e.target.classList.toggle('invalid', v !== '' && !cleanUsername(v));
              commit();
            },
          }),
        ),
      ),
    ),
  );
}

function addPerson() {
  const person = { id: newId(), name: '', venmo: '' };
  state.people.push(person);
  // A new person probably shared the stuff everyone shared, so add them to items that had everyone.
  const prevIds = state.people.slice(0, -1).map((p) => p.id);
  for (const item of state.items) {
    if (prevIds.length && prevIds.every((id) => item.people.includes(id))) item.people.push(person.id);
  }
  commit({ structure: true });
  $('#people').lastElementChild?.querySelector('input')?.focus();
}

function removePerson(id) {
  state.people = state.people.filter((p) => p.id !== id);
  for (const item of state.items) item.people = item.people.filter((pid) => pid !== id);
  if (state.payer === id) state.payer = null;
  if (state.pennyTo === id) state.pennyTo = null;
  commit({ structure: true });
}

/** Names changed: update chips and the summary without rebuilding inputs (keeps focus). */
function refreshNames() {
  document.querySelectorAll('.chip[data-person]').forEach((chip) => {
    chip.textContent = labelFor(chip.dataset.person);
  });
  renderPayer();
  renderResults();
}

// ---------- items ----------

function renderItems() {
  $('#items').replaceChildren(...state.items.map(itemRow));
}

function itemRow(item) {
  const price = h('input', {
    type: 'text',
    inputmode: 'decimal',
    autocomplete: 'off',
    placeholder: '0.00',
    'aria-label': 'Price',
    class: 'price',
    onkeydown: (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        e.target.blur();
        addItem();
      }
    },
  });
  moneyInput(price, { get: () => item.price, set: (v) => (item.price = v) });

  const qty = h('input', {
    type: 'text',
    inputmode: 'decimal',
    autocomplete: 'off',
    value: item.qty,
    'aria-label': 'Quantity',
    class: 'qty',
    onfocus: (e) => selectAll(e.target),
    oninput: (e) => {
      item.qty = e.target.value;
      markValidity(e.target);
      commit();
    },
  });

  const modeSeg = h('span', { class: 'seg small' },
    ['each', 'total'].map((mode) =>
      h('button', {
        type: 'button',
        class: item.mode === mode ? 'on' : '',
        'aria-pressed': String(item.mode === mode),
        onclick: () => {
          if (item.mode === mode) return;
          // Keep the same line total when flipping, so the number in the box just changes meaning.
          const before = computeSplit(state).items.find((r) => r.id === item.id);
          item.mode = mode;
          if (before && item.price.trim() !== '') item.price = centsToInput(mode === 'total' ? before.line : before.unit);
          commit({ structure: true });
        },
      }, mode),
    ),
  );

  const everyone = state.people.length > 0 && state.people.every((p) => item.people.includes(p.id));
  const chips = h('div', { class: 'chips' },
    h('button', {
      type: 'button',
      class: `chip all ${everyone ? 'on' : ''}`,
      onclick: () => {
        item.people = everyone ? [] : state.people.map((p) => p.id);
        commit({ structure: true });
      },
    }, 'Everyone'),
    state.people.map((p) =>
      h('button', {
        type: 'button',
        class: `chip ${item.people.includes(p.id) ? 'on' : ''}`,
        'data-person': p.id,
        'aria-pressed': String(item.people.includes(p.id)),
        onclick: () => {
          item.people = item.people.includes(p.id)
            ? item.people.filter((id) => id !== p.id)
            : [...item.people, p.id];
          commit({ structure: true });
        },
      }, labelFor(p.id)),
    ),
  );

  return h('li', { class: 'item', 'data-item': item.id },
    h('div', { class: 'item-main' },
      h('input', {
        type: 'text',
        value: item.name,
        placeholder: 'Item name',
        'aria-label': 'Item name',
        autocomplete: 'off',
        class: 'name',
        oninput: (e) => {
          item.name = e.target.value;
          commit();
        },
      }),
      h('label', { class: 'qty-wrap' }, '×', qty),
      h('span', { class: 'money-field dollar' }, price),
      modeSeg,
      h('button', {
        type: 'button',
        class: 'icon',
        title: 'Remove item',
        'aria-label': 'Remove item',
        onclick: () => removeItem(item.id),
      }, '×'),
    ),
    h('div', { class: 'item-sub' },
      chips,
      h('span', { class: 'sub-right' },
        h('span', { class: 'hint', 'data-hint': item.id }),
        h('button', {
          type: 'button',
          class: `link ${item.uneven ? 'on' : ''}`,
          'aria-pressed': String(item.uneven),
          title: 'Split this item by counts, e.g. 2 beers for Ann, 1 for Bo',
          onclick: () => {
            item.uneven = !item.uneven;
            commit({ structure: true });
          },
        }, 'Uneven'),
      ),
    ),
    item.uneven ? sharesRow(item) : null,
  );
}

/** −/+ counts for each person on an unevenly split item. */
function sharesRow(item) {
  const sharers = state.people.filter((p) => item.people.includes(p.id));
  if (sharers.length === 0) return h('div', { class: 'shares empty' }, 'Pick who shared this item first.');
  const setWeight = (id, value) => {
    item.weights[id] = value;
    commit();
  };
  return h('div', { class: 'shares' },
    sharers.map((p) => {
      const input = h('input', {
        type: 'text',
        inputmode: 'decimal',
        autocomplete: 'off',
        value: item.weights[p.id] ?? '1',
        'aria-label': `${labelFor(p.id)}'s share count`,
        onfocus: (e) => selectAll(e.target),
        oninput: (e) => {
          markValidity(e.target);
          setWeight(p.id, e.target.value);
        },
      });
      const step = (delta) => () => {
        const now = parseNumber(input.value);
        const next = Math.max(0, (Number.isFinite(now) ? now : 1) + delta);
        input.value = String(Math.round(next * 100) / 100);
        markValidity(input);
        setWeight(p.id, input.value);
      };
      return h('span', { class: 'share' },
        h('span', { class: 'share-name' }, labelFor(p.id)),
        h('button', { type: 'button', class: 'step', 'aria-label': `One less for ${labelFor(p.id)}`, onclick: step(-1) }, '−'),
        input,
        h('button', { type: 'button', class: 'step', 'aria-label': `One more for ${labelFor(p.id)}`, onclick: step(1) }, '+'),
      );
    }),
  );
}

function addItem() {
  state.items.push(blankItem(state.people));
  commit({ structure: true });
  $('#items').lastElementChild?.querySelector('.name')?.focus();
}

function removeItem(id) {
  state.items = state.items.filter((it) => it.id !== id);
  commit({ structure: true });
}

// ---------- extras ----------

function initExtras() {
  const title = $('#title');
  title.value = state.title;
  title.addEventListener('input', () => {
    state.title = title.value;
    document.title = state.title ? `${state.title} · Bill Splitter` : 'Bill Splitter';
    save(state);
  });

  for (const key of ['tax', 'tip']) {
    moneyInput($(`#${key}`), {
      get: () => state[key].value,
      set: (v) => (state[key].value = v),
      percent: () => state[key].mode === 'percent',
    });
    document.querySelectorAll(`.seg[data-for="${key}"] button`).forEach((btn) =>
      btn.addEventListener('click', () => {
        state[key].mode = btn.dataset.mode;
        commit();
        renderExtras();
      }),
    );
  }
  for (const key of ['fees', 'discount']) {
    moneyInput($(`#${key}`), { get: () => state[key], set: (v) => (state[key] = v) });
  }

  document.querySelectorAll('#tip-presets [data-tip]').forEach((btn) =>
    btn.addEventListener('click', () => {
      state.tip.mode = 'percent';
      state.tip.value = btn.dataset.tip;
      $('#tip').value = btn.dataset.tip;
      markValidity($('#tip'));
      commit();
      renderExtras();
    }),
  );
  document.querySelectorAll('[data-split] button').forEach((btn) =>
    btn.addEventListener('click', () => {
      state.evenly[btn.closest('[data-split]').dataset.split] = btn.dataset.even === 'true';
      commit();
      renderExtras();
    }),
  );
  $('#tip-posttax').addEventListener('change', (e) => {
    state.tip.base = e.target.checked ? 'posttax' : 'pretax';
    commit();
  });

  $('#payer').addEventListener('change', (e) => {
    state.payer = e.target.value || null;
    commit();
  });
}

/** Sync extras controls to state (after a reset, a loaded link, or a mode change). */
function renderExtras() {
  $('#title').value = state.title;
  document.title = state.title ? `${state.title} · Bill Splitter` : 'Bill Splitter';
  for (const key of ['tax', 'tip']) {
    const input = $(`#${key}`);
    if (document.activeElement !== input) input.value = state[key].value;
    const isPct = state[key].mode === 'percent';
    input.parentElement.classList.toggle('dollar', !isPct);
    input.parentElement.classList.toggle('percent', isPct);
    input.placeholder = isPct ? '0' : '0.00';
    document.querySelectorAll(`.seg[data-for="${key}"] button`).forEach((b) => {
      const on = b.dataset.mode === state[key].mode;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    });
    markValidity(input);
  }
  for (const key of ['fees', 'discount']) {
    $(`#${key}`).value = state[key];
    markValidity($(`#${key}`));
  }
  $('#tip-posttax').checked = state.tip.base === 'posttax';
  document.querySelectorAll('[data-split]').forEach((group) => {
    const even = state.evenly[group.dataset.split] === true;
    group.querySelectorAll('button').forEach((b) => {
      const on = (b.dataset.even === 'true') === even;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    });
  });
  const tipPct = state.tip.mode === 'percent' ? parseNumber(state.tip.value) : NaN;
  document.querySelectorAll('#tip-presets [data-tip]').forEach((b) => {
    b.classList.toggle('on', Number(b.dataset.tip) === tipPct || (b.dataset.tip === '0' && state.tip.value === '' ));
  });
}

function renderPayer() {
  const select = $('#payer');
  select.replaceChildren(
    h('option', { value: '' }, '— nobody yet —'),
    ...state.people.map((p, i) => h('option', { value: p.id }, personLabel(p, i))),
  );
  select.value = state.payer ?? '';
}

// ---------- results ----------

/**
 * When the total can't be split evenly (e.g. $10 between 3), someone has to take the extra 1¢.
 * Show who it landed on and let the user pick someone else from the tied people.
 */
function renderPenny(penny) {
  const box = $('#penny');
  box.hidden = !penny;
  if (!penny) return;

  const names = penny.candidates.map(labelFor);
  const between = names.length === 2 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  const [first, ...others] = penny.receivers;
  const select = h('select', {
    'aria-label': 'Who takes the extra penny',
    onchange: (e) => {
      state.pennyTo = e.target.value;
      commit();
    },
  }, penny.candidates.map((id) => h('option', { value: id }, labelFor(id))));
  select.value = first;

  box.replaceChildren(
    `${penny.cents}¢ can't be split evenly between ${between}. `,
    penny.cents > 1 ? 'Extra pennies go to ' : 'The extra penny goes to ',
    select,
    others.length ? ` and ${others.map(labelFor).join(', ')}.` : '.',
  );
}

// Which person cards are expanded, so re-rendering on every keystroke doesn't collapse them.
const openResults = new Set();

function renderResults() {
  const r = computeSplit(state);

  // Per-item hints show the number you didn't type: the line total for "each", unit price for "total".
  for (const it of r.items) {
    const el = document.querySelector(`[data-hint="${it.id}"]`);
    if (!el) continue;
    const item = state.items.find((x) => x.id === it.id);
    const priceHint = !item.price.trim() || it.qty === 1
      ? ''
      : item.mode === 'each'
        ? `= ${formatCents(it.line)} total`
        : `= ${formatCents(it.unit)} each`;
    // Counts that don't match the quantity still work (they're used as ratios), but it's often a typo.
    const counted = item.uneven
      ? item.people.filter((id) => state.people.some((p) => p.id === id)).reduce((a, id) => a + itemWeight(item, id), 0)
      : null;
    const countHint = counted !== null && it.qty > 1 && Number.isInteger(it.qty) && Math.abs(counted - it.qty) > 1e-9
      ? `counts add to ${Math.round(counted * 100) / 100}, qty is ${it.qty}`
      : '';
    el.textContent = [priceHint, countHint].filter(Boolean).join(' · ');
    el.closest('.item').classList.toggle('unassigned', !it.assigned && it.line !== 0);
  }

  const row = (label, cents, cls = '') =>
    cents === 0 && cls !== 'grand' && label !== 'Subtotal' ? [] : [h('dt', { class: cls }, label), h('dd', { class: cls }, formatCents(cents))];
  $('#totals').replaceChildren(
    ...row('Subtotal', r.subtotal),
    ...row('Discount', -r.discount),
    ...row('Tax', r.tax),
    ...row('Tip', r.tip),
    ...row('Fees', r.fees),
    ...row('Total', r.total, 'grand'),
  );

  const warning = $('#warning');
  warning.hidden = r.unassigned === 0;
  warning.textContent = `${formatCents(r.unassigned)} of items aren't assigned to anyone and aren't in the total.`;

  renderPenny(r.penny);

  const payer = state.payer;
  $('#results').replaceChildren(
    ...r.people.map((p) => {
      const name = labelFor(p.id);
      let owes = null;
      if (payer && p.total !== 0) {
        owes = p.id === payer
          ? h('span', { class: 'owes paid' }, 'paid the bill')
          : h('span', { class: 'owes' }, `owes ${labelFor(payer)}`);
      }
      return h('li', { class: 'result' },
        h('details', {
          open: openResults.has(p.id),
          ontoggle: (e) => (e.target.open ? openResults.add(p.id) : openResults.delete(p.id)),
        },
          h('summary', {},
            h('span', { class: 'who' }, name, owes),
            h('span', { class: 'amt' }, formatCents(p.total)),
          ),
          h('table', { class: 'breakdown' },
            h('tbody', {},
              p.items.map((it) =>
                h('tr', {},
                  h('td', {}, it.name, it.portion ? h('small', {}, ` ${it.portion}`) : it.sharedWith > 1 ? h('small', {}, ` ÷${it.sharedWith}`) : null),
                  h('td', {}, formatCents(it.cents)),
                ),
              ),
              p.discount ? h('tr', { class: 'adj' }, h('td', {}, 'Discount'), h('td', {}, formatCents(-p.discount))) : null,
              p.tax ? h('tr', { class: 'adj' }, h('td', {}, 'Tax'), h('td', {}, formatCents(p.tax))) : null,
              p.tip ? h('tr', { class: 'adj' }, h('td', {}, 'Tip'), h('td', {}, formatCents(p.tip))) : null,
              p.fees ? h('tr', { class: 'adj' }, h('td', {}, 'Fees'), h('td', {}, formatCents(p.fees))) : null,
              p.rounding ? h('tr', { class: 'adj' }, h('td', {}, 'Rounding'), h('td', {}, `${p.rounding > 0 ? '+' : '−'}${Math.abs(p.rounding)}¢`)) : null,
              p.items.length === 0 ? h('tr', {}, h('td', { colspan: 2 }, 'Nothing assigned yet')) : null,
            ),
          ),
        ),
        venmoActions(p),
      );
    }),
  );
  renderVenmoHint(r);
}

const personById = (id) => state.people.find((p) => p.id === id);
const venmoNote = () => state.title.trim() || 'Bill split';

/**
 * Venmo buttons under a person's card, once a payer is picked:
 *  - "Request" for the payer to send to this person (needs this person's username);
 *  - "Pay" for this person to pay the payer (needs the payer's username).
 */
function venmoActions(p) {
  const payerId = state.payer;
  if (!payerId || p.id === payerId || p.total <= 0) return null;
  const payerName = labelFor(payerId);
  const request = venmoLink('charge', personById(p.id)?.venmo, p.total, venmoNote());
  const pay = venmoLink('pay', personById(payerId)?.venmo, p.total, venmoNote());
  if (!request && !pay) return null;
  const link = (href, text, title) => h('a', { class: 'venmo-btn', href, target: '_blank', rel: 'noopener', title }, text);
  return h('div', { class: 'venmo-actions' },
    request ? link(request, `Request ${formatCents(p.total)} on Venmo`, `For ${payerName}: opens Venmo to request this from ${labelFor(p.id)}`) : null,
    pay ? link(pay, `Pay ${payerName} on Venmo`, `For ${labelFor(p.id)}: opens Venmo to pay ${payerName}`) : null,
  );
}

/** Nudge toward adding usernames when a payer is picked but no Venmo links can be made yet. */
function renderVenmoHint(r) {
  const hint = $('#venmo-hint');
  const owing = r.people.filter((p) => p.id !== state.payer && p.total > 0);
  const payerHas = !!cleanUsername(personById(state.payer)?.venmo);
  const anyRequest = owing.some((p) => cleanUsername(personById(p.id)?.venmo));
  hint.hidden = !state.payer || owing.length === 0 || payerHas || anyRequest;
  hint.textContent = state.payer
    ? `Add ${labelFor(state.payer)}'s Venmo username (under their name) to get pay links for everyone, or add others' usernames to request from them.`
    : '';
}

function renderLists() {
  renderPeople();
  renderItems();
  renderPayer();
}

function renderAll() {
  renderLists();
  renderExtras();
  renderResults();
}

// ---------- sharing ----------

function summaryText() {
  const r = computeSplit(state);
  const lines = [`${state.title.trim() || 'Bill'} — total ${formatCents(r.total)}`];
  const payerName = state.payer ? labelFor(state.payer) : null;
  const payerVenmo = state.payer ? personById(state.payer)?.venmo : '';
  for (const p of r.people) {
    const name = labelFor(p.id);
    let suffix = '';
    if (payerName && p.id !== state.payer && p.total !== 0) {
      // With the payer's username, each line gets a one-tap link to pay them that exact amount.
      const pay = venmoLink('pay', payerVenmo, p.total, venmoNote());
      suffix = pay ? ` → pay ${payerName} on Venmo: ${pay}` : ` → owes ${payerName}`;
    }
    if (p.id === state.payer) suffix = ' (paid)';
    lines.push(`${name}: ${formatCents(p.total)}${suffix}`);
  }
  return lines.join('\n');
}

async function copyText(text, message) {
  try {
    await navigator.clipboard.writeText(text);
    toast(message);
  } catch {
    // Clipboard can be blocked (http, old browsers): show the text so it can be copied by hand.
    window.prompt('Copy this:', text);
  }
}

let toastTimer;
function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

// ---------- wire up ----------

$('#add-person').addEventListener('click', addPerson);
$('#add-item').addEventListener('click', addItem);
$('#copy').addEventListener('click', () => copyText(summaryText(), 'Summary copied'));
$('#share').addEventListener('click', () => {
  const url = `${location.origin}${location.pathname}#s=${encodeShare(state)}`;
  copyText(url, 'Link copied — anyone with it gets a copy of this bill');
});
$('#reset').addEventListener('click', () => {
  if (!confirm('Start a new bill? This clears the current one.')) return;
  state = defaultState();
  save(state);
  renderAll();
});
// Another tab edited the bill: follow along instead of overwriting it later.
window.addEventListener('storage', (e) => {
  if (e.key && e.key.startsWith('bill-splitter') && e.newValue) {
    state = normalize(JSON.parse(e.newValue));
    renderAll();
  }
});

const isBlank = (it) => !it.name.trim() && !it.price.trim();

initImport({
  hasItems: () => state.items.some((it) => !isBlank(it)),
  onApply: ({ items, extras, replace, subject }) => {
    const kept = replace ? [] : state.items.filter((it) => !isBlank(it));
    // Receipts list line totals, so import in "total" mode; the each-price shows as a hint.
    const added = items.map((it) => ({
      ...blankItem(state.people),
      name: it.name,
      qty: it.qty,
      price: centsToInput(it.cents),
      mode: 'total',
    }));
    state.items = [...kept, ...added];
    if (state.items.length === 0) state.items.push(blankItem(state.people));
    // Replacing means a fresh bill from this receipt: drop extras it doesn't mention.
    if (replace) {
      state.tax = { ...state.tax, value: '' };
      state.tip = { ...state.tip, value: '' };
      state.fees = '';
      state.discount = '';
    }
    // Receipts state tax and tip in dollars, so switch those boxes to $ amounts.
    if ('tax' in extras) state.tax = { ...state.tax, mode: 'amount', value: centsToInput(extras.tax) };
    if ('tip' in extras) state.tip = { ...state.tip, mode: 'amount', value: centsToInput(extras.tip) };
    if ('fees' in extras) state.fees = centsToInput(extras.fees);
    if ('discount' in extras) state.discount = centsToInput(extras.discount);
    if (!state.title.trim() && subject) state.title = subject.replace(/^(re|fwd?):\s*/i, '').slice(0, 80);
    save(state);
    renderAll();
    toast(`Added ${added.length} item${added.length === 1 ? '' : 's'} — tap names to say who had what`);
  },
});

initExtras();
renderAll();
save(state);
