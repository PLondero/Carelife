// Motor de lembretes em primeiro plano: avisos na tela, som e notificação do navegador
// (quando permitida). Verifica a cada 30 s enquanto o CareLife estiver aberto.
import { ctx } from './ctx.js';
import { esc, ymd, hm, toMin, addDays } from './util.js';
import { icon } from '../ui/icons.js';
import { agendaFor, APPT_KINDS } from '../domain/schedule.js';

const SEEN_KEY = 'carelife-reminded';
let seen = new Set();
let audio;

function loadSeen() {
  try {
    const raw = JSON.parse(sessionStorage.getItem(SEEN_KEY) || '{}');
    seen = new Set(raw.date === ymd() ? raw.keys : []);
  } catch { seen = new Set(); }
}
function saveSeen() { try { sessionStorage.setItem(SEEN_KEY, JSON.stringify({ date: ymd(), keys: [...seen] })); } catch {} }

export function notifPermission() {
  try { return 'Notification' in window ? Notification.permission : 'unsupported'; } catch { return 'unsupported'; }
}
export async function requestNotif() {
  try { return await Notification.requestPermission(); } catch { return 'unsupported'; }
}

/** O navegador só libera áudio depois de um toque do usuário. */
export function unlockAudio() {
  if (audio) return;
  try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch {}
}
function beep() {
  if (!audio || !ctx.store.prefs().sound) return;
  try {
    const t = audio.currentTime;
    for (const [i, f] of [[0, 880], [0.22, 660]]) {
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = f; o.connect(g); g.connect(audio.destination);
      g.gain.setValueAtTime(0.0001, t + i); g.gain.exponentialRampToValueAtTime(0.25, t + i + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + i + 0.2);
      o.start(t + i); o.stop(t + i + 0.22);
    }
  } catch {}
}

function show(r) {
  const box = document.getElementById('reminders');
  const el = document.createElement('div');
  el.className = `reminder ${r.tone || ''}`;
  el.setAttribute('role', 'alert');
  el.innerHTML = `${icon(r.icon)}<div><strong>${esc(r.title)}</strong><span>${esc(r.text)}</span></div>
    ${r.act ? `<button class="btn sm primary" ${r.act}>Abrir</button>` : ''}<button class="icon-btn" data-dismiss aria-label="Dispensar">${icon('x')}</button>`;
  el.addEventListener('click', (e) => { if (e.target.closest('[data-dismiss]') || e.target.closest('[data-act]')) setTimeout(() => el.remove(), 0); });
  box.prepend(el);
  while (box.children.length > 4) box.lastElementChild.remove();
  beep();
  if (notifPermission() === 'granted' && document.visibilityState !== 'visible') {
    try { new Notification(r.title, { body: r.text, tag: r.key }); } catch {}
  }
}

function check() {
  const s = ctx.store;
  if (!s?.ready) return;
  const now = new Date();
  const today = ymd(now);
  const nowMin = toMin(hm(now));
  const p = s.prefs();
  const before = Number(p.remindBefore) || 0;
  const late = Number(p.lateAfter) || 30;
  const items = agendaFor(s, today, { now });
  const fire = (key, r) => { if (seen.has(key)) return; seen.add(key); saveSeen(); show({ key, ...r }); };
  const occ = (i) => `data-act="occ-open" data-key="${esc(i.key)}" data-pid="${esc(i.patientId)}" data-date="${esc(i.date)}" data-time="${esc(i.time)}"`;

  for (const i of items) {
    if (i.kind === 'appt' || !i.time) continue;
    if (i.kind === 'routine' && i.ref.remind === false) continue;
    const t = toMin(i.time);
    const who = i.patient.name.split(' ')[0];
    // só avisa itens da última hora, para não disparar uma avalanche ao abrir o app
    if (i.status === 'pending' && nowMin >= t - before && nowMin <= t + late && nowMin - t < 60) {
      fire(`due:${i.key}`, { icon: i.kind === 'med' ? 'pill' : 'list', title: `${i.time} · ${i.title}`, text: `${who}${i.sub ? ` · ${i.sub}` : ''}`, act: occ(i) });
    }
    if (i.kind === 'med' && i.status === 'late' && nowMin - t < 180) {
      fire(`late:${i.key}`, { tone: 'danger', icon: 'alert', title: `Medicamento atrasado: ${i.title}`, text: `${who} · programado para ${i.time}, sem registro`, act: occ(i) });
    }
  }
  // compromissos com lembrete antecipado
  for (const a of s.all('appts')) {
    const rm = Number(a.remindMin) || 0;
    if (!rm || a.status === 'done' || a.status === 'canceled' || a.date < today || a.date > addDays(today, 3)) continue;
    const at = new Date(`${a.date}T${a.time || '08:00'}:00`);
    const diff = (at - now) / 60000;
    if (diff <= rm && diff > -30 && s.get('patients', a.patientId) && !s.get('patients', a.patientId).archived) {
      fire(`ap:${a.id}:${a.date}${a.time}`, { tone: 'info', icon: 'steth', title: `${APPT_KINDS[a.kind] || 'Compromisso'} ${a.date === today ? 'hoje' : 'em breve'} às ${a.time}`, text: `${s.get('patients', a.patientId).name.split(' ')[0]}${a.place ? ` · ${a.place}` : ''}`, act: `data-act="appt-edit" data-id="${esc(a.id)}"` });
    }
  }
  // relatório do dia
  if (nowMin >= toMin(p.reportHour || '19:00')) {
    const withItems = new Set(items.map((i) => i.patientId));
    for (const pt of s.activePatients()) {
      if (withItems.has(pt.id) && !s.get('reports', s.logId(pt.id, today))) {
        fire(`rep:${pt.id}`, { tone: 'warn', icon: 'report', title: 'Relatório do dia pendente', text: pt.name, act: `data-act="report-edit" data-pid="${esc(pt.id)}" data-date="${today}"` });
      }
    }
  }
}

let started = false;
export function startReminders() {
  loadSeen();
  if (started) { setTimeout(check, 1500); return; }
  started = true;
  setTimeout(check, 1500);
  setInterval(() => { check(); ctx.rerender({ soft: true }); }, 30000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { check(); ctx.rerender({ soft: true }); } });
}
