// Access control. Flocage Studio opens only with a user code (website, Windows app, Android app); the admin area,
// opened with the admin password, creates codes valid 7 days, 15 days, 1, 3, 6 or 12 months, or unlimited.
// A valid code is remembered on the device and checked again online in the background: a deleted or expired
// code closes the app. Without internet, a remembered code keeps working until its end date.
import { h, icon, I, modal, toast, confirmBox, seg } from './ui.js';
import { t, getLang } from './i18n.js';
import * as cloud from './cloud.js';

const KEY = 'fs.access';
const CHECK_EVERY = 20 * 60 * 1000; // online check of the remembered code (ms)

const loadSaved = () => { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; } };
const save = (r) => localStorage.setItem(KEY, JSON.stringify({ id: r.id, label: r.label, duration: r.duration, expiresAt: r.expiresAt, checkedAt: Date.now() }));
const forget = () => localStorage.removeItem(KEY);

let adminOpened = false; // the app was opened with the admin password (this session only)
let gate = null; // promise while the code screen is shown
let lastCheck = 0;

const fmtDate = (ms) => new Date(ms).toLocaleDateString(getLang() === 'en' ? 'en-GB' : 'fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
const fill = (s, o) => s.replace(/\{(\w+)\}/g, (m, k) => (k in o ? o[k] : m));
const ERR = { offline: 'errOffline', config: 'errConfig', denied: 'errDenied', password: 'errPassword', toomany: 'errTooMany', authoff: 'errAuthOff', session: 'errSession' };
const errText = (e) => t(ERR[e?.kind] || 'errServer');
const daysLeft = (r) => Math.max(0, Math.ceil((r.expiresAt - Date.now()) / 86400000));
const validityText = (r) => (r.expiresAt == null ? t('unlimitedAccess') : fill(t('validUntil'), { date: fmtDate(r.expiresAt) }));
const mono = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace";

// --------------------------------------------------------------------------------------------- start-up
// resolves once the app may open
export async function ensureAccess() {
  const s = loadSaved();
  if (s && !cloud.isExpired(s)) setTimeout(recheck, 1500);
  else await showGate(s ? 'expired' : '', s);
  setInterval(recheck, CHECK_EVERY);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - lastCheck > 5 * 60 * 1000) recheck();
  });
}

async function recheck() {
  if (adminOpened || gate) return;
  const s = loadSaved();
  if (!s) return showGate('');
  if (cloud.isExpired(s)) { forget(); return showGate('expired', s); }
  lastCheck = Date.now();
  let rec;
  try { rec = await cloud.lookupCode(s.id); } catch { return; } // offline or server trouble: keep working until the end date
  if (!rec) { forget(); return showGate('revoked'); }
  if (cloud.isExpired(rec)) { forget(); return showGate('expired', rec); }
  save(rec);
}

// ------------------------------------------------------------------------------------------ code screen
function showGate(reason = '', rec = null) {
  if (gate) return gate;
  gate = new Promise((resolve) => {
    const input = h('input.gate-input', {
      type: 'text', placeholder: 'XXXX-XXXX-XXXX', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false',
      maxLength: 14, 'aria-label': t('gateCode'), enterKeyHint: 'go',
    });
    const msg = h('div.gate-msg', { role: 'status' });
    const go = h('button.btn.primary.block', { type: 'submit' }, t('gateGo'));
    const form = h('form.gate-form', { novalidate: true }, h('label', {}, t('gateCode')), input, go, msg);
    const adminBtn = h('button.gate-link', { type: 'button' }, icon(I.lock, 14), t('admin'));
    const el = h('div.gate', {},
      h('div.gate-card', {},
        h('img.gate-logo', { src: './brand/pano-logo.png', alt: 'PANO sign’service' }),
        h('h1', {}, 'Flocage', h('b', {}, 'Studio')),
        h('p.muted', {}, t('gateSub')),
        form,
        adminBtn));
    const setMsg = (text, kind = 'err') => { msg.textContent = text; msg.className = `gate-msg ${kind}`; };
    if (reason === 'expired') setMsg(rec?.expiresAt ? fill(t('gateExpiredOn'), { date: fmtDate(rec.expiresAt) }) : t('gateExpired'));
    if (reason === 'revoked') setMsg(t('gateRevoked'));

    // the app behind (when a code ends during a session) must not react to keys or pasted images
    const trap = (e) => { if (!e.target.closest?.('.gate, .modal-back')) e.stopPropagation(); };
    window.addEventListener('keydown', trap, true);
    window.addEventListener('paste', trap, true);
    document.body.append(el);
    const done = () => {
      window.removeEventListener('keydown', trap, true);
      window.removeEventListener('paste', trap, true);
      el.remove();
      gate = null;
      resolve();
    };

    input.addEventListener('input', () => { input.value = cloud.formatCode(cloud.normalizeCode(input.value).slice(0, cloud.CODE_LEN)); });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = cloud.normalizeCode(input.value);
      if (id.length !== cloud.CODE_LEN) { setMsg(t('gateFormat')); input.focus(); return; }
      go.disabled = true;
      setMsg(t('gateChecking'), 'info');
      try {
        const r = await cloud.lookupCode(id);
        if (!r) setMsg(t('gateBad'));
        else if (cloud.isExpired(r)) setMsg(fill(t('gateExpiredOn'), { date: fmtDate(r.expiresAt) }));
        else {
          save(r);
          lastCheck = Date.now();
          done();
          toast(`${t('gateWelcome')} · ${validityText(r)}`, 3500);
          return;
        }
      } catch (err) { setMsg(errText(err)); }
      go.disabled = false;
      input.select();
    });
    adminBtn.addEventListener('click', () => openAdmin({ onOpenApp: () => { adminOpened = true; done(); } }));
    setTimeout(() => input.focus(), 60);
  });
  return gate;
}

