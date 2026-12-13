// Entrada do Worker (Cloudflare Workers com arquivos estáticos).
// /api/* vai para a API do CareLife; o resto são os arquivos do app (index.html, js, css, ícones).
import { onRequest } from '../functions/api/[[path]].js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return onRequest({ request, env });
    return env.ASSETS.fetch(request);
  },
};
