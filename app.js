/* ===================== SOLITUDE ===================== */
const { SUPABASE_URL, SUPABASE_KEY } = window.SOLITUDE;
const sb = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const URL_RE = /https?:\/\/[^\s<]+/i;
const linkify = t => esc(t).replace(/https?:\/\/[^\s<]+/g, u => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);
const fmtT = d => new Date(d).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const fmtD = d => new Date(d).toDateString() === new Date().toDateString() ? fmtT(d) : new Date(d).toLocaleDateString([], { day: 'numeric', month: 'short' });
const fmtFull = d => new Date(d).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const fmtSize = n => !n ? '' : n < 1048576 ? Math.round(n / 1024) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
const COLORS = ['#6c5ce7', '#e17055', '#00b894', '#0984e3', '#e84393', '#fdcb6e', '#636e72', '#d63031'];
const ICONS = ['💬', '📝', '💡', '🔗', '📚', '💼', '🏠', '🎯', '🛒', '✈️', '🎵', '💰', '❤️', '🔬', '🎨', '⭐'];
const app = $('#app');
const state = { user: null, rooms: [], roomId: null, msgs: [], filter: 'all', q: '', gq: '', results: [], sel: null, editing: null, ch: null };
const urls = {};

function toast(t) {
  let el = $('#toast'); if (!el) { el = document.createElement('div'); el.id = 'toast'; document.body.append(el); }
  el.textContent = t; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => el.hidden = true, 2500);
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


<p class="login-tagline">
  Quit scrolling through 500 self-texts just to find one PDF—give every part of your life its own room.
</p>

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
  $('#af').onsubmit = async e => {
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
      : /invalid login/i.test(error.message) ? 'Wrong username or password.' : error.message;
  };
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
  $('#composer').onsubmit = e => { e.preventDefault(); send(); };
  const ta = $('#text');
  ta.oninput = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 140) + 'px'; };
  ta.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && matchMedia('(min-width:800px)').matches) { e.preventDefault(); send(); } };
  $('#file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) upload(f); };
  $('#cancelEdit').onclick = cancelEdit;
  $('#msgs').onclick = msgClick;
}