// ----------------------------------------------------------------------------- "My access" (top bar key)
export function openAccount() {
  const s = loadSaved();
  const m = modal(t('access'));
  if (s) {
    m.body.append(
      h('div.muted', {}, t('yourCode')),
      h('div.acc-code', {}, cloud.formatCode(s.id)),
      s.label ? h('p', {}, s.label) : null,
      h('p', {}, validityText(s)));
  } else if (adminOpened) {
    m.body.append(h('p', {}, t('adminSession')));
  }
  const admin = h('button.btn', {}, icon(I.lock, 16), t('admin'));
  admin.onclick = () => { m.close(); openAdmin(); };
  const change = h('button.btn', {}, t('changeCode'));
  change.onclick = async () => {
    m.close();
    if (!(await confirmBox(t('changeCodeConfirm')))) return;
    forget();
    adminOpened = false;
    cloud.adminSignOut();
    showGate('');
  };
  const ok = h('button.btn.primary', {}, 'OK');
  ok.onclick = m.close;
  m.foot.append(admin, change, ok);
}

// ------------------------------------------------------------------------------------------- admin area
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); }
  catch {
    const ta = h('textarea', { style: { position: 'fixed', opacity: '0' } }, text);
    document.body.append(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
  toast(t('copied'));
}
const shareText = (r) => fill(t('shareMessage'), { code: cloud.formatCode(r.id), validity: validityText(r), url: cloud.SITE_URL });

export function openAdmin({ onOpenApp } = {}) {
  const m = modal(t('admin'));
  if (cloud.isAdmin()) { showPanel(m, onOpenApp); return; }
  const pw = h('input.adm-input', { type: 'password', autocomplete: 'current-password', 'aria-label': t('adminPassword') });
  const msg = h('div.gate-msg', { role: 'status' });
  const btn = h('button.btn.primary', { type: 'submit' }, t('adminLogin'));
  const form = h('form.admin-login', {}, h('label', {}, t('adminPassword')), h('div.admin-login-row', {}, pw, btn), msg);
  m.body.append(form);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!pw.value) { pw.focus(); return; }
    btn.disabled = true;
    msg.textContent = t('gateChecking'); msg.className = 'gate-msg info';
    try {
      await cloud.adminSignIn(pw.value);
      form.remove();
      showPanel(m, onOpenApp);
    } catch (err) {
      msg.textContent = errText(err); msg.className = 'gate-msg err';
      btn.disabled = false;
      pw.select();
    }
  });
  setTimeout(() => pw.focus(), 60);
}

