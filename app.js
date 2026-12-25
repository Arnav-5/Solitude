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
// Quotes, full stops and brackets that follow a link are not part of it. A bracket that was opened inside the link is.
function trimLink(u) {
  for (;;) {
    const end = u.slice(-1), open = { ')': '(', ']': '[', '}': '{' }[end];
    if (open ? u.split(end).length <= u.split(open).length : !/[.,;:!?'"‘’“”«»‹›…。，、！？；：।]/.test(end)) return u;
    u = u.slice(0, -1);
  }
}
// Every link in a text: where it starts, its text, and the address it opens.
function linksIn(t) {
  const found = [], re = /(?:https?:\/\/|www\.)[^\s<>"“”«»]+/gi;
  for (let hit; hit = re.exec(t);) {
    const { index } = hit, text = trimLink(hit[0]), www = /^www/i.test(text);
    // Not links: "https://" on its own, "www.something" with no ending, and "www." in the middle of a word or an email address.
    if (www ? !/^www\.[^.\/]+\.[^.\/]{2}/i.test(text) || /[\w@.\/-]/.test(t[index - 1] ?? '') : /^https?:\/*$/i.test(text)) {
      re.lastIndex = index + 4; continue; // a real link may start inside it
    }
    found.push({ index, text, url: www ? 'https://' + text : text });
  }
  return found;
}
function linkify(t) {
  let html = '', at = 0;
  for (const { index, text, url } of linksIn(t)) {
    html += esc(t.slice(at, index)) + `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>`;
    at = index + text.length;
  }
  return html + esc(t.slice(at));
}
const fmtT = d => new Date(d).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const fmtD = d => new Date(d).toDateString() === new Date().toDateString() ? fmtT(d) : new Date(d).toLocaleDateString([], { day: 'numeric', month: 'short' });
const fmtFull = d => new Date(d).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const fmtSize = n => n == null ? '' : n === 1 ? '1 byte' : n < 1024 ? n + ' bytes' : n < 1023.5 * 1024 ? Math.round(n / 1024) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
// Eight to a row: purple, blue, green, yellow, orange, red, pink, grey. The first is for rooms made without choosing one.
const COLORS = [
  '#6c5ce7', '#0984e3', '#00b894', '#fdcb6e', '#e17055', '#d63031', '#e84393', '#636e72',
  '#a55eea', '#00cec9', '#7bc043', '#f9ca24', '#f0932b', '#ff6b6b', '#fd79a8', '#a4b0be',
  '#4834d4', '#1e3799', '#1e7e45', '#b8860b', '#a0522d', '#8e1b2e', '#8e2a6b', '#2d3436',
  '#c8bfff', '#a9d6ff', '#a8e6cf', '#fff0a8', '#ffd3b0', '#ffb3b3', '#ffc4dd'
];
const ICONS = ['💬', '📝', '💡', '🔗', '📚', '💼', '🏠', '🎯', '🛒', '✈️', '🎵', '💰', '❤️', '🔬', '🎨', '⭐'];
const app = $('#app');
const state = { user: null, inbox: null, rooms: [], roomsFailed: false, onRooms: null, roomId: null, msgsState: 'loading', msgs: [], filter: 'all', q: '', gq: '', results: [], sel: null, editing: null, ch: null, today: false, tasks: [], tasksState: 'loading' };
const urls = {};
const drafts = {}, edits = {}; // unsent text and unfinished edits, kept per room id (and the quick box's text under the user's id)
const sentAt = {}; // message id -> number of the latest load when it was sent
const gone = new Set(); // ids that the server has said are deleted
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

const inParts = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

// Count work that a reload would cut off, such as a send or an upload. The update button waits for it.
let working = 0;
async function busy(job) { working++; try { return await job(); } finally { working--; } }
// The same, but a second tap on the button does nothing until the first has finished.
async function once(button, job) {
  if (button.disabled) return;
  button.disabled = true; try { return await busy(job); } finally { button.disabled = false; }
}

// Browsers word a lost connection differently, and none of them say it plainly.
const noConnection = e => e?.name === 'AuthRetryableFetchError' || /failed to fetch|networkerror|load failed|network connection|internet connection/i.test(e?.message ?? e ?? '');
const plain = t => noConnection(t) ? 'No connection. Please try again.' : t;
// Without a login the server answers with an empty list, not an error. So when a list comes back empty,
// check that the login was in place: it cannot be renewed while the connection is down.
const loggedIn = async () => !!(await sb.auth.getSession()).data.session;

function toast(t, ms = 2500) {
  let el = $('#toast'); if (!el) { el = document.createElement('div'); el.id = 'toast'; document.body.append(el); }
  el.textContent = plain(t); el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => el.hidden = true, ms);
}

/* ---------- BACK AND FORWARD ---------- */
// Each browser history entry says what it shows: { room } for a room, { today } for Today, or both for a room
// that was opened from Today, so that Back returns there. Plus one of these for a pop-up:
//   pop: a pop-up is open, so Back closes it and nothing else
//   dup: the pop-up was closed another way, so this entry shows the same as the one before it, and Back skips it
let here = history.state || {};
function setHere(entry, how = 'replaceState', url) { here = entry; history[how](entry, '', url); }
const place = e => ({ room: e.room, today: e.today }); // an entry without its pop-up
// Rooms and Today take each other's place in the history, so Back always leads to the room list.
function switchTo(entry) {
  const open = here.room || here.today;
  setHere(open && here.dup ? { ...entry, dup: true } : entry, open || here.dup ? 'replaceState' : 'pushState');
}
if (here.pop) setHere({ ...place(here), dup: true }); // the page was refreshed with a pop-up open
function modal(html, look = 'sheet') {
  const m = document.createElement('div'); m.className = 'modal';
  m.innerHTML = `<div class="${look}">${html}</div>`;
  m.onclick = e => { if (e.target === m) m.remove(); };
  m.remove = () => {
    if (!m.isConnected) return;
    Element.prototype.remove.call(m);
    if (here.pop) setHere({ ...place(here), dup: true });
  };
  document.body.append(m);
  setHere({ ...place(here), pop: true }, here.pop || here.dup ? 'replaceState' : 'pushState');
  return m;
}
window.addEventListener('popstate', () => {
  const left = here; here = history.state || {};
  if (left.dup) { setHere(place(left)); return history.back(); }
  const open = $$('.modal');
  if (open.length) {
    open.forEach(m => m.remove());
    if (left.pop) return left.room && !state.roomId ? history.back() // the room has been deleted, so go back past it
      : setHere({ ...place(left), room: state.roomId ?? undefined }); // stay where the pop-up was opened
  }
  if (here.pop) setHere({ ...place(here), dup: true }); // Forward, to a pop-up that has closed
  if (!state.user) return;
  if (here.room && roomOf(here.room)) { if (here.room !== state.roomId) openRoom(here.room); }
  else if (here.today) { if (!state.today) openToday(); }
  else if (state.roomId || state.today) closeRoom();
});

/* ---------- INSTALL BUTTON (shows whenever app is not yet installed) ---------- */
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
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
    <form class="composer" id="quick">
      <textarea id="qText" rows="1" placeholder="Quick thought, pick a room later…"></textarea>
      ${micButton}<button class="ic send" title="Save to ${INBOX.name}">➤</button>
    </form>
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
        <input type="file" id="file" hidden accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip,.apk,application/vnd.android.package-archive,application/octet-stream">
        <textarea id="text" rows="1" placeholder="Write a message…"></textarea>
        ${micButton}<button class="ic send" title="Send">➤</button>
      </form>
    </section>
    <section id="today" hidden style="display:flex;flex-direction:column;min-height:0;flex:1">
      <header class="bar"><button class="ic back" id="tBack">←</button>${TODAY_ICON}<div class="grow"><b>Today</b><div class="prev" id="tInfo"></div></div></header>
      <div class="list" id="tasks"></div>
    </section>
  </main></div>`;
  bind(); syncInstall();
}

function bind() {
  $('#newRoom').onclick = () => roomForm();
  $('#logout').onclick = () => busy(async () => {
    const { error } = await sb.auth.signOut({ scope: 'local' }); // this device only
    if (error) toast(error.message);
  });
  $('#back').onclick = () => here.room ? history.back() : closeRoom();
  let gt; $('#gsearch').oninput = e => { clearTimeout(gt); gt = setTimeout(() => globalSearch(e.target.value.trim()), 250); };
  $('#roomList').onclick = e => {
    if (e.target.closest('[data-today]')) return openToday();
    const b = e.target.closest('[data-room]'); if (b) openRoom(b.dataset.room, b.dataset.msg);
  };
  $('#tBack').onclick = () => here.today ? history.back() : closeRoom();
  $('#tasks').onchange = e => busy(() => tickTask(e.target));
  $('#tasks').onclick = e => { const t = e.target.closest('button') && taskAt(e.target); if (t) openRoom(t.room_id, t.id, true); };
  $('#rSearchBtn').onclick = () => { const w = $('#rSearchWrap'); w.hidden = !w.hidden; if (!w.hidden) $('#rsearch').focus(); else { $('#rsearch').value = ''; state.q = ''; renderMsgs(); } };
  $('#rsearch').oninput = e => { state.q = e.target.value.trim(); renderMsgs(); };
  $('#rMenu').onclick = roomMenu;
  $('#filters').onclick = e => { const b = e.target.closest('[data-f]'); if (!b) return; state.filter = b.dataset.f; state.sel = null; renderFilters(); renderMsgs(true); };
  for (const [form, box, save] of [['#composer', '#text', send], ['#quick', '#qText', sendThought]]) {
    const ta = $(box);
    $(form).onsubmit = e => { e.preventDefault(); busy(save); };
    ta.oninput = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 140) + 'px'; };
    ta.onkeydown = e => {
      if (e.isComposing || e.keyCode === 229) return; // Enter is choosing a word in a language input tool
      if (e.key === 'Enter' && !e.shiftKey && matchMedia('(min-width:800px)').matches) { e.preventDefault(); busy(save); }
    };
  }
  setBox(drafts[state.user.id] || '', $('#qText'));
  $$('.mic').forEach(bindMic);
  $('#file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) busy(() => upload(f)); };
  $('#cancelEdit').onclick = cancelEdit;
  const box = $('#msgs');
  box.onclick = e => busy(() => msgClick(e));
  box.oninput = box.onchange = seekVoice;
  box.addEventListener('load', settle, true); box.addEventListener('error', photoFailed, true);
  // Scrolling up lets go of the newest message, and scrolling back down holds on to it again.
  box.onscroll = () => {
    const top = box.scrollTop;
    if (pin === 'end' && top < lastTop - 1) pin = null;
    if (!pin && box.scrollHeight - top - box.clientHeight < 10) pin = 'end';
    lastTop = top;
  };
  // A message that was opened from a search is held until the list is touched.
  for (const ev of ['wheel', 'touchstart', 'mousedown', 'keydown']) box.addEventListener(ev, () => { if (pin !== 'end') pin = null; }, { passive: true });
}

/* ---------- ROOMS ---------- */
const roomOf = (id = state.roomId) => state.rooms.find(r => r.id === id);
// Some phones never report that they are back online, so keep trying while something is missing.
function retryLater() {
  clearTimeout(retryLater.t);
  retryLater.t = setTimeout(() => {
    if (state.roomsFailed) loadRooms(true);
    else if (state.tasksState === 'failed') loadTasks();
    if (state.msgsState === 'failed') loadMsgs(false, true);
    sendWaiting();
  }, 10e3);
}
async function loadRooms(quiet) {
  loadTasks();
  const seq = loadRooms.seq = (loadRooms.seq || 0) + 1;
  // Get each room with its newest message, so the preview always shows what is really there.
  let { data, error } = await sb.from('rooms').select('*,messages(id,type,content,file_name,file_path)')
    .order('created_at', { referencedTable: 'messages', ascending: false }).order('id', { referencedTable: 'messages', ascending: false })
    .limit(1, { referencedTable: 'messages' });
  // If the server cannot answer that, the preview saved with the room is the next best thing.
  if (error && !noConnection(error)) ({ data, error } = await sb.from('rooms').select('*'));
  if (!error && !data.length && !await loggedIn()) error = { message: 'Failed to fetch' };
  if (!state.user) return false;
  if (seq < (loadRooms.shown || 0)) return true; // a newer list is already on screen
  if (error) { state.roomsFailed = true; renderRooms(); if (!quiet) toast(error.message); retryLater(); return false; }
  loadRooms.shown = seq; state.roomsFailed = false;
  state.rooms = data.filter(r => !gone.has(r.id)).map(({ messages, ...r }) => ({ ...r, newest: messages?.[0]?.id, preview: messages ? previewOf(messages[0]) : r.last_preview }));
  if (state.rooms.some(r => gone.has(r.newest))) setTimeout(loadRooms, 1000, true); // deleted while this was loading
  if (state.roomId) { roomOf() ? setHeader() : leaveRoom(); }
  renderRooms(); renderToday(); sendWaiting();
  const then = state.onRooms; state.onRooms = null; if (then) await then();
  return true;
}
// The same text the database saves as last_preview when a message is sent, except that a voice note is called one.
function previewOf(m) {
  if (!m) return null;
  const t = m.type === 'image' ? '🖼 ' + (m.content || m.file_name) : m.type === 'file' ? fileLine(m) : m.content;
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
    <div class="prev">${esc(r.preview || (r.id === state.inbox ? 'Nothing to sort' : 'No messages yet'))}</div></div></button>`;
}
// The inbox first, then pinned rooms, then the newest.
const sortedRooms = () => [...state.rooms].sort((a, b) => ((b.id === state.inbox) - (a.id === state.inbox)) || (b.pinned - a.pinned) || (new Date(b.last_at) - new Date(a.last_at)));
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
  const rs = sortedRooms();
  box.innerHTML = rs.length ? todayRow() + rs.map(roomRow).join('')
    : state.roomsFailed ? '<div class="empty">Could not load your rooms.<br>They are safe and will show here when you are online.</div>'
    : '<div class="empty">No rooms yet.<br>Tap ＋ to create one, or write a quick thought below.</div>';
}
// Every icon with the words that find it in the search. Icons added to phones after 2019 are left out, because older ones show an empty box.
const ICON_SETS = [
  ['💼', 'Work & study', '💬 chat message talk|📝 homework exam note memo write|📚 books library reading|💼 briefcase job office|💡 idea light bulb|📖 open book read|📓 notebook|📔 journal diary|📒 ledger notes|📕 red book|📗 green book|📘 blue book|📙 orange book|✏️ pencil write draw|🖊️ pen|🖋️ fountain pen|✒️ nib ink|🖍️ crayon|📄 page document|📃 page scroll|📜 scroll history|📑 tabs bookmarks|🔖 bookmark|📰 news newspaper|🗞️ newspaper|📋 clipboard list|📁 folder|📂 open folder|🗂️ dividers files|🗃️ card box archive|🗄️ file cabinet|📥 inbox|📤 outbox|📦 box package parcel|📌 pin pushpin|📍 place pin location|📎 paperclip attach|🖇️ paperclips|📏 ruler|📐 maths triangle ruler geometry|✂️ scissors cut|📅 calendar date|🗓️ calendar plan|⏰ alarm clock|⏳ hourglass time wait|⌛ hourglass done|⏱️ stopwatch|🕰️ clock|⌚ watch|📈 growth chart up|📉 chart down|📊 bar chart stats|💰 money bag savings|💵 cash dollar money|💸 spending money|💳 card bank payment|🧾 receipt bill|🏦 bank|🧮 abacus maths count|💻 laptop computer code|🖥️ desktop computer|⌨️ keyboard|🖱️ mouse|🖨️ printer|💾 save disk|💿 disc cd|📱 phone mobile|☎️ telephone call|📞 call receiver|📧 email mail|✉️ envelope letter mail|💌 love letter|📬 mailbox post|📮 postbox|🌐 web internet globe|🔗 link chain|📡 satellite signal|🔋 battery|🔌 plug electric|⚙️ gear settings|🔧 wrench repair|🔨 hammer build|🛠️ tools|🔩 bolt screw|🧰 toolbox|🧲 magnet|⚖️ law balance scales|🏫 school|🎓 graduation college degree|🎒 school bag backpack|⚛️ atom physics science|🔤 letters language abc|🔢 numbers maths|🔬 microscope science|🔭 telescope astronomy|🧪 test tube chemistry|⚗️ alchemy chemistry|🧬 dna biology|🧫 petri dish biology|🔎 search find|🤝 handshake deal meeting|📣 megaphone announce|📢 loudspeaker announce|🏆 trophy win|🥇 gold medal first|🎖️ medal award'],
  ['🏠', 'Home & shopping', '🏠 house home|🏡 garden house home|🛋️ sofa living room|🛏️ bed bedroom sleep|🚪 door|🪑 chair|🚿 shower bath|🛁 bathtub|🚽 toilet|🧹 broom cleaning|🧺 laundry basket|🧻 paper roll|🧼 soap clean|🧽 sponge|🪒 razor|🧴 lotion shampoo|🗑️ bin trash|🔑 password key|🗝️ old key|🔒 lock private|🔓 unlock open|🔐 password secure secret|🛡️ shield safe|🔦 torch flashlight|🕯️ candle|🖼️ picture frame photo|🧸 teddy toy|🧷 safety pin|🧵 thread sewing|🧶 yarn knitting|🛒 shopping cart groceries|🛍️ shopping bags|🏪 shop store|🏷️ tag price label|🎁 gift present|👕 tshirt clothes|👔 shirt tie clothes|👖 jeans trousers|👗 dress|🥻 sari clothes|👚 blouse clothes|🧥 coat jacket|🧣 scarf|🧤 gloves|🧦 socks|👟 shoes sneakers|👠 heels shoes|🥿 flat shoes|🥾 trek boots hiking|👡 sandals slippers|👜 handbag purse|👛 purse|👝 pouch|💍 anniversary ring jewellery wedding|💎 diamond gem|📿 beads|💄 lipstick makeup|💅 nails polish|💈 barber haircut|👓 glasses|🕶️ sunglasses|👑 crown king queen|🎩 top hat|🧢 cap hat|👒 hat|🌂 umbrella|☂️ umbrella rain'],
  ['🍕', 'Food & drink', '🍕 pizza|🍔 burger|🍟 fries|🌭 hot dog|🥪 sandwich|🌮 taco|🌯 wrap burrito|🥙 falafel wrap|🧆 falafel|🥗 salad healthy|🍲 stew curry pot|🍛 curry rice|🍚 rice|🍜 noodles ramen|🍝 pasta spaghetti|🥘 pan paella|🍣 sushi|🍱 lunch box tiffin|🥟 dumpling momo samosa|🍤 prawn shrimp|🍳 recipe cooking egg breakfast|🥚 egg|🥞 pancakes|🧇 waffle|🥓 bacon|🍗 chicken leg|🥩 meat steak|🍞 bread|🥐 croissant|🥖 baguette bread|🥨 pretzel|🥯 bagel|🧀 cheese|🧈 butter|🧂 salt|🥫 can tin|🍿 popcorn movie|🍎 apple fruit|🍐 pear fruit|🍊 orange fruit|🍋 lemon fruit|🍌 banana fruit|🍉 watermelon fruit|🍇 grapes fruit|🍓 strawberry fruit|🍒 cherry fruit|🍑 peach fruit|🥭 mango fruit|🍍 pineapple fruit|🥥 coconut|🥝 kiwi fruit|🍅 vegetable tomato|🥑 avocado|🍆 vegetable aubergine brinjal eggplant|🥔 vegetable potato|🥕 carrot vegetable|🌽 vegetable corn|🌶️ chilli spicy|🥒 vegetable cucumber|🥦 broccoli vegetable|🥬 vegetable greens spinach leafy|🧄 vegetable garlic|🧅 vegetable onion|🥜 peanuts nuts|🍄 vegetable mushroom|🍦 ice cream|🍨 ice cream bowl|🍧 shaved ice gola|🍩 donut|🍪 cookie biscuit|🎂 birthday cake|🍰 cake slice|🧁 cupcake muffin|🥧 pie|🍫 chocolate|🍬 sweet candy|🍭 lollipop|🍮 pudding custard|🍯 honey|☕ coffee tea chai|🍵 green tea|🧃 juice box|🥤 soft drink soda|🥛 milk|🍼 baby bottle|🧉 mate drink|🧊 ice|🍷 wine|🍺 beer|🥂 cheers toast|🍸 cocktail|🍹 tropical drink|🍽️ plate restaurant dinner|🍴 fork knife|🥄 spoon|🥢 chopsticks|🥣 bowl cereal|🔪 knife'],
  ['✈️', 'Travel & places', '✈️ plane flight travel|🛫 take off flight|🛬 landing flight|🧳 luggage suitcase trip|🛂 passport|🎫 ticket|🗺️ map|🧭 compass|🚗 car drive|🚕 taxi cab|🚙 jeep car|🚌 bus|🚎 trolleybus|🏎️ racing car|🚓 police car|🚑 ambulance|🚒 fire engine|🚚 truck delivery|🚜 tractor farm|🛺 auto rickshaw|🏍️ bike motorbike motorcycle|🛵 scooter|🚲 bike bicycle cycle|🛴 kick scooter|🛹 skateboard|🚂 train engine|🚆 train|🚇 metro subway|🚄 fast train|🚁 helicopter|🚀 rocket launch space|🛸 ufo space|🛰️ satellite space|⛵ sailing boat|🚤 speedboat|🚢 ship cruise|⚓ anchor|⛽ petrol fuel|🚦 traffic light|🚧 construction|🏖️ beach holiday|🏝️ island|🏜️ desert|🏕️ camping|⛺ tent camping|⛰️ trek hiking mountain|🏔️ snowy mountain|🗻 mount fuji|🌋 volcano|🏞️ park nature|🏙️ city|🌆 city sunset|🌃 night city|🌉 bridge|🌅 sunrise|🌄 sunrise mountains|🏢 office building|🏥 hospital|🏨 hotel|🏭 factory|🏛️ museum government|🏰 castle|🏯 japanese castle|🏟️ stadium|🗼 tower|🗽 statue liberty|⛲ fountain|🎡 ferris wheel fair|🎢 roller coaster|🎠 carousel|🎪 circus tent'],
  ['🌿', 'Nature & animals', '🌿 herb leaf|🌱 plant seedling grow|🌲 pine tree|🌳 tree|🌴 palm tree|🌵 cactus|🍀 clover luck|🍃 leaves wind|🍂 autumn leaves|🍁 maple leaf|🌾 wheat farm|🌸 blossom flower|🌹 rose flower|🌺 hibiscus flower|🌻 sunflower|🌼 daisy flower|🌷 tulip flower|💐 bouquet flowers|☀️ sun sunny|🌤️ sun cloud|⛅ cloudy|☁️ cloud|🌧️ rain|⛈️ storm|❄️ snow snowflake winter|☃️ snowman winter|🌈 rainbow|🌊 wave sea ocean|💧 water drop|🔥 fire hot streak|⚡ lightning energy|🌙 moon night|🌕 full moon|🌍 earth world|🌏 earth asia world|🪐 planet saturn|☄️ comet|🌌 galaxy milky way|🐶 dog puppy pet|🐱 cat kitten pet|🐭 mouse|🐹 hamster|🐰 rabbit bunny|🦊 fox|🐻 bear|🐼 panda|🐨 koala|🐯 tiger|🦁 lion|🐮 cow|🐷 pig|🐸 frog|🐵 monkey|🙈 shy monkey|🐘 elephant|🦒 giraffe|🦓 zebra|🐪 camel|🐎 horse|🦄 unicorn|🐑 sheep|🐐 goat|🦌 deer|🐺 wolf|🦘 kangaroo|🦥 sloth|🦦 otter|🦔 hedgehog|🐿️ squirrel|🦇 bat|🐔 chicken hen|🐣 chick hatching|🐥 chick|🐦 bird|🐧 penguin|🕊️ dove peace|🦅 eagle|🦆 duck|🦢 swan|🦉 owl|🦚 peacock|🦜 parrot|🦩 flamingo|🐢 turtle|🐍 snake|🦎 lizard|🐊 crocodile|🐉 dragon|🦕 dinosaur|🐳 whale|🐬 dolphin|🐟 fish|🐠 tropical fish|🦈 shark|🐙 octopus|🦀 crab|🐚 shell|🦋 butterfly|🐝 bee honey|🐞 ladybird ladybug|🐜 ant|🕷️ spider|🐌 snail|🐾 paws pet'],
  ['⚽', 'Hobbies & sport', '🎵 music note song|🎶 music notes song|🎧 headphones music|🎤 music microphone singing|🎸 music guitar|🎹 music piano keyboard|🥁 music drums|🎻 music violin|🎷 music saxophone|🎺 music trumpet|🪕 music banjo|📻 music radio|📺 tv television|🎬 film movie video|🎥 movie camera video|🎞️ film frames|📷 camera photo|📸 camera flash photo|🎨 art paint|🖌️ paintbrush art|🎭 theatre drama|🎮 video game gaming|🕹️ joystick game|🎲 dice board game|♟️ chess|🧩 puzzle|🃏 joker cards|🎳 bowling|🎯 target goal darts|🪁 kite|🪀 yoyo|🎣 fishing|⚽ football soccer|🏏 cricket|🏀 basketball|🏐 volleyball|🎾 tennis|🏸 badminton|🏓 table tennis ping pong|🏈 american football|⚾ baseball|🏑 hockey|🏒 ice hockey|🥊 boxing|🥋 martial arts karate judo|⛳ golf|🏹 archery bow|🏋️ weights gym lifting|🏃 running run|🚶 walking walk|🚴 cycling|🏊 swimming|🏄 surfing|🧗 climbing|🤸 gymnastics|🧘 yoga meditation|💪 strong muscle fitness gym|⛷️ skiing|🏂 snowboard|⛸️ ice skating|🥅 goal net|🏁 finish race|💃 dance|🕺 dance|🪂 parachute|🤿 diving'],
  ['🎉', 'Celebrations & faith', '🎉 party celebrate|🎊 confetti party|🎈 balloon party|🪔 festival diya lamp diwali|🎆 fireworks|🎇 sparkler fireworks|🧨 firecracker|🎀 ribbon bow|🎄 christmas tree|🎅 santa christmas|🎃 halloween pumpkin|🧧 red envelope|🎏 streamers|🏮 lantern|🎐 wind chime|🛕 temple hindu|🕌 mosque|⛪ church|🕍 synagogue|⛩️ shrine|🕉️ om hindu|☪️ islam crescent|✝️ cross christian|☸️ dharma buddhist wheel|✡️ star david jewish|☯️ yin yang|🙏 prayer pray thanks namaste|👰 bride wedding|🤵 groom wedding|💒 wedding'],
  ['😊', 'People & feelings', '😊 happy smile|😀 grin happy|😂 laugh funny|🙂 smile|😉 wink|😍 love eyes|🥰 love|😘 kiss|😎 cool|🤓 nerd study|🤔 thinking|😌 calm relaxed|😴 sleep tired|🥳 party birthday|🤩 star excited|😇 angel|🤗 hug|😢 sad cry|😭 crying|😔 sad|😤 frustrated|😡 angry|😱 scared shock|🥺 please|🤯 mind blown|🤫 secret quiet|🤒 sick ill|👻 ghost|🤖 robot ai|👽 alien|💩 poop|👶 kids baby child|👦 boy|👧 girl|👨 man|👩 woman|👴 grandfather old|👵 grandmother old|👪 family|👫 couple friends|👭 friends women|👬 friends men|👤 person me|👥 people group team|👋 wave hello|👍 thumbs up good|👎 thumbs down|👏 clap|🙌 hands up|✌️ peace victory|🤞 fingers crossed luck|👌 ok|✊ fist|👊 punch|🤙 call me|✍️ writing hand|👀 eyes look|👁️ eye|👂 ear listen|🧠 brain mind|🦷 tooth dentist|🦴 bone|🩺 doctor stethoscope health|💊 medicine pill health|💉 injection vaccine|🩹 bandage|🌡️ thermometer fever|👣 footprints steps'],
  ['❤️', 'Symbols', '❤️ red heart love|🧡 orange heart|💛 yellow heart|💚 green heart|💙 blue heart|💜 purple heart|🖤 black heart|🤍 white heart|🤎 brown heart|💔 broken heart|💕 hearts love|💖 sparkling heart|💘 heart arrow|💝 heart gift|⭐ star favourite favorite|🌟 glowing star|✨ sparkles magic|💫 dizzy star|💥 boom bang|💯 hundred full marks|✅ todo done check tick|☑️ checkbox tick|✔️ tick check|❌ cross no wrong|❗ exclamation important|❓ question help|⚠️ warning careful|🚫 forbidden no|⛔ stop no entry|🛑 stop|🔔 bell reminder|🔕 mute silent|🔴 red circle|🟠 orange circle|🟡 yellow circle|🟢 green circle|🔵 blue circle|🟣 purple circle|🟤 brown circle|⚫ black circle|⚪ white circle|🟥 red square|🟧 orange square|🟨 yellow square|🟩 green square|🟦 blue square|🟪 purple square|🔶 orange diamond|🔷 blue diamond|♻️ recycle|♾️ infinity forever|➕ plus add|➡️ arrow right|⬆️ arrow up|🔄 refresh repeat|🔁 repeat loop|▶️ play|🆕 new|🆓 free|🆗 ok|🆘 sos emergency help|ℹ️ info information|💤 sleep zzz|💭 thought dream|🗨️ speech bubble|💢 anger|🎴 cards|🔮 crystal ball future|🧿 evil eye nazar|🏳️ white flag|🚩 red flag|💣 bomb|⚔️ swords battle|🧱 brick wall|⛓️ chains']
].map(([tab, name, list]) => ({ tab, name, icons: list.split('|').map(x => ({ icon: x.split(' ', 1)[0], words: x.slice(x.indexOf(' ') + 1) })) }));
// One whole emoji, including flags, skin tones and joined ones such as families.
const EMOJI = /\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3|\p{Extended_Pictographic}[\p{Emoji_Modifier}\uFE0F\u{E0020}-\u{E007F}]*(?:\u200D\p{Extended_Pictographic}[\p{Emoji_Modifier}\uFE0F]*)*/u;
function findIcons(q) {
  const typed = EMOJI.exec(q)?.[0], bare = t => t.replace(/\uFE0F/g, ''), all = ICON_SETS.flatMap(s => s.icons.map(x => ({ ...x, set: s.name })));
  // Some keyboards leave out the mark (FE0F) that shows a sign such as ❤️ in color, so put it back.
  if (typed) return [all.find(x => bare(x.icon) === bare(typed)) || { icon: /\p{Emoji_Presentation}|\uFE0F/u.test(typed) ? typed : typed + '\uFE0F', words: 'Your emoji' }];
  // Every word typed must start one of the icon's words, or be the plural of one.
  return all.filter(x => q.toLowerCase().split(/\s+/).every(w => `${x.words} ${x.set.toLowerCase()}`.split(' ').some(k => k.startsWith(w) || k + 's' === w)));
}
function roomForm(room) {
  let color = room?.color || COLORS[0], icon = room?.icon || ICONS[0];
  const grid = list => `<div class="pick">${list.map(x => `<button type="button" data-v="${esc(x.icon)}" title="${esc(x.words)}">${esc(x.icon)}</button>`).join('')}</div>`;
  const sets = [{ tab: '⭐', name: 'Popular', icons: ICONS.map(i => findIcons(i)[0]) }, ...ICON_SETS];
  const m = modal(`<h3>${room ? 'Edit room' : 'New room'}</h3>
    <div class="named"><div class="avatar" id="fIcon"></div><input id="fName" maxlength="40" placeholder="Room name" value="${esc(room?.name || '')}"></div>
    <p class="lbl">Color</p><div class="pick colors" id="pColor">${COLORS.map(c => `<button type="button" data-v="${c}" aria-label="Color ${c}" style="background:${c}"></button>`).join('')}<label title="Any color">＋<input type="color" id="fColor" aria-label="Any color"></label></div>
    <input id="fFind" type="search" enterkeyhint="search" autocomplete="off" placeholder="Search icons, or type any emoji">
    <nav class="jump" id="fJump">${sets.map((s, i) => `<button type="button" data-i="${i}" title="${esc(s.name)}">${s.tab}</button>`).join('')}</nav>
    <div class="icons" id="pIcon"></div>
    <div class="row"><button class="btn ghost" id="fCancel">Cancel</button><button class="btn" id="fSave">Save</button></div>`);
  const box = $('#pIcon', m), find = $('#fFind', m), any = $('#fColor', m), sheet = $('.sheet', m);
  const mark = () => {
    const own = !COLORS.includes(color);
    $$('#pColor button', m).forEach(b => b.classList.toggle('on', b.dataset.v === color));
    any.value = color; any.parentNode.classList.toggle('on', own); any.parentNode.style.background = own ? color : '';
    $$('button', box).forEach(b => b.classList.toggle('on', b.dataset.v === icon));
    $('#fIcon', m).textContent = icon; $('#fIcon', m).style.background = color;
  };
  const showIcons = () => {
    const q = find.value.trim(), found = q ? findIcons(q) : [];
    if (EMOJI.test(q)) icon = found[0].icon; // typing an emoji chooses it
    box.innerHTML = !q ? sets.map(s => `<div class="sec">${esc(s.name)}</div>${grid(s.icons)}`).join('')
      : found.length ? grid(found) : '<div class="empty">No icon found. You can also type an emoji from your keyboard.</div>';
    box.scrollTop = 0; mark();
  };
  showIcons(); $('#fName', m).focus();
  const chosen = $('.on', box); if (chosen) box.scrollTop = chosen.offsetTop - 80; // start at the room's own icon
  // The keyboard of a phone covers the bottom of the page, so keep the form in the part that can still be seen.
  const vv = window.visualViewport;
  const fit = e => {
    if (!m.isConnected) { vv.removeEventListener('resize', fit); vv.removeEventListener('scroll', fit); return; }
    if (vv.scale > 1.01) return; // zoomed in by hand
    m.style.top = vv.offsetTop + 'px'; m.style.height = vv.height + 'px'; sheet.style.maxHeight = vv.height * .9 + 'px';
    if (e.type === 'resize' && document.activeElement === find) toFind();
  };
  if (vv) { vv.addEventListener('resize', fit); vv.addEventListener('scroll', fit); }
  // And bring the search up, so that what it finds is in view below it.
  const toFind = () => { sheet.scrollTop += find.getBoundingClientRect().top - sheet.getBoundingClientRect().top - 12; };
  find.onfocus = () => setTimeout(toFind, 100);
  find.oninput = showIcons;
  find.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) find.blur(); }; // puts the keyboard away
  $('#fJump', m).onclick = e => {
    const b = e.target.closest('[data-i]'); if (!b) return;
    if (find.value) { find.value = ''; showIcons(); }
    const title = $$('.sec', box)[b.dataset.i]; box.scrollTop = title.nextElementSibling.offsetTop - title.offsetHeight;
  };
  $('#pColor', m).onclick = e => { if (e.target.dataset.v) { color = e.target.dataset.v; mark(); } };
  any.oninput = () => { color = any.value; mark(); };
  box.onclick = e => { if (e.target.dataset.v) { icon = e.target.dataset.v; mark(); } };
  $('#fCancel', m).onclick = () => m.remove();
  $('#fSave', m).onclick = () => once($('#fSave', m), async () => {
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
    <button class="btn ghost block" id="m2" ${r.id === state.inbox ? 'hidden' : ''}>${r.pinned ? '📌 Unpin room' : '📌 Pin room'}</button>
    <button class="btn danger block" id="m3">🗑 Delete room</button>`);
  $('#m1', m).onclick = () => { m.remove(); roomForm(r); };
  $('#m2', m).onclick = () => busy(async () => {
    m.remove();
    const { data, error } = await sb.from('rooms').update({ pinned: !r.pinned }).eq('id', r.id).select('id');
    if (error || !data.length) toast(error ? error.message : 'Could not change this room. It may have been deleted.');
    loadRooms(true);
  });
  $('#m3', m).onclick = () => busy(async () => {
    if (!confirm(`Delete "${r.name}" and everything in it?`)) return;
    m.remove();
    const { data, error: e1 } = await fetchAll(() => sb.from('messages').select('id,file_path').eq('room_id', r.id).not('file_path', 'is', null).order('id'));
    if (e1) return toast(e1.message);
    const { data: gone, error } = await sb.from('rooms').delete().eq('id', r.id).select('id');
    if (error) return toast(error.message);
    if (!gone.length) { toast('Could not delete this room'); return loadRooms(); }
    if (state.roomId === r.id) leaveRoom();
    waiting.filter(n => n.room === r.id).forEach(forget);
    loadRooms();
    // Files go last, once the room is confirmed deleted. If anything above fails, nothing is lost.
    for (const part of inParts(data, PAGE)) {
      // A message that was moved to another room in the meantime still exists, so its file must stay.
      const checks = await Promise.all(inParts(part, 100).map(p => sb.from('messages').select('id').in('id', p.map(x => x.id))));
      if (checks.some(c => c.error)) return; // cannot tell, so keep them
      const moved = new Set(checks.flatMap(c => c.data.map(x => x.id))), files = part.filter(x => !moved.has(x.id)).map(x => x.file_path);
      if (files.length) await sb.storage.from('attachments').remove(files);
    }
  });
}
async function openRoom(id, hl, fromToday) {
  const moved = state.roomId !== id;
  state.today = false; $('#today').hidden = $('#empty').hidden = true; $('#room').hidden = false; $('#shell').classList.add('in-room');
  if (moved || hl) {
    stash();
    if (moved) { state.roomId = id; state.msgs = []; state.msgsState = 'loading'; }
    state.filter = 'all'; state.q = ''; state.sel = null; cancelEdit();
    $('#rsearch').value = ''; $('#rSearchWrap').hidden = true;
  }
  if (moved && fromToday) setHere({ room: id, today: true }, here.dup ? 'replaceState' : 'pushState');
  else if (moved) switchTo({ room: id, today: here.room && here.today });
  setHeader(); renderFilters(); renderRooms(); renderMsgs(true);
  if (await loadMsgs(!hl)) resumeEdit(id);
  const el = hl && $(`.msg[data-id="${hl}"]`);
  if (el) { pin = hl; settle(); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 2500); }
}
function closeRoom() {
  stopVoice(); stash(); state.roomId = null; state.today = false; state.msgs = []; cancelEdit();
  $('#today').hidden = $('#room').hidden = true; $('#empty').hidden = false; $('#shell').classList.remove('in-room'); renderRooms();
}
// The open room no longer exists.
function leaveRoom() { closeRoom(); if (here.room) history.back(); }
function setHeader() {
  const r = roomOf(); if (!r) return;
  $('#rName').textContent = r.name; $('#rIcon').textContent = r.icon; $('#rIcon').style.background = r.color;
}
function renderFilters() {
  const F = [['all', 'All'], ['tasks', 'Tasks'], ['links', 'Links'], ['images', 'Images'], ['voice', 'Voice'], ['docs', 'Docs/PDFs']];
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
  data = data.filter(m => !gone.has(m.id));
  const got = new Set(data.map(m => m.id));
  state.msgs = data.concat(state.msgs.filter(m => m.room_id === id && sentAt[m.id] >= seq && !got.has(m.id)));
  renderMsgs(scroll);
  return true;
}
function visible() {
  const q = state.q.toLowerCase(), f = state.filter;
  return state.msgs.filter(m => {
    if (f === 'tasks' && !m.is_task) return false;
    if (f === 'links' && !linksIn(m.content || '').length) return false;
    if (f === 'images' && m.type !== 'image') return false;
    if (f === 'voice' && !voiceSecs(m)) return false;
    if (f === 'docs' && (m.type !== 'file' || voiceSecs(m))) return false;
    return !q || (m.content || '').toLowerCase().includes(q) || (m.file_name || '').toLowerCase().includes(q);
  });
}
function msgHtml(m) {
  let body = '';
  const photo = m.type === 'image' && !unreadable.has(m.file_path);
  if (photo) body += `<img class="att" data-path="${esc(m.file_path)}" alt="${esc(m.file_name)}">`;
  else if (m.type === 'image') body += `<a class="file" href="#">🖼 <span>${esc(m.file_name)}</span><small>${fmtSize(m.file_size)}</small></a><div class="muted">This browser cannot show this photo. Tap it to download.</div>`;
  if (voiceSecs(m)) body += voiceHtml(m);
  else if (m.type === 'file') body += `<a class="file" href="#">📄 <span>${esc(m.file_name)}</span><small>${fmtSize(m.file_size)}</small></a>`;
  if (m.content) body += `<div class="txt">${linkify(m.content)}</div>`;
  const move = `<button data-act="move">Move to room</button>`; // always in reach in the inbox
  const acts = state.sel === m.id ? `<div class="acts">${move}<button data-act="copy">Copy</button><button data-act="edit">Edit</button>${m.file_path ? '<button data-act="save">Download</button>' : ''}
    <button data-act="pin">${m.pinned ? 'Unpin' : 'Pin'}</button><button data-act="task">${m.is_task ? 'Remove task' : 'Make task'}</button>
    <button data-act="del" class="red">Delete</button></div>` : m.room_id === state.inbox ? `<div class="acts">${move}</div>` : '';
  return `<div class="msg ${m.is_task && m.task_done ? 'done' : ''} ${m.pinned ? 'pinned' : ''}" data-id="${m.id}">
    <div class="bubble">${m.is_task ? `<input type="checkbox" class="chk" ${m.task_done ? 'checked' : ''}>` : ''}
    <div class="mb">${body}<div class="meta">${m.pinned ? '📌 ' : ''}${m.edited ? 'edited · ' : ''}${fmtFull(m.created_at)}</div></div></div>${acts}</div>`;
}
// What the list stays on while photos load and change its height:
// 'end' for the newest message, a message id after a search, or null once the person has scrolled away.
let pin = null, lastTop = 0;
function settle() {
  const box = $('#msgs'); if (!box || !pin) return;
  if (pin === 'end') box.scrollTop = box.scrollHeight;
  else $(`.msg[data-id="${pin}"]`, box)?.scrollIntoView({ block: 'center' });
  lastTop = box.scrollTop;
}
function renderMsgs(scroll) {
  const box = $('#msgs'); if (!box) return;
  const near = pin === 'end' || box.scrollHeight - box.scrollTop - box.clientHeight < 120, top = box.scrollTop, list = visible();
  const unsaved = waitingHere().map(waitingHtml).join('');
  const html = (list.length ? list.map(msgHtml).join('') : unsaved && state.msgsState === 'ready' ? ''
    : `<div class="empty">${state.msgs.length ? 'Nothing matches.' : { loading: 'Loading…', failed: 'Could not load this room.<br>Your messages are safe and will show here when you are online.', ready: state.roomId === state.inbox ? 'Nothing to sort. Quick thoughts wait here until you pick a room.' : 'No messages yet. Write something below.' }[state.msgsState]}</div>`) + unsaved;
  if (html !== box.shown) { // if nothing changed, leave the page alone, so selected text stays selected
    const loaded = new Map($$('img[src]', box).map(i => [i.dataset.path, i]));
    box.innerHTML = box.shown = html;
    $$('img[data-path]', box).forEach(i => { const same = loaded.get(i.dataset.path); if (same) i.replaceWith(same); });
  }
  $$('img[data-path]:not([src])', box).forEach(showPhoto); showVoice();
  if (scroll || near && (!pin || pin === 'end')) pin = 'end';
  else if (pin === 'end') pin = null;
  if (pin) settle(); else { box.scrollTop = top; lastTop = box.scrollTop; }
}

/* ---------- PHOTOS AND FILES ---------- */
async function signed(path) {
  const c = urls[path]; if (c && c.exp > Date.now()) return c.u;
  const { data } = await sb.storage.from('attachments').createSignedUrl(path, 3600);
  if (!data) return ''; urls[path] = { u: data.signedUrl, exp: Date.now() + 3000e3 }; return data.signedUrl;
}
const readable = {}; // path -> a copy of a photo that this browser can show, when it cannot show the original
const unreadable = new Set(); // paths of photos that cannot be shown here at all
async function showPhoto(i) {
  const u = readable[i.dataset.path] || await signed(i.dataset.path);
  if (u && !i.src) i.src = u;
}
async function photoFailed(e) {
  const i = e.target, path = i.dataset.path; if (!path) return;
  i.removeAttribute('src'); delete urls[path]; // the next time the list is drawn, it is tried again
  const name = i.alt; i.alt = 'Opening photo…';
  const copy = await readablePhoto(path);
  if (copy === null) { unreadable.add(path); return renderMsgs(); }
  if (copy) readable[path] = readable[path] || URL.createObjectURL(copy);
  i.alt = name; if (copy) $$('img[data-path]:not([src])').filter(x => x.dataset.path === path).forEach(showPhoto); // in the list and in the viewer
}
// Returns a copy that this browser can show, null if there is no way to show it, or undefined if it could not be downloaded.
// Many iPhone and Samsung photos are HEIC, which only some browsers can show. The saved file is never changed.
const opening = {};
function readablePhoto(path) {
  return opening[path] = opening[path] || (async () => {
    try {
      const u = await signed(path), r = u && await fetch(u); if (!r || !r.ok) return;
      const file = await r.blob();
      if (/^ftyp(he|mif1|msf1)/.test(await file.slice(4, 12).text())) return await convertHeic(file);
      return await createImageBitmap(file).then(() => file, () => null); // it may only have failed to download the first time
    } catch { } finally { delete opening[path]; }
  })();
}
let heicWorker = null, heicCount = 0;
function convertHeic(file) {
  const w = heicWorker = heicWorker || new Worker('heic-worker.js'), id = ++heicCount;
  return new Promise(resolve => {
    const done = result => { w.removeEventListener('message', got); w.removeEventListener('error', failed); resolve(result); };
    const got = ({ data }) => { if (data.id === id) done(data.jpeg); };
    const failed = e => { e.preventDefault(); heicWorker = null; done(undefined); }; // the converter could not be loaded, so try again later
    w.addEventListener('message', got); w.addEventListener('error', failed);
    w.postMessage({ id, file });
  });
}
// Files that the browser can show open in a new tab. The others are downloaded under their own name.
function canShow(m) {
  const t = (m.file_type || '').toLowerCase();
  if (t.startsWith('image/')) return !unreadable.has(m.file_path);
  if (/^(audio|video)\//.test(t)) return !!document.createElement('video').canPlayType(t);
  if (t === 'application/pdf') return navigator.pdfViewerEnabled !== false;
  return /^(text\/(plain|markdown|css|javascript|xml)|application\/(json|javascript|xml))$/.test(t.split(';')[0]);
}
async function openFile(m, save = !canShow(m)) {
  // A new tab has to be opened straight away, or the browser blocks it. Downloads need one only on iPhone and iPad.
  const tab = !save || isIOS, w = tab && window.open('', '_blank'), failed = save ? 'Could not download file' : 'Could not open file';
  if (tab && !w) return toast(failed);
  if (save) delete urls[m.file_path]; // ask again, which also checks the connection and that the file is there
  const u = !save && readable[m.file_path] || await signed(m.file_path);
  if (!u) { if (w) w.close(); return toast(failed); }
  const url = save ? `${u}&download=${encodeURIComponent(m.file_name)}` : u;
  if (tab) w.location = url; else { const a = document.createElement('a'); a.href = url; a.download = m.file_name; a.click(); }
}
async function msgClick(e) {
  if (e.target.closest('.voice')) { if (e.target.closest('button')) playVoice(e.target.closest('.voice').dataset.voice); return; }
  if (e.target.closest('[data-wait]')) return waitingClick(e.target);
  const el = e.target.closest('.msg'); if (!el) return;
  const m = state.msgs.find(x => x.id === el.dataset.id); if (!m) return;
  if (e.target.closest('a:not(.file)')) return;
  if (e.target.classList.contains('chk')) return patch(m, { task_done: e.target.checked });
  if (e.target.closest('img.att')) return openPhotos(m);
  if (e.target.closest('.file')) { e.preventDefault(); return openFile(m); }
  const b = e.target.closest('[data-act]'); if (b) return act(b.dataset.act, m);
  const picked = getSelection(); if (!picked.isCollapsed && el.contains(picked.anchorNode)) return; // text was just selected
  state.sel = state.sel === m.id ? null : m.id; renderMsgs();
}
async function patch(m, p) {
  const old = Object.fromEntries(Object.keys(p).map(k => [k, m[k]]));
  Object.assign(m, p); renderMsgs(); renderToday();
  patching++;
  const { data, error } = await sb.from('messages').update(p).eq('id', m.id).select('id');
  patching--; loadTasks.from = (loadTasks.seq || 0) + 1; loadTasks();
  if (!error && data.length) { if ('content' in p) busy(() => refreshPreview(m.room_id)); return true; }
  Object.assign(m, old); renderMsgs(); renderToday();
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
  } else if (a === 'save') { state.sel = null; renderMsgs(); await openFile(m, true);
  } else if (a === 'pin') { state.sel = null; await patch(m, { pinned: !m.pinned }); }
  else if (a === 'move') { askMove(m); }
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

/* ---------- PHOTO VIEWER (swipe through the photos in the list) ---------- */
function openPhotos(m) {
  const list = visible().filter(x => x.type === 'image' && !unreadable.has(x.file_path));
  const v = modal(`<header class="bar"><span class="grow" id="phAt" role="status"></span>
      <button class="ic" id="phSave" title="Download">⬇</button><button class="ic" id="phClose" title="Close">✕</button></header>
    <div class="strip" tabindex="-1">${list.map(x => `<div class="slide"><p></p><img data-path="${esc(x.file_path)}" alt="${esc(x.file_name)}" draggable="false"></div>`).join('')}</div>
    <button class="ic turn" id="phPrev" title="Previous photo">‹</button><button class="ic turn" id="phNext" title="Next photo">›</button>`, 'photos');
  const strip = $('.strip', v), slides = $$('.slide', v), imgs = $$('img', strip);
  const ready = img => img.parentNode.classList.contains('ready');
  let at = -1, zoomed = null, pinch = null, tap = null; // zoomed: { img, by, width, height }, with the size it has when not zoomed

  // The browser does the swiping itself. This follows it, and gets the photos on both sides ready.
  const follow = () => {
    const now = Math.min(Math.max(Math.round(strip.scrollLeft * list.length / strip.scrollWidth), 0), list.length - 1); // iPhones scroll past the ends for a moment
    clearTimeout(follow.t); follow.t = setTimeout(() => { if (zoomed && zoomed.img !== imgs[at]) unzoom(); }, 200);
    if (now === at) return;
    at = now; $('#phAt', v).textContent = list.length > 1 ? `${at + 1} / ${list.length}` : '';
    $('#phPrev', v).hidden = !at; $('#phNext', v).hidden = at === list.length - 1;
    [at, at + 1, at - 1].forEach(load);
  };
  const go = i => { if (slides[i]) { strip.scrollLeft = slides[i].offsetLeft; follow(); strip.focus({ preventScroll: true }); } };
  const say = (img, t) => $('p', img.parentNode).textContent = t;
  const failed = img => { if (!img.src) say(img, unreadable.has(img.dataset.path) ? 'This browser cannot show this photo. You can download it.' : 'Could not load this photo. Tap to try again.'); };
  const load = async i => {
    const img = imgs[i]; if (!img || img.src) return;
    say(img, 'Opening photo…'); await showPhoto(img); failed(img);
  };
  strip.addEventListener('load', e => e.target.parentNode.classList.add('ready'), true);
  strip.addEventListener('error', async e => { say(e.target, 'Opening photo…'); await photoFailed(e); failed(e.target); }, true);
  strip.onscroll = follow;

  // Zooming makes the photo bigger than its slide, so the browser also does the moving around, and past the edge goes on to the next photo.
  const unzoom = () => { const { img } = zoomed; img.style.width = img.style.height = ''; img.parentNode.classList.remove('zoomed'); zoomed = null; };
  const spot = (img, x, y) => { const r = img.getBoundingClientRect(); return [(x - r.left) / r.width, (y - r.top) / r.height]; };
  // Shows the photo `by` times its normal size, with the given spot of it at x, y on the screen.
  const zoom = (img, by, [across, down], x, y) => {
    if (zoomed && zoomed.img !== img) unzoom();
    const { width, height } = zoomed || img.getBoundingClientRect(), slide = img.parentNode;
    by = Math.min(by, Math.max(4, img.naturalWidth / width));
    if (by <= 1) { if (zoomed) unzoom(); return; }
    zoomed = { img, by, width, height };
    slide.classList.add('zoomed'); img.style.width = width * by + 'px'; img.style.height = height * by + 'px';
    const r = img.getBoundingClientRect();
    slide.scrollLeft += r.left + across * r.width - x; slide.scrollTop += r.top + down * r.height - y;
  };
  const fingers = ({ touches: [a, b] }) => ({ apart: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1, x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 });
  strip.addEventListener('touchstart', e => {
    const img = imgs[at]; pinch = null;
    if (e.touches.length !== 2 || !ready(img)) return;
    if (e.cancelable) e.preventDefault();
    const f = fingers(e); pinch = { img, by: zoomed?.img === img ? zoomed.by : 1, apart: f.apart, spot: spot(img, f.x, f.y) };
  }, { passive: false });
  strip.addEventListener('touchmove', e => {
    if (!pinch || e.touches.length !== 2) return;
    if (e.cancelable) e.preventDefault();
    const f = fingers(e); zoom(pinch.img, pinch.by * f.apart / pinch.apart, pinch.spot, f.x, f.y);
  }, { passive: false });
  strip.onclick = e => {
    const img = imgs[at]; if (!img.src) return load(at);
    const twice = tap && e.timeStamp - tap.timeStamp < 350 && Math.hypot(e.clientX - tap.clientX, e.clientY - tap.clientY) < 40;
    tap = twice ? null : e;
    if (!twice || !ready(img)) return;
    if (zoomed) return unzoom();
    zoom(img, Math.max(2.5, strip.clientWidth / img.getBoundingClientRect().width), spot(img, e.clientX, e.clientY), e.clientX, e.clientY); // a long screenshot fills the width
  };

  v.onkeydown = e => {
    if (e.key === 'Escape') v.remove(); else if (e.key === 'ArrowRight') go(at + 1); else if (e.key === 'ArrowLeft') go(at - 1); else return;
    e.preventDefault();
  };
  $('#phPrev', v).onclick = () => go(at - 1); $('#phNext', v).onclick = () => go(at + 1);
  $('#phClose', v).onclick = () => v.remove();
  $('#phSave', v).onclick = () => busy(() => openFile(list[at], true));
  const turned = () => { // the phone was turned, or the window changed size
    if (!v.isConnected) return removeEventListener('resize', turned);
    if (zoomed) unzoom(); go(at);
  };
  addEventListener('resize', turned);
  go(list.indexOf(m));
}

/* ---------- MESSAGE BOX: drafts and edits ---------- */
function setBox(t, ta = $('#text')) {
  ta.value = t; ta.style.height = 'auto';
  if (t) ta.style.height = Math.min(ta.scrollHeight, 140) + 'px';
}
// Remember what is in the boxes before leaving a room.
function stash(drafts_ = drafts, edits_ = edits) {
  if (state.user && $('#qText')) drafts_[state.user.id] = $('#qText').value;
  const id = state.roomId, ta = $('#text'); if (!id || !ta) return;
  if (!state.editing) { drafts_[id] = ta.value; return; }
  const m = state.msgs.find(x => x.id === state.editing);
  if ((ta.value.trim() || m && m.type !== 'text') && ta.value !== m?.content) edits_[id] = { id: state.editing, text: ta.value };
}
// Put unsaved text back in its own room, or in the quick box if given the user's id, without replacing anything typed since.
function restoreText(id, t) {
  if (!t) return;
  const box = id === state.user?.id ? $('#qText') : state.roomId === id && !state.editing ? $('#text') : null;
  const cur = box ? box.value : drafts[id];
  const all = cur ? t + '\n' + cur : t;
  if (box) setBox(all, box); else drafts[id] = all;
}
function startEdit(m, text) {
  if (!state.editing) drafts[state.roomId] = $('#text').value;
  state.editing = m.id; $('#editBar').hidden = false; setBox(text);
  $('#editBar span').textContent = m.type === 'text' ? '✏️ Editing message' : '✏️ Editing caption (send it empty to remove it)';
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
async function addMessage(roomId, fields, quiet) {
  const { data, error } = await sb.from('messages').insert({ room_id: roomId, ...fields }).select().single();
  if (error) { if (!quiet) toast(error.message); return { error }; }
  sentAt[data.id] = loadMsgs.seq || 0;
  if (state.roomId === roomId) {
    if (!state.msgs.find(x => x.id === data.id)) state.msgs.push(data);
    if (!visible().some(x => x.id === data.id)) { // a filter or search would hide what was just sent
      state.filter = 'all'; state.q = ''; $('#rsearch').value = ''; renderFilters();
    }
    renderMsgs(true);
  }
  return { data };
}
async function send() {
  const t = $('#text').value.trim(), roomId = state.roomId; if (!roomId) return;
  if (!t && !state.editing) return;
  if (state.editing) {
    const id = state.editing, m = state.msgs.find(x => x.id === id);
    if (!t && m?.type === 'text') return toast('A message cannot be empty. You can delete it instead.');
    if (!m) { keepEditText(); return toast('That message is no longer in this room. Your text is still here.'); }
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
  // Browsers and other apps do not know every type. An APK often arrives as a zip or an unknown file, and phones need its real type to install it.
  const type = /\.apk$/i.test(file.name) ? 'application/vnd.android.package-archive' : file.type || (/\.hei[cf]$/i.test(file.name) ? 'image/heic' : '');
  const sent = type === file.type ? file : file.slice(0, file.size, type); // a file is stored under its own type, whatever contentType says
  toast('Uploading…');
  const path = `${state.user.id}/${roomId}/${crypto.randomUUID()}/${file.name.replace(/[^\w.\-]+/g, '_')}`;
  // A dropped connection makes upload() throw instead of returning an error, so catch both.
  const { error } = await sb.storage.from('attachments').upload(path, sent, { contentType: type || 'application/octet-stream' }).catch(error => ({ error }));
  if (error) { toast(error.message); return failed(); }
  const { error: e2 } = await addMessage(roomId, {
    type: type.startsWith('image/') ? 'image' : 'file', content: cap,
    file_path: path, file_name: file.name, file_type: type, file_size: file.size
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

/* ---------- VOICE NOTES (hold the microphone to record) ---------- */
// A voice note is saved as an ordinary file, so the database needs nothing new and an older version of the app shows it as a file.
// Its path ends in "voice-12s.webm", which marks it as a voice note and says that it is 12 seconds long.
const voiceSecs = m => m.type === 'file' ? +(/\/voice-(\d+)s\.\w+$/.exec(m.file_path)?.[1] ?? 0) : 0;
const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const fileLine = m => voiceSecs(m) ? `🎤 Voice note (${clock(voiceSecs(m))})` : '📎 ' + m.file_name;
// WebM comes first, because iOS 26.0 and 26.1 cut the end off MP4 recordings (WebKit bug 299164). Older iPhones can record only MP4.
const soundType = navigator.mediaDevices?.getUserMedia && window.MediaRecorder && ['audio/webm;codecs=opus', 'audio/mp4'].find(t => MediaRecorder.isTypeSupported(t));
const LONGEST_NOTE = 600; // seconds, which is about 2.5 MB, or 5 MB as MP4
const HOLD = 'Hold the microphone while you speak, then let go to save.';
const micButton = soundType ? `<button type="button" class="ic mic" title="Hold to record a voice note" aria-label="Hold to record a voice note"><svg viewBox="0 0 24 24"><path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.9V21h2v-3.1A7 7 0 0 0 19 11z"/></svg></button>` : '';

let hold = null; // the recording that is going on now
function bindMic(mic) {
  const form = mic.closest('form'), key = e => e.key === ' ' || e.key === 'Enter';
  mic.addEventListener('touchstart', e => e.preventDefault(), { passive: false }); // or a long press selects text and opens menus
  mic.oncontextmenu = e => e.preventDefault();
  mic.onpointerdown = e => {
    if (e.button || hold) return;
    e.preventDefault(); mic.setPointerCapture(e.pointerId); record(form, e.pointerId, e.clientX);
  };
  mic.onkeydown = e => {
    if (e.key === 'Escape') hold?.stop(true);
    else if (key(e)) { e.preventDefault(); if (!hold && !e.repeat) record(form); }
  };
  mic.onkeyup = e => { if (key(e)) { e.preventDefault(); hold?.stop(); } };
  mic.onblur = () => hold?.stop();
}
// These are on the window, so letting go is noticed wherever the finger is. Only sliding left and letting go there deletes;
// anything else that ends the hold, such as a phone call, saves what was said.
window.addEventListener('pointermove', e => { if (hold && hold.pointer === e.pointerId) hold.slide(e.clientX); });
window.addEventListener('pointerup', e => { if (hold && hold.pointer === e.pointerId) hold.stop(hold.away); });
window.addEventListener('pointercancel', e => { if (hold && hold.pointer === e.pointerId) hold.stop(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) hold?.stop(); });

async function record(form, pointer, x) {
  const user = state.user.id, room = form.id === 'quick' ? state.inbox : state.roomId;
  const bar = document.createElement('div'); bar.className = 'rec'; bar.innerHTML = '<b></b><span class="grow">Starting…</span>';
  const close = () => { bar.remove(); form.classList.remove('recording', 'away'); if (hold === h) hold = null; };
  const h = hold = {
    pointer, away: false, over: false, drop: false,
    slide(to) { this.away = !!this.rec && to < x - 80; this.show(); },
    show() {
      form.classList.toggle('away', this.away);
      if (this.rec) $('span', bar).textContent = this.away ? 'Let go to delete' : pointer === undefined ? 'Esc to delete' : '‹ Slide left to delete';
    },
    stop(drop) {
      if (this.over) return;
      this.over = true; this.drop = !!drop; close();
      if (!this.rec) toast(HOLD, 4000); else if (this.rec.state !== 'inactive') this.rec.stop();
    }
  };
  form.append(bar); form.classList.add('recording'); player.pause();
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } }); }
  catch (e) {
    h.over = true; close();
    return toast({ NotAllowedError: 'Solitude may not use the microphone. Allow it in the settings of your browser or phone.', NotFoundError: 'No microphone was found.' }[e.name]
      || 'Could not start the microphone. Another app may be using it.', 6000);
  }
  const free = () => stream.getTracks().forEach(t => t.stop());
  if (h.over) { free(); return toast(HOLD, 4000); } // let go to answer the browser's question about the microphone
  await busy(async () => {
    const parts = [], awake = navigator.wakeLock?.request('screen').catch(() => {}); let from, timer; // or a long note ends when the screen goes dark
    try {
      const rec = h.rec = new MediaRecorder(stream, { mimeType: soundType, audioBitsPerSecond: /webm/.test(soundType) ? 32000 : 64000 });
      const ended = new Promise(done => rec.onstop = done); // also when the phone takes the microphone away
      rec.ondataavailable = e => parts.push(e.data);
      rec.start(); from = performance.now();
      bar.insertAdjacentHTML('afterbegin', '<i></i>'); h.show();
      const tick = () => {
        const secs = (performance.now() - from) / 1000; $('b', bar).textContent = clock(secs);
        if (secs >= LONGEST_NOTE) { h.stop(); toast(`Voice notes can be up to ${LONGEST_NOTE / 60} minutes, so this one has ended.`, 5000); }
      };
      tick(); timer = setInterval(tick, 200);
      await ended;
    } catch { return toast('Could not record on this device.'); }
    finally { clearInterval(timer); free(); close(); awake?.then(lock => lock?.release()); }
    const secs = (performance.now() - from) / 1000, data = new Blob(parts, { type: soundType.split(';')[0] });
    if (h.drop) return toast('Voice note deleted');
    if (secs < .7) return toast(HOLD, 4000);
    if (!data.size) return toast('Could not record on this device.');
    const id = crypto.randomUUID(), ext = /webm/.test(soundType) ? 'webm' : 'm4a', at = new Date(Date.now() - new Date().getTimezoneOffset() * 60e3);
    const note = { id, user, room, data, fields: {
      type: 'file', content: '', file_path: `${user}/${room}/${id}/voice-${Math.max(1, Math.round(secs))}s.${ext}`,
      file_name: `Voice note ${at.toISOString().slice(0, 16).replace('T', ' ').replace(':', '.')}.${ext}`, file_type: data.type, file_size: data.size
    } };
    note.kept = await Promise.race([keepNote(note), new Promise(r => setTimeout(r, 2000, false))]);
    if (state.user?.id !== user) return; // logged out in the meantime, so it waits on this device
    waiting.push(note); await sendNote(note);
  });
}

// Voice notes that the server does not have yet. They are also kept on this device, so a lost connection or a closed app loses nothing.
const waiting = [];
function noteStore(mode, job) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('solitude-voice', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('notes', { keyPath: 'id' });
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result, t = db.transaction('notes', mode), r = job(t.objectStore('notes'));
      t.oncomplete = () => { db.close(); resolve(r.result); };
      t.onabort = () => { db.close(); reject(t.error); };
    };
  });
}
// The sound is stored as plain bytes, because some versions of Safari cannot store a Blob.
async function keepNote({ id, user, room, fields, data }) {
  try { const bytes = await data.arrayBuffer(); await noteStore('readwrite', s => s.put({ id, user, room, fields, bytes })); return true; } catch { return false; }
}
async function loadWaiting(user) {
  const all = await noteStore('readonly', s => s.getAll()).catch(() => []);
  if (state.user?.id !== user) return;
  for (const { bytes, ...n } of all) if (n.user === user && !waiting.some(w => w.id === n.id)) waiting.push({ ...n, data: new Blob([bytes], { type: n.fields.file_type }), kept: true, failed: true });
  renderMsgs(); sendWaiting();
}
function forget(note) {
  const i = waiting.indexOf(note); if (i >= 0) waiting.splice(i, 1);
  noteStore('readwrite', s => s.delete(note.id)).catch(() => {});
}
// Returns an error, or nothing once the note is saved. Trying again never saves it twice, because its id and path stay the same.
async function saveNote(note) {
  const { id, fields, data } = note, offline = { message: 'Failed to fetch' };
  if (!await loggedIn()) return offline;
  if (!note.uploaded) {
    const { error } = await sb.storage.from('attachments').upload(fields.file_path, data, { contentType: fields.file_type }).catch(error => ({ error }));
    if (error && error.status !== 409 && !/already exists/i.test(error.message)) return error; // that means an earlier try did arrive
    note.uploaded = true;
  }
  const add = room => addMessage(room, { id, ...fields }, true);
  let { error } = await add(note.room);
  if (error?.code === '42501') { // the room has been deleted, or the inbox has not been made yet
    if (!waiting.includes(note)) return; // deleted here, with its room
    if (!await makeInbox()) return offline;
    ({ error } = await add(state.inbox)); if (!error) note.room = state.inbox;
  }
  if (error?.code === '23505') { loadMsgs(); return; } // an earlier try did save it
  return error;
}
async function sendNote(note, quiet) {
  if (note.busy || !waiting.includes(note)) return;
  note.busy = true; note.refused = false; if (!quiet) { note.failed = false; renderMsgs(true); }
  const user = state.user, room = note.room, error = await saveNote(note).catch(e => e);
  note.busy = false; if (!error) forget(note);
  if (state.user !== user) return;
  if (!error) {
    const path = note.fields.file_path; sounds[path] = sounds[path] || URL.createObjectURL(note.data); // no need to download it here
    renderMsgs();
    if (note.room !== state.roomId || note.room !== room) toast(`Voice note saved to ${roomOf(note.room)?.name || INBOX.name}`);
    return loadRooms(true);
  }
  note.failed = true; note.refused = !noConnection(error); renderMsgs();
  if (!quiet) toast(note.refused ? `Could not save the voice note: ${error.message}`
    : note.kept ? 'No connection. The voice note is kept on this device, and will be saved later.' : 'No connection. Keep Solitude open, and the voice note will be saved later.', 5000);
  if (!note.refused) retryLater();
}
// Tries again by itself after a lost connection, but not after the server has refused a note.
async function sendWaiting() {
  for (const n of waiting.filter(n => n.failed && !n.refused)) await busy(() => sendNote(n, true));
}
const waitingHere = () => ['all', 'voice'].includes(state.filter) && !state.q ? waiting.filter(n => n.room === state.roomId && !state.msgs.some(m => m.id === n.id)) : [];
const waitingHtml = n => `<div class="msg waiting" data-wait="${n.id}"><div class="bubble"><div class="mb">${voiceHtml({ id: n.id, ...n.fields })}
  <div class="meta">${n.failed ? 'Not saved yet' : 'Saving…'}</div></div></div>${n.failed ? '<div class="acts"><button data-act="again">Try again</button><button data-act="drop" class="red">Delete</button></div>' : ''}</div>`;