/* ---------- ROOMS ---------- */
const roomOf = (id = state.roomId) => state.rooms.find(r => r.id === id);
async function loadRooms() {
  const { data, error } = await sb.from('rooms').select('*');
  if (error) return toast(error.message);
  state.rooms = data;
  if (state.roomId) { roomOf() ? setHeader() : closeRoom(); }
  renderRooms();
}
function roomRow(r, extra = '') {
  return `<button class="room ${r.id === state.roomId ? 'active' : ''}" data-room="${r.id}">
    <div class="avatar" style="background:${esc(r.color)}">${esc(r.icon)}</div>
    <div class="grow"><div class="rt"><b>${esc(r.name)}</b>${r.pinned ? '📌' : ''}<time>${fmtD(r.last_at)}</time></div>
    <div class="prev">${esc(r.last_preview || 'No messages yet')}</div></div></button>`;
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
      }).join('') : '') || '<div class="empty">No results.</div>';
    return;
  }
  const rs = [...state.rooms].sort((a, b) => (b.pinned - a.pinned) || (new Date(b.last_at) - new Date(a.last_at)));
  box.innerHTML = rs.length ? rs.map(roomRow).join('') : '<div class="empty">No rooms yet.<br>Tap ＋ to create one.</div>';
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
  $('#fSave', m).onclick = async () => {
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
  };
}
function roomMenu() {
  const r = roomOf(); if (!r) return;
  const m = modal(`<h3>${esc(r.icon)} ${esc(r.name)}</h3>
    <button class="btn ghost block" id="m1">✏️ Rename / color / icon</button>
    <button class="btn ghost block" id="m2">${r.pinned ? '📌 Unpin room' : '📌 Pin room'}</button>
    <button class="btn danger block" id="m3">🗑 Delete room</button>`);
  $('#m1', m).onclick = () => { m.remove(); roomForm(r); };
  $('#m2', m).onclick = async () => { m.remove(); await sb.from('rooms').update({ pinned: !r.pinned }).eq('id', r.id); loadRooms(); };
  $('#m3', m).onclick = async () => {
    if (!confirm(`Delete "${r.name}" and everything in it?`)) return;
    m.remove();
    const { data } = await sb.from('messages').select('file_path').eq('room_id', r.id).not('file_path', 'is', null);
    if (data?.length) await sb.storage.from('attachments').remove(data.map(x => x.file_path));
    const { error } = await sb.from('rooms').delete().eq('id', r.id);
    if (error) return toast(error.message);
    closeRoom(); loadRooms();
  };
}
async function openRoom(id, hl) {
  if (state.roomId !== id || hl) {
    state.filter = 'all'; state.q = ''; state.sel = null; cancelEdit();
    $('#rsearch').value = ''; $('#rSearchWrap').hidden = true;
  }
  if (state.roomId !== id) {
    state.roomId = id; state.msgs = [];
    history[history.state?.room ? 'replaceState' : 'pushState']({ room: id }, '');
  }
  $('#empty').hidden = true; $('#room').hidden = false; $('#shell').classList.add('in-room');
  setHeader(); renderFilters(); renderRooms(); renderMsgs(true);
  await loadMsgs(!hl);
  if (hl) { const el = $(`.msg[data-id="${hl}"]`); if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('flash'); } }
}
function closeRoom() {
  state.roomId = null; state.msgs = [];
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
async function loadMsgs(scroll) {
  const id = state.roomId; if (!id) return;
  const { data, error } = await sb.from('messages').select('*').eq('room_id', id).order('created_at', { ascending: true }).limit(1000);
  if (error) return toast(error.message);
  if (id !== state.roomId) return;
  state.msgs = data; renderMsgs(scroll);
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
    : `<div class="empty">${state.msgs.length ? 'Nothing matches.' : 'No messages yet. Write something below.'}</div>`;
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
  Object.assign(m, p); renderMsgs();
  const { error } = await sb.from('messages').update(p).eq('id', m.id);
  if (error) { toast(error.message); loadMsgs(); }
}
async function act(a, m) {
  if (a === 'copy') {
    const t = m.content || m.file_name || '';
    try { await navigator.clipboard.writeText(t); } catch { const x = document.createElement('textarea'); x.value = t; document.body.append(x); x.select(); document.execCommand('copy'); x.remove(); }
    state.sel = null; renderMsgs(); toast('Copied');
  } else if (a === 'edit') {
    state.editing = m.id; state.sel = null; renderMsgs();
    $('#editBar').hidden = false; const ta = $('#text'); ta.value = m.content; ta.focus(); ta.oninput();
  } else if (a === 'pin') { state.sel = null; patch(m, { pinned: !m.pinned }); }
  else if (a === 'task') { state.sel = null; patch(m, { is_task: !m.is_task, task_done: false }); }
  else if (a === 'del') {
    if (!confirm('Delete this message?')) return;
    state.msgs = state.msgs.filter(x => x.id !== m.id); state.sel = null; renderMsgs();
    const { error } = await sb.from('messages').delete().eq('id', m.id);
    if (error) { toast(error.message); loadMsgs(); }
    if (m.file_path) sb.storage.from('attachments').remove([m.file_path]);
  }
}
function cancelEdit() { state.editing = null; const b = $('#editBar'); if (b) { b.hidden = true; $('#text').value = ''; $('#text').style.height = 'auto'; } }
async function send() {
  const t = $('#text').value.trim(); if (!t || !state.roomId) return;
  if (state.editing) {
    const m = state.msgs.find(x => x.id === state.editing);
    if (m) await patch(m, { content: t, edited: true });
    return cancelEdit();
  }
  $('#text').value = ''; $('#text').style.height = 'auto';
  const { data, error } = await sb.from('messages').insert({ room_id: state.roomId, type: 'text', content: t }).select().single();
  if (error) { $('#text').value = t; return toast(error.message); }
  if (!state.msgs.find(x => x.id === data.id)) state.msgs.push(data);
  renderMsgs(true);
}
async function upload(file, caption) {
  if (!state.roomId) return;
  if (file.size > 10 * 1048576) return toast('Max file size is 10 MB');
  toast('Uploading…');
  const path = `${state.user.id}/${state.roomId}/${crypto.randomUUID()}-${file.name.replace(/[^\w.\-]+/g, '_')}`;
  const { error } = await sb.storage.from('attachments').upload(path, file, { contentType: file.type || 'application/octet-stream' });
  if (error) return toast(error.message);
  const cap = caption ?? $('#text').value.trim(); if (caption === undefined && !state.editing) { $('#text').value = ''; }
  const { data, error: e2 } = await sb.from('messages').insert({
    room_id: state.roomId, type: file.type.startsWith('image/') ? 'image' : 'file', content: cap,
    file_path: path, file_name: file.name, file_type: file.type, file_size: file.size
  }).select().single();
  if (e2) return toast(e2.message);
  if (!state.msgs.find(x => x.id === data.id)) state.msgs.push(data);
  renderMsgs(true); toast('Uploaded');
}

/* ---------- GLOBAL SEARCH ---------- */
async function globalSearch(q) {
  state.gq = q;
  if (!q) { state.results = []; return renderRooms(); }
  const s = q.replace(/[%,()*\\]/g, ' ').trim();
  const { data } = await sb.from('messages').select('id,room_id,type,content,file_name,created_at')
    .or(`content.ilike.%${s}%,file_name.ilike.%${s}%`).order('created_at', { ascending: false }).limit(50);
  if (state.gq !== q) return;
  state.results = data || []; renderRooms();
}

/* ---------- REALTIME SYNC ---------- */
function subscribe() {
  unsubscribe();
  state.ch = sb.channel('solitude-' + state.user.id)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'rooms' }, () => loadRooms())
    .on('postgres_changes', { event: '*', schema: 'public', table: 'messages' }, p => {
      const rid = p.new?.room_id || p.old?.room_id;
      if (!rid || rid === state.roomId) loadMsgs();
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
    if (files.length) { let first = true; for (const f of files) { await upload(f, first ? text : ''); first = false; } }
    else {
      const { data, error } = await sb.from('messages').insert({ room_id: id, type: 'text', content: text }).select().single();
      if (error) return toast(error.message);
      if (!state.msgs.find(x => x.id === data.id)) state.msgs.push(data);
      renderMsgs(true); toast('Saved');
    }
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
    const b = e.target.closest('[data-room]'); if (b) { m.remove(); save(b.dataset.room); }
    else if (e.target === m || e.target.id === 'shCancel') m.remove();
  };
  $('#shNew', m).onclick = async () => {
    const name = (prompt('Room name?') || '').trim(); if (!name) return;
    const { data, error } = await sb.from('rooms').insert({ name, color: COLORS[0], icon: ICONS[0] }).select().single();
    if (error) return toast(error.message);
    m.remove(); await loadRooms(); save(data.id);
  };
}

/* ---------- BOOT ---------- */
async function start(user) {
  state.user = user; showApp(); await loadRooms(); subscribe();
  if (new URLSearchParams(location.search).has('share')) handleShare();
}
function stop() {
  unsubscribe(); Object.assign(state, { user: null, rooms: [], roomId: null, msgs: [], gq: '', results: [], sel: null, editing: null });
  showAuth();
}
sb.auth.onAuthStateChange((ev, s) => {
  setTimeout(() => {
    if (ev === 'SIGNED_IN' && s && !state.user) start(s.user);
    if (ev === 'SIGNED_OUT' && state.user) stop();
  }, 0);
});
sb.auth.getSession().then(({ data }) => { if (!data.session) showAuth(); else if (!state.user) start(data.session.user); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
