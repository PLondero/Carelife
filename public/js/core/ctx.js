// Contexto compartilhado entre as telas: store, navegação e registro de ações.
// Botões declaram data-act="nome"; a ação recebe (dataset, elemento, evento).

export const ctx = {
  store: null,
  route: { name: 'inicio', id: '' },
  ui: {}, // estado efêmero das telas (abas, filtros)
  rerender: () => {},
  go: (hash) => { if (location.hash !== '#' + hash) location.hash = hash; else ctx.rerender(); },
};

const actions = new Map();
export const on = (name, fn) => actions.set(name, fn);
export const runAction = (name, ds, el, ev) => actions.get(name)?.(ds, el, ev);
export const hasAction = (name) => actions.has(name);
