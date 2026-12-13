// Tela de emergência: dados críticos e ligações com confirmação.
import { ctx, on } from '../core/ctx.js';
import { esc, telHref, ageFrom } from '../core/util.js';
import { icon } from '../ui/icons.js';
import { sheet, copyText, toast } from '../ui/kit.js';
import { avatar } from './patients.js';

const S = () => ctx.store;
const PUBLIC = [['192', 'SAMU', 'Emergência médica'], ['193', 'Bombeiros', 'Resgate e incêndio'], ['190', 'Polícia', 'Segurança']];

on('sos', (ds) => {
  const pats = S().activePatients();
  const pid = ds.id || (pats.length === 1 ? pats[0].id : '');
  if (pid) return openEmergency(pid);
  const sh = sheet({
    title: 'Emergência', cls: 'emergency',
    body: `<p class="sos-banner">${icon('alert')} Em situação de risco à vida, ligue imediatamente para o SAMU (192).</p>
      ${callGrid()}
      ${pats.length ? `<h3 class="sub">Qual paciente?</h3><ul class="pick">${pats.map((p) => `<li><button data-pick="${esc(p.id)}">${avatar(p)}<strong>${esc(p.name)}</strong>${icon('next')}</button></li>`).join('')}</ul>` : ''}`,
  });
  sh.el.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', () => { sh.close(); openEmergency(b.dataset.pick); }));
  bindCalls(sh.el);
});

const callGrid = () => `<div class="call-grid">${PUBLIC.map(([n, l, d]) => `<button class="call ${n === '192' ? 'main' : ''}" data-call="${n}" data-label="${esc(l)}"><b>${n}</b><span>${l}</span><small>${d}</small></button>`).join('')}</div>`;

function bindCalls(root) {
  root.querySelectorAll('[data-call]').forEach((b) => b.addEventListener('click', () => confirmCall(b.dataset.call, b.dataset.label)));
}

function confirmCall(number, label) {
  const sh = sheet({
    title: `Ligar para ${label}?`, cls: 'small emergency',
    body: `<p class="big-number">${esc(number)}</p><p class="muted">Confirme para iniciar a ligação. Se o seu aparelho não abrir o discador, disque o número acima.</p>`,
    foot: `<button class="btn ghost" data-close>Cancelar</button><a class="btn sos lg" href="${esc(telHref(number))}" data-dial>${icon('phone')} Ligar agora</a>`,
  });
  sh.el.querySelector('[data-dial]').addEventListener('click', () => setTimeout(() => sh.close(), 300));
}

function emergencyText(p) {
  const s = S();
  const doc = s.byPatient('doctors', p.id).find((d) => d.primary) || s.byPatient('doctors', p.id)[0];
  const prio = s.byPatient('care', p.id).filter((c) => c.priority);
  return [
    `EMERGÊNCIA — ${p.name}${ageFrom(p.birthDate) != null ? `, ${ageFrom(p.birthDate)} anos` : ''}`,
    p.address && `Endereço: ${p.address}`,
    p.diseases && `Enfermidades: ${p.diseases}`,
    `Alergias: ${p.allergies || 'nenhuma informada'}`,
    p.bloodType && `Tipo sanguíneo: ${p.bloodType}`,
    p.healthPlan && `Plano: ${p.healthPlan}${p.planNumber ? ` nº ${p.planNumber}` : ''}`,
    doc && `Médico: ${doc.name}${doc.specialty ? ` (${doc.specialty})` : ''}${doc.phone ? ` ${doc.phone}` : ''}`,
    p.medicalNotes && `Observações: ${p.medicalNotes}`,
    ...prio.map((c) => `${c.category}: ${c.text}`),
  ].filter(Boolean).join('\n');
}

