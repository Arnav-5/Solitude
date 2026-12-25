/* ===================== SOLITUDE ===================== */
if (!window.supabase || !window.SOLITUDE) { // part of the app did not download
  document.getElementById('app').innerHTML = `<div class="authwrap"><div class="card"><h1>Solitude</h1>
    <p class="muted">The app could not load fully. Check your connection and try again.</p>
    <button class="btn block" onclick="location.reload()">Try again</button></div></div>`;
  throw new Error('Solitude could not load all of its files');
}
const { SUPABASE_URL, SUPABASE_KEY } = window.SOLITUDE;
const sb = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const URL_RE = /https?:\/\/[^\s<]+/i;
// Quotes, full stops and brackets that follow a link are not part of it. A bracket that was opened inside the link is.
function trimLink(u) {
  for (;;) {
    const end = u.slice(-1), open = { ')': '(', ']': '[', '}': '{' }[end];
    if (open ? u.split(end).length <= u.split(open).length : !/[.,;:!?'"‘’“”«»‹›…。，、！？；：।]/.test(end)) return u;
    u = u.slice(0, -1);
  }
}
function linkify(t) {
  let html = '', at = 0;
  for (const { 0: found, index } of t.matchAll(/https?:\/\/[^\s<>"“”«»]+/gi)) {
    const u = trimLink(found);
    if (/^https?:\/*$/i.test(u)) continue; // nothing after the https://
    html += esc(t.slice(at, index)) + `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(u)}</a>`;
    at = index + u.length;
  }
  return html + esc(t.slice(at));
}
const fmtT = d => new Date(d).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const fmtD = d => new Date(d).toDateString() === new Date().toDateString() ? fmtT(d) : new Date(d).toLocaleDateString([], { day: 'numeric', month: 'short' });
const fmtFull = d => new Date(d).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const fmtSize = n => !n ? '' : n < 1048576 ? Math.round(n / 1024) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
const COLORS = ['#6c5ce7', '#e17055', '#00b894', '#0984e3', '#e84393', '#fdcb6e', '#636e72', '#d63031'];
const ICONS = ['💬', '📝', '💡', '🔗', '📚', '💼', '🏠', '🎯', '🛒', '✈️', '🎵', '💰', '❤️', '🔬', '🎨', '⭐'];
const app = $('#app');
const state = { user: null, rooms: [], roomsFailed: false, onRooms: null, roomId: null, msgsState: 'loading', msgs: [], filter: 'all', q: '', gq: '', results: [], sel: null, editing: null, ch: null };
const urls = {};
const drafts = {}, edits = {}; // unsent text and unfinished edits, kept per room id
const sentAt = {}; // message id -> number of the latest load when it was sent
const PAGE = 500;

// The server returns a limited number of rows per request, so read page by page until there are no more.
async function fetchAll(query) {
  const rows = new Map();
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await query().range(from, from + PAGE - 1);
    if (error) return { error };
    data.forEach(r => rows.set(r.id, r));
    if (data.length < PAGE) return { data: [...rows.values()] };
  }
}

// Count work that a reload would cut off, such as a send or an upload. The update button waits for it.
let working = 0;
async function busy(job) { working++; try { return await job(); } finally { working--; } }

// Browsers word a lost connection differently, and none of them say it plainly.
const noConnection = e => e?.name === 'AuthRetryableFetchError' || /failed to fetch|networkerror|load failed|network connection|internet connection/i.test(e?.message ?? e ?? '');
const plain = t => noConnection(t) ? 'No connection. Please try again.' : t;
// Without a login the server answers with an empty list, not an error. So when a list comes back empty,
// check that the login was in place: it cannot be renewed while the connection is down.
const loggedIn = async () => !!(await sb.auth.getSession()).data.session;

function toast(t) {
  let el = $('#toast'); if (!el) { el = document.createElement('div'); el.id = 'toast'; document.body.append(el); }
  el.textContent = plain(t); el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => el.hidden = true, 2500);
}
function modal(html) {
  const m = document.createElement('div'); m.className = 'modal';
  m.innerHTML = `<div class="sheet">${html}</div>`;
  m.onclick = e => { if (e.target === m) m.remove(); };
  document.body.append(m); return m;
}

/* ---------- INSTALL BUTTON (shows whenever app is not yet installed) ---------- */
let deferredInstall = null;
let alreadyInstalled = false;
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const syncInstall = () => {
  const hide = isStandalone() || alreadyInstalled;
  document.body.classList.toggle('installed', hide);
  $$('.install-btn').forEach(b => b.hidden = hide);
};
if (navigator.getInstalledRelatedApps) {
  navigator.getInstalledRelatedApps().then(apps => {
    if (apps?.length) { alreadyInstalled = true; syncInstall(); }
  }).catch(() => {});
}
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  deferredInstall = e;
  syncInstall();
  const pending = $('#instNow');
  if (pending) pending.hidden = false;
});
window.addEventListener('appinstalled', () => {
  deferredInstall = null;
  alreadyInstalled = true;
  syncInstall();
  toast('Solitude installed 🎉');
});
async function installApp() {
  if (deferredInstall) {
    const ev = deferredInstall; deferredInstall = null;
    ev.prompt();
    const { outcome } = await ev.userChoice.catch(() => ({}));
    if (outcome === 'accepted') alreadyInstalled = true;
    syncInstall();
    return;
  }
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const m = modal(`<h3>Install Solitude</h3>
    ${isIOS
      ? `<p class="muted">1. Tap the <b>Share</b> button (<b>⍐</b>) in Safari's toolbar.<br>2. Scroll down and tap <b>Add to Home Screen</b>.</p>`
      : `<p class="muted">Open your browser's menu (<b>⋮</b>) and tap <b>Install app</b> or <b>Add to Home screen</b>.</p>`}
    <button class="btn block" id="instNow" hidden>Install now</button>
    <button class="btn ghost block" id="instOk">Got it</button>`);
  $('#instNow', m).onclick = () => { m.remove(); installApp(); };
  $('#instOk', m).onclick = () => m.remove();
}
document.addEventListener('click', e => { if (e.target.closest('.install-btn')) installApp(); });



/* ---------- AUTH (username + password; username is mapped to a hidden email) ---------- */
const mail = u => `${u.trim().toLowerCase()}@solitude.app`;
function showAuth(mode = 'login') {
  const login = mode === 'login';
  app.innerHTML = `<div class="authwrap"><form id="af" class="card">
    <h1>Solitude</h1><p class="muted">Your quiet space for thoughts, links & files.</p>
    <input id="u" placeholder="Username" autocomplete="username" autocapitalize="none" required>
    <input id="p" type="password" placeholder="Password (min 6 characters)" autocomplete="${login ? 'current-password' : 'new-password'}" required minlength="6">
    <p id="err" class="err"></p>
    <button class="btn block">${login ? 'Log in' : 'Create account'}</button>
    <p class="muted sw">${login ? 'New here?' : 'Have an account?'} <a href="#" id="swm">${login ? 'Create account' : 'Log in'}</a></p>
    <button type="button" class="btn ghost block install-btn" hidden>⬇ Install app</button></form></div>`;
  $('#swm').onclick = e => { e.preventDefault(); showAuth(login ? 'register' : 'login'); };
  syncInstall();
  $('#af').onsubmit = e => busy(async () => {
    e.preventDefault();
    const u = $('#u').value.trim(), p = $('#p').value, err = $('#err'), btn = $('#af .btn');
    err.textContent = '';
    if (!/^[a-z0-9_]{3,20}$/i.test(u)) return err.textContent = 'Username: 3–20 letters, numbers or underscore.';
    btn.disabled = true;
    const { error } = login
      ? await sb.auth.signInWithPassword({ email: mail(u), password: p })
      : await sb.auth.signUp({ email: mail(u), password: p, options: { data: { username: u.toLowerCase() } } });
    btn.disabled = false;
    if (error) err.textContent = /registered|already/i.test(error.message) ? 'That username is taken.'
      : /invalid login/i.test(error.message) ? 'Wrong username or password.' : plain(error.message);
  });
}

/* ---------- APP SHELL ---------- */
function showApp() {
  app.innerHTML = `<div class="shell" id="shell">
  <aside class="side">
    <header class="bar"><h1 class="grow">Solitude</h1><button class="ic" id="newRoom" title="New room">＋</button><button class="ic install-btn" title="Install app" hidden>⬇</button><button class="ic" id="logout" title="Log out">⎋</button></header>
    <div class="pad"><input id="gsearch" type="search" placeholder="Search all rooms…"></div>
    <div id="roomList" class="list"></div>
    <div class="who">@${esc(state.user.user_metadata?.username || '')}</div>
  </aside>
  <main class="chat">
    <div id="empty" class="empty">Select a room or create a new one.</div>
    <section id="room" hidden style="display:flex;flex-direction:column;min-height:0;flex:1">
      <header class="bar"><button class="ic back" id="back">←</button><div class="avatar" id="rIcon"></div><b class="grow" id="rName"></b>
        <button class="ic" id="rSearchBtn" title="Search in room">🔍</button><button class="ic" id="rMenu" title="Room options">⋮</button></header>
      <div class="pad" id="rSearchWrap" hidden><input id="rsearch" type="search" placeholder="Search in this room…"></div>
      <nav class="filters" id="filters"></nav>
      <div class="msgs" id="msgs"></div>
      <div class="editbar" id="editBar" hidden><span>✏️ Editing message</span><button id="cancelEdit">✕</button></div>
      <form class="composer" id="composer">
        <label class="ic" for="file" title="Attach">📎</label>
        <input type="file" id="file" hidden accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip">
        <textarea id="text" rows="1" placeholder="Write a message…"></textarea>
        <button class="ic send" title="Send">➤</button>
      </form>
    </section>
  </main></div>`;
  bind(); syncInstall();
}

function bind() {
  $('#newRoom').onclick = () => roomForm();
  $('#logout').onclick = () => sb.auth.signOut();
  $('#back').onclick = () => history.state?.room ? history.back() : closeRoom();
  let gt; $('#gsearch').oninput = e => { clearTimeout(gt); gt = setTimeout(() => globalSearch(e.target.value.trim()), 250); };
  $('#roomList').onclick = e => { const b = e.target.closest('[data-room]'); if (b) openRoom(b.dataset.room, b.dataset.msg); };
  $('#rSearchBtn').onclick = () => { const w = $('#rSearchWrap'); w.hidden = !w.hidden; if (!w.hidden) $('#rsearch').focus(); else { $('#rsearch').value = ''; state.q = ''; renderMsgs(); } };
  $('#rsearch').oninput = e => { state.q = e.target.value.trim(); renderMsgs(); };
  $('#rMenu').onclick = roomMenu;
  $('#filters').onclick = e => { const b = e.target.closest('[data-f]'); if (!b) return; state.filter = b.dataset.f; state.sel = null; renderFilters(); renderMsgs(true); };
  $('#composer').onsubmit = e => { e.preventDefault(); busy(send); };
  const ta = $('#text');
  ta.oninput = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 140) + 'px'; };
  ta.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && matchMedia('(min-width:800px)').matches) { e.preventDefault(); busy(send); } };
  $('#file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) busy(() => upload(f)); };
  $('#cancelEdit').onclick = cancelEdit;
  $('#msgs').onclick = e => busy(() => msgClick(e));
}

/* ---------- ROOMS ---------- */
const roomOf = (id = state.roomId) => state.rooms.find(r => r.id === id);
// Some phones never report that they are back online, so keep trying while something is missing.
function retryLater() {
  clearTimeout(retryLater.t);
  retryLater.t = setTimeout(() => {
    if (state.roomsFailed) loadRooms(true);
    if (state.msgsState === 'failed') loadMsgs(false, true);
  }, 10e3);
}
async function loadRooms(quiet) {
  const seq = loadRooms.seq = (loadRooms.seq || 0) + 1;
  // Get each room with its newest message, so the preview always shows what is really there.
  let { data, error } = await sb.from('rooms').select('*,messages(type,content,file_name)')
    .order('created_at', { referencedTable: 'messages', ascending: false }).order('id', { referencedTable: 'messages', ascending: false })
    .limit(1, { referencedTable: 'messages' });
  // If the server cannot answer that, the preview saved with the room is the next best thing.
  if (error && !noConnection(error)) ({ data, error } = await sb.from('rooms').select('*'));
  if (!error && !data.length && !await loggedIn()) error = { message: 'Failed to fetch' };
  if (!state.user) return false;
  if (seq < (loadRooms.shown || 0)) return true; // a newer list is already on screen
  if (error) { state.roomsFailed = true; renderRooms(); if (!quiet) toast(error.message); retryLater(); return false; }
  loadRooms.shown = seq; state.roomsFailed = false;
  state.rooms = data.map(({ messages, ...r }) => ({ ...r, preview: messages ? previewOf(messages[0]) : r.last_preview }));
  if (state.roomId) { roomOf() ? setHeader() : closeRoom(); }
  renderRooms();
  const then = state.onRooms; state.onRooms = null; if (then) await then();
  return true;
}
// The same text the database saves as last_preview when a message is sent.
function previewOf(m) {
  if (!m) return null;
  const t = m.type === 'image' ? '🖼 ' + (m.content || m.file_name) : m.type === 'file' ? '📎 ' + m.file_name : m.content;
  return [...t].slice(0, 80).join('');
}
// After an edit or a delete, bring the room list and the saved preview up to date. One at a time, so the last one wins.
let previewJob = Promise.resolve();
function refreshPreview(roomId) {
  if (state.gq) globalSearch(state.gq);
  return previewJob = previewJob.then(async () => {
    if (!await loadRooms()) return;
    const r = roomOf(roomId);
    // If a message has arrived since, last_at has changed, nothing matches, and the newer preview stays.
    if (r && r.preview !== r.last_preview) await sb.from('rooms').update({ last_preview: r.preview }).eq('id', r.id).eq('last_at', r.last_at);
  }).catch(() => {}); // the list itself never relies on the saved preview
}
function roomRow(r, extra = '') {
  return `<button class="room ${r.id === state.roomId ? 'active' : ''}" data-room="${r.id}">
    <div class="avatar" style="background:${esc(r.color)}">${esc(r.icon)}</div>
    <div class="grow"><div class="rt"><b>${esc(r.name)}</b>${r.pinned ? '📌' : ''}<time>${fmtD(r.last_at)}</time></div>
    <div class="prev">${esc(r.preview || 'No messages yet')}</div></div></button>`;
}
function renderRooms() {
  const box = $('#roomList'); if (!box) return;
  if (state.gq) {
    const q = state.gq.toLowerCase(), rms = state.rooms.filter(r => r.name.toLowerCase().includes(q));
    box.innerHTML = (rms.length ? '<div class="sec">Rooms</div>' + rms.map(roomRow).join('') : '') +
      (state.results.length ? '<div class="sec">Messages</div>' + state.results.map(m => {
        const r = roomOf(m.room_id); if (!r) return '';
        return `<button class="room" data-room="${r.id}" data-msg="${m.id}"><div class="avatar" style="background:${esc(r.color)}">${esc(r.icon)}</div>
        <div class="grow"><div class="rt"><b>${esc(r.name)}</b><time>${fmtD(m.created_at)}</time></div>
        <div class="prev">${esc(m.type === 'text' ? m.content : (m.file_name || '') + ' ' + m.content)}</div></div></button>`;
      }).join('') : '') || `<div class="empty">${state.searchFailed ? 'Could not search. Check your connection.' : 'No results.'}</div>`;
    return;
  }
  const rs = [...state.rooms].sort((a, b) => (b.pinned - a.pinned) || (new Date(b.last_at) - new Date(a.last_at)));
  box.innerHTML = rs.length ? rs.map(roomRow).join('')
    : state.roomsFailed ? '<div class="empty">Could not load your rooms.<br>They are safe and will show here when you are online.</div>'
    : '<div class="empty">No rooms yet.<br>Tap ＋ to create one.</div>';
}
function roomForm(room) {
  let color = room?.color || COLORS[0], icon = room?.icon || ICONS[0];
  const m = modal(`<h3>${room ? 'Edit room' : 'New room'}</h3>
    <input id="fName" maxlength="40" placeholder="Room name" value="${esc(room?.name || '')}">
    <p class="lbl">Color</p><div class="pick" id="pColor">${COLORS.map(c => `<button type="button" data-v="${c}" style="background:${c}"></button>`).join('')}</div>
    <p class="lbl">Icon</p><div class="pick" id="pIcon">${ICONS.map(i => `<button type="button" data-v="${i}">${i}</button>`).join('')}</div>
    <div class="row"><button class="btn ghost" id="fCancel">Cancel</button><button class="btn" id="fSave">Save</button></div>`);
  const mark = () => { $$('#pColor button', m).forEach(b => b.classList.toggle('on', b.dataset.v === color)); $$('#pIcon button', m).forEach(b => b.classList.toggle('on', b.dataset.v === icon)); };
  mark(); $('#fName', m).focus();
  $('#pColor', m).onclick = e => { if (e.target.dataset.v) { color = e.target.dataset.v; mark(); } };
  $('#pIcon', m).onclick = e => { if (e.target.dataset.v) { icon = e.target.dataset.v; mark(); } };
  $('#fCancel', m).onclick = () => m.remove();
  $('#fSave', m).onclick = () => busy(async () => {
    const name = $('#fName', m).value.trim(); if (!name) return toast('Enter a room name');
    if (room) {
      const { error } = await sb.from('rooms').update({ name, color, icon }).eq('id', room.id);
      if (error) return toast(error.message);
      m.remove(); await loadRooms();
    } else {
      const { data, error } = await sb.from('rooms').insert({ name, color, icon }).select().single();
      if (error) return toast(error.message);
      m.remove(); await loadRooms(); openRoom(data.id);
    }
  });
}
function roomMenu() {
  const r = roomOf(); if (!r) return;
  const m = modal(`<h3>${esc(r.icon)} ${esc(r.name)}</h3>
    <button class="btn ghost block" id="m1">✏️ Rename / color / icon</button>
    <button class="btn ghost block" id="m2">${r.pinned ? '📌 Unpin room' : '📌 Pin room'}</button>
    <button class="btn danger block" id="m3">🗑 Delete room</button>`);
  $('#m1', m).onclick = () => { m.remove(); roomForm(r); };
  $('#m2', m).onclick = () => busy(async () => { m.remove(); await sb.from('rooms').update({ pinned: !r.pinned }).eq('id', r.id); loadRooms(); });
  $('#m3', m).onclick = () => busy(async () => {
    if (!confirm(`Delete "${r.name}" and everything in it?`)) return;
    m.remove();
    const { data, error: e1 } = await fetchAll(() => sb.from('messages').select('id,file_path').eq('room_id', r.id).not('file_path', 'is', null).order('id'));
    if (e1) return toast(e1.message);
    const { data: gone, error } = await sb.from('rooms').delete().eq('id', r.id).select('id');
    if (error) return toast(error.message);
    if (!gone.length) { toast('Could not delete this room'); return loadRooms(); }
    if (state.roomId === r.id) closeRoom();
    loadRooms();
    // Files go last, once the room is confirmed deleted. If anything above fails, nothing is lost.
    for (let i = 0; i < data.length; i += PAGE) await sb.storage.from('attachments').remove(data.slice(i, i + PAGE).map(x => x.file_path));
  });
}
async function openRoom(id, hl) {
  const moved = state.roomId !== id;
  $('#empty').hidden = true; $('#room').hidden = false; $('#shell').classList.add('in-room');
  if (moved || hl) {
    stash();
    if (moved) { state.roomId = id; state.msgs = []; state.msgsState = 'loading'; }
    state.filter = 'all'; state.q = ''; state.sel = null; cancelEdit();
    $('#rsearch').value = ''; $('#rSearchWrap').hidden = true;
  }
  if (moved) {
    history[history.state?.room ? 'replaceState' : 'pushState']({ room: id }, '');
  }
  setHeader(); renderFilters(); renderRooms(); renderMsgs(true);
  if (await loadMsgs(!hl)) resumeEdit(id);
  if (hl) { const el = $(`.msg[data-id="${hl}"]`); if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('flash'); } }
}
function closeRoom() {
  stash(); state.roomId = null; state.msgs = []; cancelEdit();
  $('#room').hidden = true; $('#empty').hidden = false; $('#shell').classList.remove('in-room'); renderRooms();
}
window.addEventListener('popstate', () => { if (state.roomId && app.firstChild) closeRoom(); });
function setHeader() {
  const r = roomOf(); if (!r) return;
  $('#rName').textContent = r.name; $('#rIcon').textContent = r.icon; $('#rIcon').style.background = r.color;
}
function renderFilters() {
  const F = [['all', 'All'], ['tasks', 'Tasks'], ['links', 'Links'], ['images', 'Images'], ['docs', 'Docs/PDFs']];
  $('#filters').innerHTML = F.map(([k, l]) => `<button data-f="${k}" class="${state.filter === k ? 'on' : ''}">${l}</button>`).join('');
}

/* ---------- MESSAGES ---------- */
async function loadMsgs(scroll, quiet) {
  const id = state.roomId; if (!id) return false;
  const seq = loadMsgs.seq = (loadMsgs.seq || 0) + 1;
  let { data, error } = await fetchAll(() => sb.from('messages').select('*').eq('room_id', id).order('created_at', { ascending: true }).order('id', { ascending: true }));
  if (!error && !data.length && !await loggedIn()) error = { message: 'Failed to fetch' };
  if (id !== state.roomId) return false;
  if (error) {
    if (!quiet) toast(error.message);
    if (state.msgsState === 'loading') { state.msgsState = 'failed'; renderMsgs(); }
    retryLater(); return false;
  }
  if (seq < (loadMsgs.shown || 0)) return true; // a newer load is already on screen
  loadMsgs.shown = seq; state.msgsState = 'ready';
  // Keep anything sent after this load began, because the load may have missed it.
  const got = new Set(data.map(m => m.id));
  state.msgs = data.concat(state.msgs.filter(m => m.room_id === id && sentAt[m.id] >= seq && !got.has(m.id)));
  renderMsgs(scroll);
  return true;
}
function visible() {
  const q = state.q.toLowerCase(), f = state.filter;
  return state.msgs.filter(m => {
    if (f === 'tasks' && !m.is_task) return false;
    if (f === 'links' && !URL_RE.test(m.content || '')) return false;
    if (f === 'images' && m.type !== 'image') return false;
    if (f === 'docs' && m.type !== 'file') return false;
    return !q || (m.content || '').toLowerCase().includes(q) || (m.file_name || '').toLowerCase().includes(q);
  });
}
function msgHtml(m) {
  let body = '';
  if (m.type === 'image') body += `<img class="att" data-path="${esc(m.file_path)}" alt="${esc(m.file_name)}">`;
  if (m.type === 'file') body += `<a class="file" href="#">📄 <span>${esc(m.file_name)}</span><small>${fmtSize(m.file_size)}</small></a>`;
  if (m.content) body += `<div class="txt">${linkify(m.content)}</div>`;
  const acts = state.sel === m.id ? `<div class="acts"><button data-act="copy">Copy</button><button data-act="edit">Edit</button>
    <button data-act="pin">${m.pinned ? 'Unpin' : 'Pin'}</button><button data-act="task">${m.is_task ? 'Remove task' : 'Make task'}</button>
    <button data-act="del" class="red">Delete</button></div>` : '';
  return `<div class="msg ${m.is_task && m.task_done ? 'done' : ''} ${m.pinned ? 'pinned' : ''}" data-id="${m.id}">
    <div class="bubble">${m.is_task ? `<input type="checkbox" class="chk" ${m.task_done ? 'checked' : ''}>` : ''}
    <div class="mb">${body}<div class="meta">${m.pinned ? '📌 ' : ''}${m.edited ? 'edited · ' : ''}${fmtFull(m.created_at)}</div></div></div>${acts}</div>`;
}
function renderMsgs(scroll) {
  const box = $('#msgs'); if (!box) return;
  const near = box.scrollHeight - box.scrollTop - box.clientHeight < 120, top = box.scrollTop, list = visible();
  box.innerHTML = list.length ? list.map(msgHtml).join('')
    : `<div class="empty">${state.msgs.length ? 'Nothing matches.' : { loading: 'Loading…', failed: 'Could not load this room.<br>Your messages are safe and will show here when you are online.', ready: 'No messages yet. Write something below.' }[state.msgsState]}</div>`;
  box.scrollTop = (scroll || near) ? box.scrollHeight : top;
  $$('#msgs img[data-path]').forEach(async i => { i.src = await signed(i.dataset.path); });
}
async function signed(path) {
  const c = urls[path]; if (c && c.exp > Date.now()) return c.u;
  const { data } = await sb.storage.from('attachments').createSignedUrl(path, 3600);
  if (!data) return ''; urls[path] = { u: data.signedUrl, exp: Date.now() + 3000e3 }; return data.signedUrl;
}
async function openFile(m) {
  const w = window.open('', '_blank'); const u = await signed(m.file_path);
  if (u && w) w.location = u; else { w?.close(); toast('Could not open file'); }
}
async function msgClick(e) {
  const el = e.target.closest('.msg'); if (!el) return;
  const m = state.msgs.find(x => x.id === el.dataset.id); if (!m) return;
  if (e.target.closest('a:not(.file)')) return;
  if (e.target.classList.contains('chk')) return patch(m, { task_done: e.target.checked });
  if (e.target.closest('.file') || e.target.closest('img.att')) { e.preventDefault(); return openFile(m); }
  const b = e.target.closest('[data-act]'); if (b) return act(b.dataset.act, m);
  state.sel = state.sel === m.id ? null : m.id; renderMsgs();
}
async function patch(m, p) {
  const old = Object.fromEntries(Object.keys(p).map(k => [k, m[k]]));
  Object.assign(m, p); renderMsgs();
  const { data, error } = await sb.from('messages').update(p).eq('id', m.id).select('id');
  if (!error && data.length) { if ('content' in p) busy(() => refreshPreview(m.room_id)); return true; }
  Object.assign(m, old); renderMsgs();
  toast(error ? error.message : 'Could not save. That message may have been deleted.'); loadMsgs();
  return false;
}
async function act(a, m) {
  if (a === 'copy') {
    const t = m.content || m.file_name || '';
    try { await navigator.clipboard.writeText(t); } catch { const x = document.createElement('textarea'); x.value = t; document.body.append(x); x.select(); document.execCommand('copy'); x.remove(); }
    state.sel = null; renderMsgs(); toast('Copied');
  } else if (a === 'edit') {
    state.sel = null; renderMsgs(); startEdit(m, m.content); $('#text').focus();
  } else if (a === 'pin') { state.sel = null; await patch(m, { pinned: !m.pinned }); }
  else if (a === 'task') { state.sel = null; await patch(m, { is_task: !m.is_task, task_done: false }); }
  else if (a === 'del') {
    if (!confirm('Delete this message?')) return;
    state.msgs = state.msgs.filter(x => x.id !== m.id); state.sel = null; renderMsgs();
    const { data, error } = await sb.from('messages').delete().eq('id', m.id).select('id');
    if (error) {
      if (state.roomId === m.room_id && !state.msgs.find(x => x.id === m.id)) {
        state.msgs.push(m); state.msgs.sort((a, b) => new Date(a.created_at) - new Date(b.created_at)); renderMsgs();
      }
      toast(error.message); loadMsgs(); return; // the message still exists, so its file must stay
    }
    if (!data.length) loadMsgs(); // nothing was deleted here, so leave the file alone
    if (state.editing === m.id) keepEditText();
    busy(() => refreshPreview(m.room_id));
    if (m.file_path && data.length) await sb.storage.from('attachments').remove([m.file_path]);
  }
}

/* ---------- MESSAGE BOX: drafts and edits ---------- */
function setBox(t) {
  const ta = $('#text'); ta.value = t; ta.style.height = 'auto';
  if (t) ta.style.height = Math.min(ta.scrollHeight, 140) + 'px';
}
// Remember what is in the box before leaving a room.
function stash() {
  const id = state.roomId, ta = $('#text'); if (!id || !ta) return;
  if (!state.editing) { drafts[id] = ta.value; return; }
  const m = state.msgs.find(x => x.id === state.editing);
  if (ta.value.trim() && ta.value !== m?.content) edits[id] = { id: state.editing, text: ta.value };
}
// Put unsaved text back in its own room, without replacing anything typed since.
function restoreText(roomId, t) {
  if (!t) return;
  const open = state.roomId === roomId && !state.editing;
  const cur = open ? $('#text').value : drafts[roomId];
  const all = cur ? t + '\n' + cur : t;
  if (open) setBox(all); else drafts[roomId] = all;
}
function startEdit(m, text) {
  if (!state.editing) drafts[state.roomId] = $('#text').value;
  state.editing = m.id; $('#editBar').hidden = false; setBox(text);
}
function cancelEdit() {
  state.editing = null; const b = $('#editBar');
  if (b) { b.hidden = true; setBox(drafts[state.roomId] || ''); }
}
// The message being edited is gone: keep the typed text as a normal draft.
function keepEditText() { const t = $('#text').value; cancelEdit(); restoreText(state.roomId, t); }
function resumeEdit(roomId) {
  const e = edits[roomId]; if (!e || state.roomId !== roomId || state.editing) return;
  delete edits[roomId];
  const m = state.msgs.find(x => x.id === e.id);
  if (m) startEdit(m, e.text); else restoreText(roomId, e.text);
}

/* ---------- SENDING ---------- */
// Save a message to the given room, even if another room is open by the time it finishes.
async function addMessage(roomId, fields) {
  const { data, error } = await sb.from('messages').insert({ room_id: roomId, ...fields }).select().single();
  if (error) { toast(error.message); return { error }; }
  sentAt[data.id] = loadMsgs.seq || 0;
  if (state.roomId === roomId) {
    if (!state.msgs.find(x => x.id === data.id)) state.msgs.push(data);
    renderMsgs(true);
  }
  return { data };
}
async function send() {
  const t = $('#text').value.trim(), roomId = state.roomId; if (!t || !roomId) return;
  if (state.editing) {
    const id = state.editing, m = state.msgs.find(x => x.id === id);
    if (!m) { keepEditText(); return toast('That message was deleted. Your text is still here.'); }
    const ok = await patch(m, { content: t, edited: true });
    if (state.editing === id) { if (ok && $('#text').value.trim() === t) cancelEdit(); }
    else if (ok) { if (edits[roomId]?.id === id && edits[roomId].text.trim() === t) delete edits[roomId]; }
    else if (edits[roomId]?.id !== id) restoreText(roomId, t);
    return;
  }
  setBox('');
  const { error } = await addMessage(roomId, { type: 'text', content: t });
  if (error) restoreText(roomId, t);
}
// Returns true once the file and its message are both saved.
async function upload(file, caption, roomId = state.roomId) {
  if (!roomId) return false;
  if (file.size > 10 * 1048576) { toast('Max file size is 10 MB'); return false; }
  // Take the caption now, so text typed while the file uploads stays in the box.
  let cap = caption ?? '';
  if (caption === undefined && !state.editing) { cap = $('#text').value.trim(); setBox(''); }
  const failed = () => { if (caption === undefined) restoreText(roomId, cap); return false; };
  toast('Uploading…');
  const path = `${state.user.id}/${roomId}/${crypto.randomUUID()}-${file.name.replace(/[^\w.\-]+/g, '_')}`;
  // A dropped connection makes upload() throw instead of returning an error, so catch both.
  const { error } = await sb.storage.from('attachments').upload(path, file, { contentType: file.type || 'application/octet-stream' }).catch(error => ({ error }));
  if (error) { toast(error.message); return failed(); }
  const { error: e2 } = await addMessage(roomId, {
    type: file.type.startsWith('image/') ? 'image' : 'file', content: cap,
    file_path: path, file_name: file.name, file_type: file.type, file_size: file.size
  });
  if (e2) {
    failed();
    // Clean up only when a database rule refused the message (codes 23xxx and 42xxx).
    // After a dropped connection the message may have been saved, so its file must stay.
    if (/^(23|42)/.test(e2.code)) await sb.storage.from('attachments').remove([path]);
    return false;
  }
  toast('Uploaded'); return true;
}

/* ---------- GLOBAL SEARCH ---------- */
async function globalSearch(q) {
  state.gq = q;
  if (!q) { state.results = []; return renderRooms(); }
  const s = q.replace(/[%,()*\\]/g, ' ').trim();
  const { data, error } = await sb.from('messages').select('id,room_id,type,content,file_name,created_at')
    .or(`content.ilike.%${s}%,file_name.ilike.%${s}%`).order('created_at', { ascending: false }).limit(50);
  if (state.gq !== q) return;
  state.results = data || []; state.searchFailed = !!error; renderRooms();
}

/* ---------- REALTIME SYNC ---------- */
function subscribe() {
  unsubscribe();
  state.ch = sb.channel('solitude-' + state.user.id)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'rooms' }, () => loadRooms())
    .on('postgres_changes', { event: '*', schema: 'public', table: 'messages' }, p => {
      const rid = p.new?.room_id || p.old?.room_id;
      if (!rid || rid === state.roomId) loadMsgs();
      if (p.eventType !== 'INSERT') loadRooms(); // the newest message may have been edited or deleted
    }).subscribe();
}
function unsubscribe() { if (state.ch) { sb.removeChannel(state.ch); state.ch = null; } }
document.addEventListener('visibilitychange', () => { if (!document.hidden && state.user) { loadRooms(); loadMsgs(); } });

/* ---------- SHARE TARGET (receive files/text from other apps) ---------- */
const shareKey = k => new URL('_share/' + k, location.href).href;
async function handleShare() {
  history.replaceState({}, '', location.pathname);
  const c = await caches.open('solitude-share');
  const mr = await c.match(shareKey('meta')); if (!mr) return;
  const meta = await mr.json(), files = [];
  for (let i = 0; i < meta.count; i++) {
    const r = await c.match(shareKey(i)); if (!r) continue;
    const b = await r.blob();
    files.push(new File([b], decodeURIComponent(r.headers.get('X-Name') || 'file'), { type: b.type }));
  }
  await caches.delete('solitude-share');
  const text = [...new Set([meta.title, meta.text, meta.url].filter(Boolean))].join('\n');
  if (!files.length && !text) return;

  const save = async id => {
    await openRoom(id);
    // The text goes with the first file that saves, or on its own if none does.
    let left = text, failed = 0;
    for (const f of files) { if (await upload(f, left, id)) left = ''; else failed++; }
    if (left) {
      const { error } = await addMessage(id, { type: 'text', content: left });
      if (error) return restoreText(id, left);
      toast('Saved');
    }
    if (failed) toast(`${failed} of ${files.length} file${files.length > 1 ? 's' : ''} could not be saved (max 10 MB each)`);
  };
  const rs = [...state.rooms].sort((a, b) => (b.pinned - a.pinned) || (new Date(b.last_at) - new Date(a.last_at)));
  const m = modal(`<h3>Save to Solitude</h3>
    <p class="muted">${files.length ? files.length + ' file' + (files.length > 1 ? 's' : '') : ''}${files.length && text ? ' + ' : ''}${text ? 'text' : ''}</p>
    ${text ? `<div class="prev" style="white-space:pre-wrap;max-height:80px;overflow:auto">${esc(text)}</div>` : ''}
    <p class="lbl">Choose a room</p>
    <div style="max-height:40dvh;overflow:auto;border:1px solid var(--line);border-radius:12px">${rs.map(roomRow).join('')}</div>
    <button class="btn ghost block" id="shNew">＋ New room</button>
    <button class="btn ghost block" id="shCancel">Cancel</button>`);
  m.onclick = e => {
    const b = e.target.closest('[data-room]'); if (b) { m.remove(); busy(() => save(b.dataset.room)); }
    else if (e.target === m || e.target.id === 'shCancel') m.remove();
  };
  $('#shNew', m).onclick = () => busy(async () => {
    const name = (prompt('Room name?') || '').trim(); if (!name) return;
    const { data, error } = await sb.from('rooms').insert({ name, color: COLORS[0], icon: ICONS[0] }).select().single();
    if (error) return toast(error.message);
    m.remove(); await loadRooms(); await save(data.id);
  });
}

/* ---------- UPDATE BUTTON (shows when a newer version of the app has been released) ---------- */
// A new version is found by comparing the released files with the ones this page is running,
// so a release needs no version number.
const APP_FILES = [location.href.split('#')[0], 'config.js', 'style.css', 'app.js'];
let running = null, checkAfter = 0;
async function appFiles(cache) {
  const texts = await Promise.all(APP_FILES.map(async f => {
    const r = await fetch(f, { cache }); if (!r.ok) throw new Error(`${f}: ${r.status}`);
    return r.text();
  }));
  return texts.join('\n');
}
async function checkForUpdate() {
  try {
    running = running ?? await appFiles('force-cache'); // the copies this page was loaded from
    if (document.hidden || $('#update') || Date.now() < checkAfter) return;
    checkAfter = Date.now() + 60e3;
    if (await appFiles('no-cache') !== running) showUpdate();
  } catch { } // offline, so the next check tries again
}
function showUpdate() {
  const el = document.createElement('div'); el.id = 'update';
  el.innerHTML = `<span class="grow" role="status">A new version of Solitude is ready.</span><button class="btn" id="upNow">Update</button><button class="ic" id="upLater" title="Later">✕</button>`;
  document.body.prepend(el); document.body.classList.add('has-update');
  $('#upNow').onclick = updateApp;
  $('#upLater').onclick = () => { el.remove(); document.body.classList.remove('has-update'); checkAfter = Date.now() + 6 * 3600e3; };
}
async function updateApp() {
  if ($('.modal')) return; // another pop-up may hold shared files or a half-filled form
  // The pop-up covers the app, so nothing new can be started while this waits.
  const m = modal(`<h3>Updating Solitude</h3><p class="muted" id="upMsg">Getting the new version…</p>
    <button class="btn ghost block" id="upStop">Cancel</button>`);
  m.onclick = e => { if (e.target.id === 'upStop') m.remove(); }; // a double tap on Update must not cancel it
  document.activeElement.blur(); if ($('#toast')) $('#toast').hidden = true;
  const stopped = t => { if (m.isConnected) { m.remove(); toast(t); } };
  try {
    await fetch('app.js', { method: 'HEAD', cache: 'no-store' }); // sw.js answers GET from its cache when offline, but not HEAD
    await appFiles('reload'); // replace the browser's old copies, or the reload could use them
  } catch { return stopped('Could not get the update. Check your connection and try again.'); }
  if (working) $('#upMsg', m).textContent = 'Waiting for your last change to finish saving…';
  while (working && m.isConnected) await new Promise(r => setTimeout(r, 200));
  if (!m.isConnected) return;
  if (!keepText()) return stopped('Send or copy your unsent text first, then update.');
  location.reload();
}
// Unsent text is carried over the reload in sessionStorage, which only this tab can read.
const KEPT = 'solitude-kept';
let kept = null; try { kept = JSON.parse(sessionStorage.getItem(KEPT)); } catch { }
Object.assign(drafts, kept?.drafts); Object.assign(edits, kept?.edits);
// Returns false if there is unsent text and it could not be saved.
function keepText() {
  stash();
  try { sessionStorage.setItem(KEPT, JSON.stringify({ room: state.roomId || kept?.room, drafts, edits })); return true; }
  catch { return !Object.keys(edits).length && !Object.values(drafts).some(t => t.trim()); }
}
// After an update, go back to the room that was open. Its text is already in drafts and edits.
async function resumeAfterUpdate() {
  if (!kept || !state.rooms.length) return; // if the rooms did not load, the saved copy stays
  const { room } = kept; kept = null; sessionStorage.removeItem(KEPT);
  if (roomOf(room)) await openRoom(room);
}
document.addEventListener('visibilitychange', checkForUpdate);
setInterval(checkForUpdate, 15 * 60e3);
checkForUpdate();

/* ---------- BOOT ---------- */
async function start(user) {
  state.user = user; showApp();
  // These need the rooms, so without a connection they wait until the rooms have loaded.
  state.onRooms = async () => { await resumeAfterUpdate(); if (new URLSearchParams(location.search).has('share')) busy(handleShare); };
  subscribe(); await loadRooms();
}
function stop() {
  stash(); unsubscribe(); Object.assign(state, { user: null, rooms: [], roomsFailed: false, onRooms: null, roomId: null, msgs: [], gq: '', results: [], sel: null, editing: null });
  showAuth();
}
sb.auth.onAuthStateChange((ev, s) => {
  setTimeout(() => {
    if (ev === 'SIGNED_IN' && s && !state.user) start(s.user);
    if (ev === 'SIGNED_OUT' && state.user) stop();
  }, 0);
});
// Shown while the login cannot be checked, which needs a connection when the app was last used over an hour ago.
function showWaiting() {
  if (state.user || $('#af')) return;
  if (!$('#waiting')) {
    app.innerHTML = `<div class="authwrap" id="waiting"><div class="card"><h1>Solitude</h1><p role="status"></p>
      <p class="muted">Your notes are safe. They will open as soon as you are connected.</p>
      <button class="btn block" id="again">Try again</button></div></div>`;
    $('#again').onclick = () => location.reload();
  }
  $('#waiting [role=status]').textContent = navigator.onLine ? 'Connecting…' : 'You are offline.';
}
async function boot() {
  const slow = setTimeout(showWaiting, navigator.onLine ? 1500 : 300);
  while (!state.user) {
    const { data, error } = await sb.auth.getSession().catch(error => ({ data: {}, error }));
    if (state.user) break;
    if (data.session) { start(data.session.user); break; }
    if (!noConnection(error)) { clearTimeout(slow); showAuth(); break; } // really logged out
    showWaiting(); await new Promise(r => setTimeout(r, 5000));
  }
  clearTimeout(slow);
}
window.addEventListener('online', () => {
  if (state.user) { loadRooms(); loadMsgs(); } else if ($('#waiting')) location.reload();
});
window.addEventListener('offline', () => { if ($('#waiting')) showWaiting(); });
boot();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