async function waitingClick(el) {
  const note = waiting.find(n => n.id === el.closest('[data-wait]').dataset.wait), a = el.closest('[data-act]')?.dataset.act; if (!note || !a) return;
  if (note.busy) return toast('Trying to save it now…');
  if (a === 'again') return sendNote(note);
  if (!confirm('Delete this voice note?')) return;
  forget(note); renderMsgs();
  // An earlier try may have been saved although its answer was lost. The file goes only once its message is surely gone.
  const { error } = await sb.from('messages').delete().eq('id', note.id);
  if (!error) await sb.storage.from('attachments').remove([note.fields.file_path]);
}

// One player for all voice notes, outside the message list, so drawing the list again does not interrupt it.
const player = new Audio(), sounds = {}; // path -> the sound, once it has been downloaded
let playing = null; // { id, at }: the voice note in the player, and where it should start
player.ontimeupdate = player.onplay = player.onpause = () => showVoice();
player.onended = () => { playing = null; showVoice(); };
function stopVoice() { player.pause(); playing = null; }
const voiceHtml = m => `<div class="voice" data-voice="${m.id}"><button type="button" aria-label="Play voice note"><svg class="go" viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg><svg class="stop" viewBox="0 0 24 24"><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg></button>
  <input type="range" min="0" max="${voiceSecs(m)}" step="0.1" value="0" aria-label="Position in the voice note"><small>${clock(voiceSecs(m))}</small></div>`;
