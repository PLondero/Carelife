// Cliente HTTP da API do CareLife (Cloudflare Pages Functions em /api).
// Guarda o token da sessão e transforma respostas de erro em exceções com `code`.

let token = '';
let onSignedOut = null;

export const api = {
  setToken(t) { token = t || ''; },
  get token() { return token; },
  /** Chamado quando o servidor encerra a sessão (bloqueio, senha redefinida, expiração). */
  onSignedOut(fn) { onSignedOut = fn; },

  async call(method, path, data, { raw = false, binary = null } = {}) {
    const headers = {};
    if (token) headers.authorization = 'Bearer ' + token;
    let body;
    if (binary) { body = binary; headers['content-type'] = 'application/octet-stream'; }
    else if (data !== undefined) { body = JSON.stringify(data); headers['content-type'] = 'application/json'; }
    let r;
    try { r = await fetch('/api' + path, { method, headers, body, cache: 'no-store' }); }
    catch { throw Object.assign(new Error('Sem conexão com o servidor. Confira a internet e tente novamente.'), { code: 'unavailable' }); }
    if (r.ok) return raw ? r.blob() : r.json();
    let err = {};
    try { err = (await r.json()).error || {}; } catch {}
    const e = Object.assign(new Error(err.message || `Erro ${r.status} no servidor.`), { code: err.code || 'unavailable', status: r.status });
    if (r.status === 401 && token && onSignedOut) onSignedOut(e);
    throw e;
  },
  get: (p, o) => api.call('GET', p, undefined, o),
  post: (p, d) => api.call('POST', p, d ?? {}),
  put: (p, d) => api.call('PUT', p, d),
  patch: (p, d) => api.call('PATCH', p, d),
  del: (p) => api.call('DELETE', p),
};
