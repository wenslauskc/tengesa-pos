// Paynow Zimbabwe integration (EcoCash, OneMoney, InnBucks express checkout + web checkout for cards/ZimSwitch).
// Docs: https://developers.paynow.co.zw
import crypto from 'node:crypto';

const INIT_URL = 'https://www.paynow.co.zw/interface/initiatetransaction';
const REMOTE_URL = 'https://www.paynow.co.zw/interface/remotetransaction';

export function createPaynow({ integrationId, integrationKey, authEmail, resultUrl, returnUrl }) {
  const enabled = Boolean(integrationId && integrationKey);

  function hashValues(values) {
    return crypto.createHash('sha512').update(values.join('') + integrationKey, 'utf8').digest('hex').toUpperCase();
  }

  function parse(text) {
    const params = new URLSearchParams(text);
    const out = {};
    const values = [];
    let hash = '';
    for (const [k, v] of params) {
      if (k.toLowerCase() === 'hash') hash = v;
      else { out[k.toLowerCase()] = v; values.push(v); }
    }
    out._valid = hash ? hashValues(values) === hash.toUpperCase() : false;
    return out;
  }

  async function post(url, fields) {
    const values = fields.map(([, v]) => String(v));
    const body = new URLSearchParams([...fields.map(([k, v]) => [k, String(v)]), ['hash', hashValues(values)]]);
    const res = await fetch(url, { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
    return parse(await res.text());
  }

  // method: 'ecocash' | 'onemoney' | 'innbucks' | 'web'
  async function initiate({ reference, amount, info, method, phone, email }) {
    const fields = [
      ['id', integrationId],
      ['reference', reference],
      ['amount', Number(amount).toFixed(2)],
      ['additionalinfo', info],
      ['returnurl', returnUrl],
      ['resulturl', resultUrl],
      ['authemail', authEmail || email || ''],
    ];
    let r;
    if (method === 'web') {
      fields.push(['status', 'Message']);
      r = await post(INIT_URL, fields);
    } else {
      fields.push(['phone', phone], ['method', method], ['status', 'Message']);
      r = await post(REMOTE_URL, fields);
    }
    if (String(r.status).toLowerCase() !== 'ok') {
      return { ok: false, error: r.error || 'Paynow rejected the request' };
    }
    if (!r._valid) return { ok: false, error: 'Invalid response signature from Paynow' };
    return {
      ok: true,
      pollUrl: r.pollurl,
      redirectUrl: r.browserurl || null,
      instructions: r.instructions || null,
      innbucksCode: r.authorizationcode || null,
    };
  }

  async function poll(pollUrl) {
    const res = await fetch(pollUrl, { method: 'POST' });
    return interpret(parse(await res.text()));
  }

  function interpret(r) {
    const s = String(r.status || '').toLowerCase();
    return {
      valid: r._valid,
      reference: r.reference,
      paynowReference: r.paynowreference,
      amount: Number(r.amount || 0),
      status: s,
      paid: ['paid', 'awaiting delivery', 'delivered'].includes(s),
      failed: ['cancelled', 'failed', 'disputed', 'refunded'].includes(s),
      pollUrl: r.pollurl,
    };
  }

  return { enabled, initiate, poll, parseResult: (text) => interpret(parse(text)) };
}
