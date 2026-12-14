# bill-splitter

Split a bill by item, with tax, tip, fees and discounts shared fairly. Static site — no server, no database.

**Live:** https://sheldor14.github.io/bill-splitter/

## Features

- **Price boxes that behave**: clicking one selects it so typing replaces the value (no stray leading `0`), `$` and commas are ignored, and it tidies to `12.50` when you leave it.
- **Unit price or line total**: each item has an *each / total* toggle; the other number is shown underneath (`= $6.50 each`). Flipping the toggle keeps the same line total.
- **Math in any money box**: `3*4.50`, `12.99+2`, `(40-5)/2`.
- **Import a receipt**: paste the text of an order email or receipt, drop a saved email (`.eml`), or take/upload a photo (read on your device with [Tesseract.js](https://github.com/naptha/tesseract.js), nothing is uploaded). You review and fix the items, tax, tip, fees and discount before they're added, and it tells you whether everything matches the receipt's total.
- **Shared items**: tap people's names on an item (or *Everyone*) to split it between them.
- **Uneven shares**: turn on *Uneven* for an item to give people counts — 2 beers for Ann, 1 for Bo, or half portions.
- **Tax & tip as % or $**, tip presets (15/18/20/22%), and an option to tip on the after-tax total.
- **Fees and discounts.** Tax, fees and discount each have a *by order / evenly* switch (evenly by default; evenly = equal among people who ordered something). An even discount never takes anyone below $0. Tip is always shared by order.
- **Fair pennies**: each person's total is rounded once at the end (not per item), so nobody is more than 1¢ off their exact share and the shares add up to the real total. When a penny truly can't split evenly (like $10 between 3), the summary says so and lets you pick who takes it; each breakdown shows a *Rounding* line.
- **Who paid**: pick the payer and each card says who owes them.
- **Venmo links**: add Venmo usernames under people's names. The payer gets a *Request* button for each person, and everyone gets a *Pay* button (and a link in the copied summary) that opens Venmo with the exact amount and the bill name filled in, set to private. Venmo's API is closed to new apps, so these use Venmo's [payment links](https://venmo.com/paymentlinks); nothing is sent until you confirm in Venmo.
- **Per-person breakdown**: expand anyone to see their items, tax and tip.
- **Share link**: the whole bill is packed into the URL, so whoever opens it gets a copy — no account or server.
- **Copy summary**: plain-text totals ready to paste into a group chat.
- **Autosave** in the browser (localStorage), and keyboard-fast entry: Enter in a price box adds the next item; Enter in a name adds the next person.
- Light/dark mode follows your system; works on phones.

## Run locally

ES modules don't load from `file://`, so serve the folder:

```powershell
python -m http.server 8765
```

Then open http://localhost:8765.

## Tests

The split math lives in `js/money.js` and `js/split.js` with no DOM, so it's tested in Node (18+):

```powershell
npm test
```

## Layout

| File | What it does |
| --- | --- |
| `index.html`, `css/style.css` | Page and styles |
| `js/money.js` | Parsing/formatting prices in cents, the arithmetic evaluator, penny-exact rounding (`roundShares`) |
| `js/split.js` | Turns the bill into per-person totals |
| `js/state.js` | Default bill, localStorage, share-link encoding |
| `js/venmo.js` | Venmo payment-link builder |
| `js/receipt.js` | Receipt text and `.eml` parsing (pure, tested) |
| `js/import.js` | Import dialog, photo reading, review step |
| `js/app.js` | UI wiring |
