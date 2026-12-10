// ============================================================
//  EDIT THIS FILE TO FIT YOUR NEEDS (the only file you edit)
// ============================================================

// The WhatsApp number that receives the report.
// Full international format: country code + number, no "+", no leading "0".
export const TARGET_NUMBER = '923008455470';

// Your checks. Each check is: { name, run: async () => ({ ok: true/false, detail: 'extra info' }) }
// `ok: true`  = check passed   |   `ok: false` = check failed
export const CHECKS = [
  {
    // EXAMPLE 1 — check a website is reachable:
    name: 'Website example.com is up',
    run: async () => {
      const res = await fetch('https://example.com', {
        method: 'HEAD',
        redirect: 'follow',
        signal: AbortSignal.timeout(15000),
      });
      return { ok: res.ok, detail: `HTTP ${res.status}` };
    },
  },
  /*
  // EXAMPLE 2 — check a value from an API (price, count, threshold, etc.):
  {
    name: 'API price is above 100',
    run: async () => {
      const data = await (await fetch('https://api.example.com/latest.json')).json();
      return { ok: data.price > 100, detail: `price=${data.price}` };
    },
  },

  // EXAMPLE 3 — check a page for (or against) specific text:
  {
    name: 'Item not sold out',
    run: async () => {
      const html = await (await fetch('https://store.example.com/item')).text();
      const soldOut = html.includes('SOLD OUT');
      return { ok: !soldOut, detail: soldOut ? 'item is SOLD OUT!' : 'item available' };
    },
  },

  // EXAMPLE 4 — check your own site serves the right content:
  {
    name: 'My site loads fast enough',
    run: async () => {
      const start = Date.now();
      const res = await fetch('https://yourdomain.com', { signal: AbortSignal.timeout(20000) });
      const ms = Date.now() - start;
      return { ok: res.ok && ms < 5000, detail: `${ms}ms, HTTP ${res.status}` };
    },
  },
  */
];