function showVoice() {
  const all = $$('#msgs .voice');
  if (playing && !all.some(v => v.dataset.voice === playing.id)) stopVoice(); // deleted, or in a room that was left
  for (const v of all) {
    const on = playing?.id === v.dataset.voice, bar = $('input', v), at = on ? player.currentTime || playing.at : 0, going = on && !player.paused;
    v.classList.toggle('playing', going); $('button', v).setAttribute('aria-label', going ? 'Pause voice note' : 'Play voice note');
    bar.value = at; $('small', v).textContent = clock(on ? at : bar.max);
  }
}
async function playVoice(id, at = 0) {
  if (playing?.id === id && player.src) return player.paused ? player.play().catch(() => {}) : player.pause();
  const m = state.msgs.find(x => x.id === id), path = (m || waiting.find(n => n.id === id)?.fields)?.file_path; if (!path) return;
  player.pause(); player.removeAttribute('src'); player.load(); // done during the tap, so that iPhones let the sound start after the download
  const mine = playing = { id, at }; showVoice();
  const url = await soundOf(path); if (playing !== mine) return;
  if (!url) { stopVoice(); showVoice(); return toast('Could not load the voice note. Check your connection.'); }
  player.src = url; player.currentTime = mine.at;
  await player.play().catch(e => {
    if (playing !== mine || e.name !== 'NotSupportedError') return; // otherwise it is ready, and the next tap plays it
    stopVoice(); showVoice(); toast('This browser cannot play this voice note. You can still download it.', 5000);
  });
}
async function soundOf(path) {
  const own = waiting.find(n => n.fields.file_path === path)?.data;
  try {
    if (!sounds[path]) {
      const u = own || await signed(path), r = own || u && await fetch(u); if (!own && !r?.ok) return '';
      sounds[path] = URL.createObjectURL(own || await r.blob());
    }
    return sounds[path];
  } catch { return ''; }
}
// Moving the slider of the note in the player jumps there. Moving another one's plays it from that point.
function seekVoice(e) {
  const id = e.target.closest('.voice')?.dataset.voice, at = +e.target.value; if (!id) return;
  if (playing?.id === id) { playing.at = at; if (player.src) player.currentTime = at; }
  else if (e.type === 'change') playVoice(id, at);
}

