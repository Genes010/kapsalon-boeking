// Online betalen via Mollie (iDEAL, Bancontact, creditcard, ...). Alleen op de server.
// Zet MOLLIE_API_KEY (test_... om te proberen, live_... voor echt) en PUBLIC_URL (voor de webhook).
const API = 'https://api.mollie.com/v2';

export function mollieFromEnv(env = process.env, fetchFn = globalThis.fetch) {
  const key = env.MOLLIE_API_KEY || '';
  if (!key) return null;
  async function call(method, path, body) {
    const r = await fetchFn(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.detail || data.title || `Mollie gaf fout ${r.status}`);
    return data;
  }
  return {
    test: key.startsWith('test_'),
    /** Betaling aanmaken; geeft { id, checkout_url } */
    async create({ amount_cents, description, redirectUrl, webhookUrl, token }) {
      const body = {
        amount: { currency: 'EUR', value: (amount_cents / 100).toFixed(2) },
        description: String(description || 'Betaling').slice(0, 255),
        redirectUrl,
        metadata: { token },
      };
      // Mollie kan een webhook op localhost niet bereiken en weigert die dan
      if (webhookUrl && !/\/\/(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(webhookUrl)) body.webhookUrl = webhookUrl;
      const p = await call('POST', '/payments', body);
      return { id: p.id, status: p.status, checkout_url: p._links?.checkout?.href || null };
    },
    /** Terugstorten (helemaal of een deel); geeft { id, status } */
    async refund(id, amount_cents, description) {
      const r = await call('POST', `/payments/${encodeURIComponent(id)}/refunds`, {
        amount: { currency: 'EUR', value: (amount_cents / 100).toFixed(2) },
        description: String(description || 'Terugbetaling').slice(0, 140),
      });
      return { id: r.id, status: r.status };
    },
    /** Status opvragen: open, pending, authorized, paid, failed, canceled, expired */
    async status(id) {
      const p = await call('GET', `/payments/${encodeURIComponent(id)}`);
      return p.status;
    },
  };
}