function showPanel(m, onOpenApp) {
  m.el.classList.add('wide');
  let codes = [];
  let duration = '1m';

  // new code
  const label = h('input.adm-input', { type: 'text', placeholder: t('clientName'), maxLength: 80, 'aria-label': t('clientName') });
  const durSeg = seg(cloud.DURATIONS.map((d) => [d, t(`dur.${d}`)]), duration, (v) => { duration = v; }, 'small adm-dur');
  const create = h('button.btn.primary', {}, icon(I.plus, 16), t('createCode'));
  const created = h('div.adm-created.hidden');
  const newBox = h('div.adm-new', {},
    h('h4', {}, t('newCode')),
    label,
    h('div.adm-field', {}, h('span.muted', {}, t('validity')), durSeg),
    h('div', {}, create),
    created);

  // list
  const count = h('span.muted');
  const search = h('input.adm-input.adm-search', { type: 'search', placeholder: t('search'), 'aria-label': t('search') });
  const refresh = h('button.ib', { title: t('refresh') }, icon('<path d="M20 12a8 8 0 1 1-2.3-5.7L20 8"/><path d="M20 3v5h-5"/>'));
  const list = h('div.adm-list');
  const listMsg = h('div.gate-msg');
  m.body.append(newBox, h('div.adm-list-head', {}, h('h4', {}, t('codes')), count, h('div.grow'), search, refresh), listMsg, list);

  // footer
  const logout = h('button.btn.ghost', {}, t('adminLogout'));
  logout.onclick = () => { cloud.adminSignOut(); m.close(); };
  const close = h('button.btn', {}, t('close'));
  close.onclick = m.close;
  m.foot.append(logout, h('div.grow'), close);
  if (onOpenApp) {
    const open = h('button.btn.primary', {}, t('openApp'));
    open.onclick = () => { m.close(); onOpenApp(); };
    m.foot.append(open);
  }

  const fail = (err) => {
    if (err?.kind === 'session') { m.close(); toast(t('errSession')); openAdmin({ onOpenApp }); return; }
    listMsg.textContent = errText(err); listMsg.className = 'gate-msg err';
  };

  const statusPill = (r) => (cloud.isExpired(r)
    ? h('span.pill.off', {}, t('statusExpired'))
    : h('span.pill.on', {}, r.expiresAt == null ? t('statusActive') : daysLeft(r) === 1 ? t('dayLeft') : fill(t('daysLeft'), { n: daysLeft(r) })));

  function row(r) {
    const copy = h('button.ib', { title: t('copyCode') }, icon(I.copy, 15));
    copy.onclick = () => copyText(cloud.formatCode(r.id));
    const del = h('button.ib.adm-del', { title: t('delete') }, icon(I.trash, 16));
    del.onclick = async () => {
      if (!(await confirmBox(fill(t('deleteCodeConfirm'), { code: cloud.formatCode(r.id) })))) return;
      try {
        await cloud.deleteCode(r.id);
        codes = codes.filter((c) => c.id !== r.id);
        render();
        toast(t('codeDeleted'));
      } catch (err) { fail(err); }
    };
    const dur = t(`dur.${r.duration}`);
    const exp = r.expiresAt == null ? t('never') : fmtDate(r.expiresAt);
    return h('div.adm-item' + (cloud.isExpired(r) ? '.expired' : ''), {},
      h('div.c-code', {}, h('span', { style: { fontFamily: mono } }, cloud.formatCode(r.id)), copy),
      h('div.c-client', {}, r.label || h('span.muted', {}, '—')),
      h('div.c-dur', {}, dur),
      h('div.c-created', {}, r.createdAt ? fmtDate(r.createdAt) : ''),
      h('div.c-exp', {}, exp),
      h('div.c-meta.muted', {}, r.expiresAt == null ? dur : `${dur} · ${t('colExpires').toLowerCase()} ${exp}`),
      h('div.c-status', {}, statusPill(r)),
      h('div.c-del', {}, del));
  }

  function render() {
    const q = search.value.trim().toUpperCase();
    const qc = cloud.normalizeCode(q);
    const shown = q ? codes.filter((c) => c.label.toUpperCase().includes(q) || (qc && c.id.includes(qc))) : codes;
    const active = codes.filter((c) => !cloud.isExpired(c)).length;
    count.textContent = fill(t('codesCount'), { n: codes.length, a: active });
    list.replaceChildren(
      h('div.adm-item.head', {},
        h('div.c-code', {}, t('colCode')), h('div.c-client', {}, t('colClient')), h('div.c-dur', {}, t('validity')),
        h('div.c-created', {}, t('colCreated')), h('div.c-exp', {}, t('colExpires')), h('div.c-status', {}, t('colStatus')), h('div.c-del')),
      ...(shown.length ? shown.map(row) : [h('div.adm-empty.muted', {}, t('noCodes'))]));
  }

  async function reload() {
    refresh.disabled = true;
    listMsg.textContent = t('gateChecking'); listMsg.className = 'gate-msg info';
    try {
      codes = await cloud.listCodes();
      listMsg.textContent = ''; listMsg.className = 'gate-msg';
      render();
    } catch (err) { fail(err); }
    refresh.disabled = false;
  }

  create.onclick = async () => {
    create.disabled = true;
    try {
      const r = await cloud.createCode({ label: label.value, duration });
      codes.unshift(r);
      render();
      label.value = '';
      const copyCode = h('button.btn', {}, icon(I.copy, 16), t('copyCode'));
      copyCode.onclick = () => copyText(cloud.formatCode(r.id));
      const copyMsg = h('button.btn', {}, t('copyMessage'));
      copyMsg.onclick = () => copyText(shareText(r));
      created.replaceChildren(
        h('div', {},
          h('div.muted', {}, `${t('codeCreated')}${r.label ? ' · ' + r.label : ''}`),
          h('div.adm-created-code', { style: { fontFamily: mono } }, cloud.formatCode(r.id)),
          h('div.muted', {}, validityText(r))),
        h('div.grow'),
        copyCode, copyMsg);
      created.classList.remove('hidden');
    } catch (err) { fail(err); }
    create.disabled = false;
  };
  label.addEventListener('keydown', (e) => { if (e.key === 'Enter') create.click(); });
  search.addEventListener('input', render);
  refresh.onclick = reload;
  render();
  reload();
}