/* ---------- TODAY (open tasks from every room) ---------- */
const TODAY_ICON = `<div class="avatar" style="background:#0984e3">☀️</div>`;
let patching = 0; // changes to messages that are being saved now
// state.tasks holds every open task, plus those ticked since Today was opened, so a wrong tap is easy to undo.
async function loadTasks() {
  const user = state.user, seq = loadTasks.seq = (loadTasks.seq || 0) + 1; if (!user) return;
  let { data, error } = await fetchAll(() => sb.from('messages').select('id,room_id,type,content,file_name,file_path,pinned,task_done,created_at')
    .eq('is_task', true).eq('task_done', false).order('created_at', { ascending: true }).order('id', { ascending: true }));
  if (!error && !data.length && !await loggedIn()) error = { message: 'Failed to fetch' };
  // Leave out a list that may be out of date: a newer one is on screen, or a change was saved meanwhile, which loads the list again.
  if (state.user !== user || patching || seq < (loadTasks.from || 0)) return;
  if (error) { state.tasksState = 'failed'; renderToday(); return retryLater(); }
  loadTasks.from = seq; state.tasksState = 'ready';
  const got = new Set(data.map(t => t.id));
  state.tasks = data.concat(state.tasks.filter(t => t.task_done && !got.has(t.id))).filter(t => !gone.has(t.id));
  renderToday();
}
function tasksLine() {
  const n = state.tasks.filter(t => !t.task_done).length;
  return n ? `${n} open task${n > 1 ? 's' : ''}` : { loading: 'Loading…', failed: 'Could not load your tasks', ready: 'No open tasks' }[state.tasksState];
}
const todayRow = () => `<button class="room ${state.today ? 'active' : ''}" data-today>${TODAY_ICON}
    <div class="grow"><div class="rt"><b>Today</b></div><div class="prev">${tasksLine()}</div></div></button>`;
