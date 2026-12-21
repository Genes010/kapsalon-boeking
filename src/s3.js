// Minimale S3-client (AWS Signature V4) voor back-ups naar S3-compatibele opslag:
// Cloudflare R2, Backblaze B2, Amazon S3, Scaleway, ... Zonder extra pakketten.
import crypto from 'node:crypto';

const sha256 = (d) => crypto.createHash('sha256').update(d).digest('hex');
const hmac = (k, d) => crypto.createHmac('sha256', k).update(d).digest();
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** Handtekening voor één verzoek; geeft de headers terug (inclusief Authorization) */
export function signV4({ method, url, headers = {}, body = '', accessKey, secretKey, region, service = 's3', date = new Date() }) {
  const u = new URL(url);
  const amzDate = date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const day = amzDate.slice(0, 8);
  const payloadHash = sha256(body);
  const all = { ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v).trim()])), host: u.host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate };
  const names = Object.keys(all).sort();
  const canonicalHeaders = names.map((k) => `${k}:${all[k]}\n`).join('');
  const signedHeaders = names.join(';');
  const path = u.pathname.split('/').map((p) => enc(decodeURIComponent(p))).join('/');
  const query = [...u.searchParams].map(([k, v]) => [enc(k), enc(v)]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join('&');
  const canonical = [method, path, query, canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const scope = `${day}/${region}/${service}/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join('\n');
  const key = hmac(hmac(hmac(hmac(`AWS4${secretKey}`, day), region), service), 'aws4_request');
  const signature = crypto.createHmac('sha256', key).update(toSign).digest('hex');
  delete all.host;
  return { ...all, authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}` };
}

/** Client voor één bucket. Paden in "path style": https://endpoint/bucket/key */
export function s3Client({ endpoint, bucket, accessKey, secretKey, region = 'auto', fetchFn = globalThis.fetch }) {
  const base = `${String(endpoint).replace(/\/+$/, '')}/${bucket}`;
  async function call(method, key, { query = '', body, headers = {} } = {}) {
    const url = `${base}/${key ? key.split('/').map(enc).join('/') : ''}${query ? `?${query}` : ''}`;
    const h = signV4({ method, url, headers, body: body || '', accessKey, secretKey, region });
    const res = await fetchFn(url, { method, headers: h, body });
    if (!res.ok && !(method === 'DELETE' && res.status === 404)) {
      const text = await res.text().catch(() => '');
      const code = text.match(/<Code>([^<]+)<\/Code>/)?.[1];
      throw new Error(`Externe opslag gaf fout ${res.status}${code ? ` (${code})` : ''}`);
    }
    return res;
  }
  return {
    async put(key, buf) { await call('PUT', key, { body: buf, headers: { 'content-type': 'application/octet-stream' } }); },
    async get(key) { return Buffer.from(await (await call('GET', key)).arrayBuffer()); },
    async del(key) { await call('DELETE', key); },
    /** Alle objecten onder een voorvoegsel: [{ key, size, modified }] */
    async list(prefix) {
      const out = [];
      let token = '';
      do {
        const q = new URLSearchParams({ 'list-type': '2', prefix });
        if (token) q.set('continuation-token', token);
        const xml = await (await call('GET', '', { query: q.toString() })).text();
        for (const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
          const tag = (t) => m[1].match(new RegExp(`<${t}>([^<]*)</${t}>`))?.[1] || '';
          out.push({ key: tag('Key').replace(/&amp;/g, '&'), size: Number(tag('Size')), modified: tag('LastModified') });
        }
        token = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? (xml.match(/<NextContinuationToken>([^<]+)</)?.[1] || '') : '';
      } while (token);
      return out;
    },
  };
}