export function openEmergency(pid) {
  const s = S();
  const p = s.get('patients', pid);
  if (!p) return;
  const docs = s.byPatient('doctors', pid).sort((a, b) => (b.primary ? 1 : 0) - (a.primary ? 1 : 0));
  const cts = s.byPatient('contacts', pid).sort((a, b) => (b.first ? 1 : 0) - (a.first ? 1 : 0));
  const first = cts[0];
  const prio = s.byPatient('care', pid).filter((c) => c.priority);
  const kv = (k, v, cls = '') => `<div class="kv ${cls}"><dt>${esc(k)}</dt><dd>${esc(v || '—')}</dd></div>`;
  const sh = sheet({
    title: 'Emergência', cls: 'full emergency',
    body: `<p class="sos-banner">${icon('alert')} O CareLife não substitui os serviços de emergência. Em risco à vida, ligue já para o SAMU (192).</p>
    <div class="em-grid">
      <div class="em-actions">
        ${first ? `<button class="call contact main" data-call="${esc(first.phone)}" data-label="${esc(first.name)}"><b>${icon('phone')} ${esc(first.name)}</b><span>${esc(first.relation || 'Contato principal')} · ${esc(first.phone)}</span><small>Contato prioritário</small></button>` : '<p class="note">Nenhum contato de emergência cadastrado. Cadastre em Médicos e contatos.</p>'}
        ${callGrid()}
        ${cts.slice(1).length ? `<h3 class="sub">Outros contatos</h3><div class="call-list">${cts.slice(1).map((c) => `<button class="call contact" data-call="${esc(c.phone)}" data-label="${esc(c.name)}"><b>${esc(c.name)}</b><span>${esc(c.relation || '')} · ${esc(c.phone)}</span></button>${c.phone2 ? `<button class="call contact" data-call="${esc(c.phone2)}" data-label="${esc(c.name)} (secundário)"><b>${esc(c.name)} · 2º número</b><span>${esc(c.phone2)}</span></button>` : ''}`).join('')}</div>` : ''}
        ${first?.phone2 ? `<button class="call contact" data-call="${esc(first.phone2)}" data-label="${esc(first.name)} (secundário)"><b>${esc(first.name)} · 2º número</b><span>${esc(first.phone2)}</span></button>` : ''}
        ${docs.filter((d) => d.phone).map((d) => `<button class="call contact" data-call="${esc(d.phone)}" data-label="${esc(d.name)}"><b>${icon('steth')} ${esc(d.name)}</b><span>${esc(d.specialty || 'Médico')} · ${esc(d.phone)}</span></button>`).join('')}
        <button class="btn ghost lg block" data-loc>${icon('pin')} Compartilhar localização e dados</button>
      </div>
      <div class="em-info">
        <div class="em-person">${avatar(p, 'xl')}<div><h3>${esc(p.name)}</h3><p>${ageFrom(p.birthDate) != null ? `${ageFrom(p.birthDate)} anos` : ''}</p></div></div>
        <dl class="kvs">${kv('Endereço', p.address)}${kv('Alergias', p.allergies || 'Nenhuma informada', p.allergies ? 'hot' : '')}${kv('Enfermidades', p.diseases)}${kv('Tipo sanguíneo', p.bloodType)}
        ${kv('Plano de saúde', [p.healthPlan, p.planNumber && `nº ${p.planNumber}`].filter(Boolean).join(' · '))}
        ${kv('Médico responsável', docs[0] ? `${docs[0].name}${docs[0].specialty ? ` (${docs[0].specialty})` : ''}${docs[0].phone ? ` · ${docs[0].phone}` : ''}` : '')}
        ${kv('Informações médicas', p.medicalNotes)}${prio.map((c) => kv(c.category, c.text, 'hot')).join('')}</dl>
      </div>
    </div>`,
  });
  bindCalls(sh.el);
  sh.el.querySelector('[data-loc]').addEventListener('click', async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    let loc = '';
    try {
      const pos = await new Promise((res, rej) => {
        if (!navigator.geolocation) return rej(new Error('sem gps'));
        navigator.geolocation.getCurrentPosition(res, rej, { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 });
      });
      const { latitude: la, longitude: lo } = pos.coords;
      loc = `Localização atual: https://maps.google.com/?q=${la.toFixed(6)},${lo.toFixed(6)}`;
    } catch {
      toast('Localização do aparelho indisponível aqui. Copiamos o endereço cadastrado.', 'info', 5000);
    }
    b.disabled = false;
    copyText(emergencyText(p) + (loc ? `\n${loc}` : ''));
  });
}