function openToday() {
  if (here.room && here.today) return history.back(); // this room was opened from Today, so Today is one step back
  if (!state.today) {
    closeRoom(); state.today = true; state.tasks = state.tasks.filter(t => !t.task_done);
    $('#empty').hidden = true; $('#today').hidden = false; $('#shell').classList.add('in-room');
    switchTo({ today: true }); renderRooms();
  }
  renderToday(); loadTasks();
}
function taskHtml(t) {
  const text = t.type === 'image' ? '🖼 ' + (t.content || t.file_name) : t.type === 'file' ? fileLine(t) + (t.content ? '\n' + t.content : '') : t.content;
  return `<div class="task ${t.task_done ? 'done' : ''}" data-id="${t.id}"><label><input type="checkbox" class="chk" aria-label="Done" ${t.task_done ? 'checked' : ''}></label>
    <button title="Open in its room"><div class="txt">${esc(text)}</div><div class="muted">${t.pinned ? '📌 ' : ''}${fmtD(t.created_at)}</div></button></div>`;
}
function renderToday() {
  const box = $('#tasks'), line = $('#roomList [data-today] .prev'); if (!box) return;
  if (line) line.textContent = tasksLine();
  if (!state.today) return;
  $('#tInfo').textContent = `${new Date().toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short' })} · ${tasksLine()}`;
  // Rooms are in the same order as in the list. Inside a room, pinned tasks come first, then the oldest.
  const html = sortedRooms().map(r => {
    const list = state.tasks.filter(t => t.room_id === r.id).sort((a, b) => (b.pinned - a.pinned) || (new Date(a.created_at) - new Date(b.created_at)));
    return list.length ? `<div class="sec">${esc(r.icon)} ${esc(r.name)}</div>${list.map(taskHtml).join('')}` : '';
  }).join('') || `<div class="empty">${{ loading: 'Loading…', failed: 'Could not load your tasks.<br>They are safe and will show here when you are online.',
    ready: 'No open tasks.<br>To add one, tap a message in any room and choose <b>Make task</b>.' }[state.tasks.length ? 'loading' : state.tasksState]}</div>`;
  if (html === box.shown) return;
  const focused = box.contains(document.activeElement) && taskAt(document.activeElement)?.id, tag = document.activeElement.tagName;
  box.innerHTML = box.shown = html;
  if (focused) $(`.task[data-id="${focused}"] ${tag}`, box)?.focus();
}
const taskAt = el => state.tasks.find(t => t.id === el.closest('.task')?.dataset.id);
async function tickTask(box) {
  const t = taskAt(box); if (!t) return;
  if (t.saving) { box.checked = t.task_done; return; } // the last tap on it is still being saved
  t.saving = true; await patch(t, { task_done: box.checked }); t.saving = false;
}

/* ---------- QUICK INBOX (write first, choose a room later) ---------- */
// The inbox is an ordinary room, made when it is first needed. Its id is worked out from the user's id,
// so every device finds the same one, and an older version of the app simply shows it as a room.
const INBOX = { name: 'Quick inbox', color: COLORS[0], icon: '📥' };
async function inboxId(userId) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('solitude-inbox:' + userId))).slice(0, 16);
  h[6] = h[6] & 15 | 128; h[8] = h[8] & 63 | 128; // marks it as a made-up id (UUID version 8), which random ids never are
  return [...h].map(b => b.toString(16).padStart(2, '0')).join('').replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
}
// If it is there already, perhaps made by another device a moment ago, it is left exactly as it is.
async function makeInbox() {
  const { error } = await sb.from('rooms').upsert({ id: state.inbox, ...INBOX }, { onConflict: 'id', ignoreDuplicates: true });
  if (error) toast(error.message);
  return !error;
}
async function sendThought() {
  const box = $('#qText'), t = box.value.trim(), uid = state.user.id, id = state.inbox; if (!t) return;
  setBox('', box);
  const add = () => addMessage(id, { type: 'text', content: t });
  const makeAndAdd = async () => await makeInbox() ? add() : { error: true };
  let { error } = await (roomOf(id) ? add() : makeAndAdd());
  // Refused: the inbox was deleted on another device, and this one has not heard yet.
  if (error?.code === '42501' && state.inbox === id) ({ error } = await makeAndAdd());
  if (error) return restoreText(uid, t);
  toast(`Saved to ${roomOf(id)?.name || INBOX.name}`); await loadRooms(true);
}
// Asks for a room, then calls pick with its id.
function askRoom(top, rooms, pick) {
  const m = modal(`${top}
    <p class="lbl">Choose a room</p>
    <div style="max-height:40dvh;overflow:auto;border:1px solid var(--line);border-radius:12px" ${rooms.length ? '' : 'hidden'}>${rooms.map(r => roomRow(r)).join('')}</div>
    <button class="btn ghost block" id="shNew">＋ New room</button>
    <button class="btn ghost block" id="shCancel">Cancel</button>`);
  m.onclick = e => {
    const b = e.target.closest('[data-room]'); if (b) { m.remove(); busy(() => pick(b.dataset.room)); }
    else if (e.target === m || e.target.id === 'shCancel') m.remove();
  };
  $('#shNew', m).onclick = () => once($('#shNew', m), async () => {
    const name = (prompt('Room name?') || '').trim(); if (!name) return;
    if (name.length > 40) return toast('A room name can have up to 40 characters');
    const { data, error } = await sb.from('rooms').insert({ name, color: COLORS[0], icon: ICONS[0] }).select().single();
    if (error) return toast(error.message);
    m.remove(); await loadRooms(); await pick(data.id);
  });
}
function askMove(m) {
  if (state.editing === m.id) return toast('Finish or cancel your edit first');
  askRoom(`<h3>Move to a room</h3><div class="prev quote">${esc(m.content || m.file_name)}</div>`, sortedRooms().filter(r => r.id !== m.room_id), id => moveMsg(m, id));
}
// Only the message's room changes. Its date, pin, task, caption and file all stay as they are.
async function moveMsg(m, to) {
  const from = m.room_id;
  const { data, error } = await sb.from('messages').update({ room_id: to }).eq('id', m.id).select('id');
  if (error || !data.length) { toast(error && noConnection(error) ? error.message : 'Could not move. The message or the room may have been deleted.'); loadRooms(true); loadMsgs(); return; }
  toast(`Moved to ${roomOf(to)?.name || 'the room'}`);
  state.msgs = state.msgs.filter(x => x.id !== m.id); renderMsgs();
  if (state.editing === m.id) keepEditText();
  loadMsgs(false, true); // the new room may be open by now
  // The database sets a room's date only for new messages, so bring it up to date if this one is newer.
  await sb.from('rooms').update({ last_at: m.created_at, last_preview: previewOf(m) }).eq('id', to).lt('last_at', m.created_at);
  await Promise.all([refreshPreview(from), refreshPreview(to)]);
}

/* ---------- GLOBAL SEARCH ---------- */
async function globalSearch(q) {
  state.gq = q;
  if (!q) { state.results = []; return renderRooms(); }
  // Search for exactly what was typed. "%" and "_" mean "anything" to the server unless escaped.
  // "*" always does with ilike, so text with a "*" is matched as a pattern (imatch) instead.
  const [how, text] = q.includes('*') ? ['imatch', q.replace(/[\\^$.|?*+()[\]{}]/g, '\\$&')] : ['ilike', `%${q.replace(/[\\%_]/g, '\\$&')}%`];
  const match = `${how}."${text.replace(/[\\"]/g, '\\$&')}"`;
  const { data, error } = await sb.from('messages').select('id,room_id,type,content,file_name,created_at')
    .or(`content.${match},file_name.${match}`).order('created_at', { ascending: false }).limit(50);
  if (state.gq !== q) return;
  state.results = data || []; state.searchFailed = !!error; renderRooms();
}

/* ---------- REALTIME SYNC ---------- */
function subscribe() {
  unsubscribe();
  state.ch = sb.channel('solitude-' + state.user.id)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'rooms' }, roomChanged)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'messages' }, messageChanged).subscribe();
}
// The server tells every open app about every delete, whoever made it, and gives only the id.
// So act only on ids that are on this screen.
function roomChanged(p) {
  if (p.eventType === 'DELETE' && p.old?.id) {
    if (p.old.id !== state.inbox) gone.add(p.old.id); // a deleted inbox can come back with the same id
    if (!roomOf(p.old.id)) return;
  }
  loadRooms();
}
function messageChanged(p) {
  const id = p.new?.id ?? p.old?.id;
  if (p.eventType === 'DELETE' && id) {
    gone.add(id);
    if (state.msgs.some(m => m.id === id)) loadMsgs();
    if (state.results.some(m => m.id === id)) globalSearch(state.gq);
  } else if (!p.new?.room_id || p.new.room_id === state.roomId || state.msgs.some(m => m.id === id)) loadMsgs(); // or it was moved out of the open room
  if (state.rooms.some(r => r.newest === id)) loadRooms(); // its preview may have changed
  else if (p.new?.is_task || state.tasks.some(t => t.id === id)) loadTasks();
}
function unsubscribe() { if (state.ch) { sb.removeChannel(state.ch); state.ch = null; } }
document.addEventListener('visibilitychange', () => { if (!document.hidden && state.user) { loadRooms(); loadMsgs(); } });

/* ---------- SHARE TARGET (receive files/text from other apps) ---------- */
const shareKey = k => new URL('_share/' + k, location.href).href;
async function handleShare() {
  setHere({}, 'replaceState', location.pathname);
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
    if (id === state.inbox && !roomOf(id)) {
      if (!await makeInbox()) return ask(); // nothing is saved yet, so offer the choice again
      await loadRooms(true);
    }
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
  const ask = () => {
    // The inbox is offered even before it has been made.
    const inbox = roomOf(state.inbox) || { ...INBOX, id: state.inbox, last_at: new Date(), preview: 'Pick a room later' };
    askRoom(`<h3>Save to Solitude</h3>
      <p class="muted">${files.length ? files.length + ' file' + (files.length > 1 ? 's' : '') : ''}${files.length && text ? ' + ' : ''}${text ? 'text' : ''}</p>
      ${text ? `<div class="prev quote">${esc(text)}</div>` : ''}`, [inbox, ...sortedRooms().filter(r => r !== inbox)], save);
  };
  ask();
}

/* ---------- UPDATE BUTTON (shows when a newer version of the app has been released) ---------- */
// A new version is found by comparing the released files with the ones this page is running,
// so a release needs no version number.
const APP_FILES = [location.href.split('#')[0], 'config.js', 'style.css', 'app.js'];
let running = null, later = null, checkAfter = 0;
async function appFiles(cache) {
  const texts = await Promise.all(APP_FILES.map(async f => {
    const r = await fetch(f, { cache }); if (!r.ok) throw new Error(`${f}: ${r.status}`);
    return r.text();
  }));
  return texts.join('\n');
}
// sw.js answers GET from its saved copies when there is no connection, but not HEAD, so this fails then.
const reachServer = () => fetch('app.js', { method: 'HEAD', cache: 'no-store' });
async function checkForUpdate() {
  clearTimeout(checkForUpdate.t);
  try {
    if (!running) { running = await appFiles('force-cache'); sayIfUpdated(); } // the copies this page was loaded from
    if (document.hidden || $('#update') || Date.now() < checkAfter) return;
    checkAfter = Date.now() + 60e3;
    await reachServer();
    const latest = await appFiles('no-cache');
    if (latest !== running && !(latest === later?.files && Date.now() < later.until)) showUpdate(latest);
  } catch { // no connection, which is common just after a phone wakes up, so try again soon
    checkAfter = 0; if (!document.hidden) checkForUpdate.t = setTimeout(checkForUpdate, 15e3);
  }
}
// Opening the app loads the newest version without the button, so say when that has happened.
function sayIfUpdated() {
  let id = 0; for (let i = 0; i < running.length; i++) id = id * 31 + running.charCodeAt(i) | 0;
  try {
    const last = localStorage.getItem('solitude-version'); if (last === String(id)) return;
    localStorage.setItem('solitude-version', id);
    // Versions before this one saved no id, but a saved login shows that the app was used here before.
    if (last || Object.keys(localStorage).some(k => /^sb-.+-auth-token$/.test(k))) toast('Solitude was updated ✓', 6000);
  } catch { }
}
function showUpdate(latest) {
  if ($('#update')) return;
  const el = document.createElement('div'); el.id = 'update';
  el.innerHTML = `<span class="grow" role="status">A new version of Solitude is ready.</span><button class="btn" id="upNow">Update</button><button class="ic" id="upLater" title="Later">✕</button>`;
  document.body.prepend(el); document.body.classList.add('has-update');
  $('#upNow').onclick = updateApp;
  $('#upLater').onclick = () => { // hides this version only, so the next release still shows
    el.remove(); document.body.classList.remove('has-update'); later = { files: latest, until: Date.now() + 6 * 3600e3 };
  };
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
    await reachServer();
    await appFiles('reload'); // replace the browser's old copies, or the reload could use them
  } catch { return stopped('Could not get the update. Check your connection and try again.'); }
  if (working) $('#upMsg', m).textContent = 'Waiting for your last change to finish saving…';
  while (working && m.isConnected) await new Promise(r => setTimeout(r, 200));
  if (!m.isConnected) return;
  if (!keepText()) return stopped('Some of your text or voice notes are not saved yet. Save them first, then update.');
  location.reload();
}
// Unsent text is carried over an update or a refresh in sessionStorage, which only this tab can read.
const KEPT = 'solitude-kept';
let kept = null; try { kept = JSON.parse(sessionStorage.getItem(KEPT)); } catch { }
Object.assign(drafts, kept?.drafts); Object.assign(edits, kept?.edits);
// Returns false if something unsent could not be kept: text, or a voice note that is only in this page.
function keepText() {
  const d = { ...drafts }, e = { ...edits }; stash(d, e);
  try { sessionStorage.setItem(KEPT, JSON.stringify({ drafts: d, edits: e })); return waiting.every(n => n.kept); }
  catch { return waiting.every(n => n.kept) && !Object.keys(e).length && !Object.values(d).some(t => t.trim()); }
}
function leaving() {
  if (state.user || kept) keepText(); else try { sessionStorage.removeItem(KEPT); } catch { } // logged out: leave nothing behind
}
window.addEventListener('pagehide', leaving);
document.addEventListener('visibilitychange', () => { if (document.hidden) leaving(); });
// After an update or a refresh, go back to the room that was open, or to Today. A room's text is already in drafts and edits.
async function reopenRoom() {
  if (!state.rooms.length) return;
  kept = null;
  if (here.room && roomOf(here.room)) await openRoom(here.room);
  else if (here.today) openToday();
  else if (here.room) setHere({});
}
document.addEventListener('visibilitychange', checkForUpdate);
setInterval(checkForUpdate, 5 * 60e3);
checkForUpdate();

/* ---------- BOOT ---------- */
async function start(user) {
  state.user = user;
  const inbox = await inboxId(user.id); if (state.user !== user) return; // logged out in the meantime
  state.inbox = inbox; showApp();
  // These need the rooms, so without a connection they wait until the rooms have loaded.
  state.onRooms = async () => { await reopenRoom(); if (new URLSearchParams(location.search).has('share')) busy(handleShare); };
  subscribe(); loadWaiting(user.id); await loadRooms();
}
function stop() {
  $('.photos')?.parentNode.remove(); // no photo stays on screen after logging out
  stash(); unsubscribe(); setHere({}); kept = null; Object.assign(state, { user: null, inbox: null, rooms: [], roomsFailed: false, onRooms: null, roomId: null, msgs: [], gq: '', results: [], sel: null, editing: null, today: false, tasks: [], tasksState: 'loading' });
  hold?.stop(); stopVoice(); waiting.length = 0; // unsaved voice notes stay on this device until this person is back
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
