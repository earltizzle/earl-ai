(() => {
  const CFG = window.ASSISTANT_CONFIG || {};
  const $ = (id) => document.getElementById(id);
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const parseYmd = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const validYmd = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && ymd(parseYmd(s)) === s;
  const fmtTime = (t) => {
    if (!t) return '';
    const [h, m] = t.split(':').map(Number);
    return new Date(2000, 0, 1, h, m).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  };
  const fmtDay = (s) => parseYmd(s).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  const fmtStamp = (ms) => new Date(ms).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

  // ---------- state ----------
  let chats = {};
  let events = {};
  let activeId; // undefined: not chosen yet, null: new chat
  let loaded = false;
  let busy = false;
  let pending = null;   // {id}: waiting for a reply
  let failure = null;   // {id, text}
  let ctl = null;
  let confirmDel = null;
  let started = false;
  let activeBot = 1;
  let bots = {
    1: { name: 'Calendar', instructions: '' },
    2: { name: 'Bot 2', instructions: '' },
    3: { name: 'Bot 3', instructions: '' },
    4: { name: 'Bot 4', instructions: '' },
  };
  const botName = (n) => (bots[n] && bots[n].name) || 'Bot ' + n;
  const botChats = () => Object.entries(chats).filter(([, c]) => (c.bot || 1) === activeBot);

  // ---------- setup check ----------
  const configured = CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY && !/YOUR-/.test(CFG.SUPABASE_URL + CFG.SUPABASE_ANON_KEY);
  if (!configured) {
    $('auth').hidden = false;
    $('authMsg').textContent = 'Setup needed: add your Supabase URL and anon key to config.js (see README).';
    $('authForm').hidden = true;
    return;
  }
  const sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY);

  // ---------- sign in ----------
  const showAuth = (msg) => { $('auth').hidden = false; $('authMsg').textContent = msg || ''; };
  $('authForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('authMsg').textContent = 'Signing in…';
    const { error } = await sb.auth.signInWithPassword({ email: $('authEmail').value.trim(), password: $('authPass').value });
    $('authMsg').textContent = error ? error.message : '';
  });
  $('signUp').onclick = async () => {
    const email = $('authEmail').value.trim(), password = $('authPass').value;
    if (!email || password.length < 8) { $('authMsg').textContent = 'Enter an email and a password of at least 8 characters.'; return; }
    $('authMsg').textContent = 'Creating account…';
    const { data, error } = await sb.auth.signUp({ email, password });
    if (error) $('authMsg').textContent = error.message;
    else if (!data.session) $('authMsg').textContent = 'Check your email to confirm the account, then sign in.';
  };
  $('signOut').onclick = async () => { await sb.auth.signOut(); location.reload(); };

  sb.auth.onAuthStateChange((_event, session) => {
    if (session && !started) { started = true; $('auth').hidden = true; start(); }
    if (!session && started) location.reload();
  });
  sb.auth.getSession().then(({ data }) => { if (!data.session && !started) showAuth(); });

  // ---------- data ----------
  function setNote(t) { $('listNote').textContent = t; }
  async function load() {
    const [c, e, b] = await Promise.all([
      sb.from('chats').select('*').order('updated_at', { ascending: false }).limit(200),
      sb.from('events').select('*').limit(500),
      sb.from('bots').select('*'),
    ]);
    if (!b.error) for (const r of b.data) if (bots[r.slot]) bots[r.slot] = { name: r.name, instructions: r.instructions || '' };
    if (c.error || e.error) { setNote("Can't reach your saved chats right now."); return; }
    chats = {};
    for (const r of c.data) chats[r.id] = { bot: r.bot || 1, title: r.title, messages: r.messages || [], createdAt: Date.parse(r.created_at), updatedAt: Date.parse(r.updated_at) };
    events = {};
    for (const r of e.data) events[r.id] = { title: r.title, date: r.date, time: r.time || '', notes: r.notes || '', createdAt: Date.parse(r.created_at) };
    loaded = true;
    setNote('Only you can see these chats.');
    if (activeId === undefined) { const f = botChats()[0]; activeId = f ? f[0] : null; }
  }
  async function saveChat(id, data) {
    chats = { ...chats, [id]: data };
    renderList();
    const { error } = await sb.from('chats').upsert({
      id, bot: data.bot || 1, title: data.title, messages: data.messages.slice(-200),
      created_at: new Date(data.createdAt).toISOString(), updated_at: new Date(data.updatedAt).toISOString(),
    });
    if (error) setNote("Couldn't save this chat.");
  }
  async function saveBot(slot) {
    const { data } = await sb.auth.getSession();
    const { error } = await sb.from('bots').upsert({ user_id: data.session.user.id, slot, name: bots[slot].name, instructions: bots[slot].instructions });
    if (error) setNote("Couldn't save the bot. Did you run migration-bots.sql in Supabase?");
  }
  async function removeChat(id) {
    const next = { ...chats }; delete next[id]; chats = next;
    if (activeId === id) activeId = null;
    render();
    const { error } = await sb.from('chats').delete().eq('id', id);
    if (error) setNote("Couldn't delete that chat.");
  }
  async function saveEvent(id, data) {
    events = { ...events, [id]: data };
    renderEvents();
    const { error } = await sb.from('events').upsert({ id, title: data.title, date: data.date, time: data.time, notes: data.notes });
    if (error) setNote("Couldn't save that event.");
  }
  async function removeEvent(id) {
    const next = { ...events }; delete next[id]; events = next;
    renderEvents();
    const { error } = await sb.from('events').delete().eq('id', id);
    if (error) setNote("Couldn't remove that event.");
  }

  // ---------- assistant brain ----------
  function sortedEvents() {
    return Object.entries(events).map(([id, e]) => ({ id, ...e }))
      .sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')) || a.title.localeCompare(b.title));
  }
  function buildGeneralRules(slot) {
    const now = new Date();
    return [
      'You are ' + botName(slot) + ", one of the user's private assistant bots. This site is visible only to them. Be warm, brief and practical. Write plain text with no markdown.",
      'Now: ' + now.toLocaleString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + '.',
      bots[slot].instructions ? '\nThe user told you how to act:\n' + bots[slot].instructions : '',
      '\nYou do not have access to their calendar. If they ask about it, suggest they ask their ' + botName(1) + ' bot.',
    ].join('\n');
  }
  function buildRules() {
    const now = new Date();
    const today = ymd(now);
    const days = [];
    for (let i = 0; i < 21; i++) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
      days.push(d.toLocaleDateString('en-US', { weekday: 'long' }) + ' ' + ymd(d) + (i === 0 ? ' (today)' : i === 1 ? ' (tomorrow)' : ''));
    }
    const upcoming = sortedEvents().filter((e) => e.date >= today).slice(0, 60);
    const evLines = upcoming.length
      ? upcoming.map((e) => '- [' + e.id + '] ' + e.date + (e.time ? ' ' + e.time : ' (no time)') + ' ' + e.title + (e.notes ? ' (' + e.notes + ')' : '')).join('\n')
      : '(nothing saved yet)';
    return [
      "You are the user's private personal assistant. This site is visible only to them. Be warm, brief and practical. Write plain text with no markdown.",
      'Now: ' + now.toLocaleString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + '.',
      '',
      'Dates for the next three weeks:',
      days.join('\n'),
      '',
      'Their calendar is only what they have told you or added by hand. Answer calendar questions from this list and never invent events:',
      evLines,
      '',
      'Rules:',
      '- When they tell you about something on their calendar, save it with add_event (date as YYYY-MM-DD, time as 24-hour HH:MM only if they gave one). Then confirm in one short sentence with the weekday and date.',
      '- "This Friday" means the next Friday coming up (today, if today is Friday). "Next Friday" means the Friday of the following week. If a phrase could mean two dates, say which date you picked so they can correct you.',
      '- If they ask you to cancel or remove an event, use delete_event with its id from the list.',
      '- If they ask what is coming up, summarize from the list in date order. If nothing matches, say so.',
      '- Do not nag for missing details such as a time. Save what you have.',
      '- You can chat about anything else too: planning, drafting, ideas.',
    ].join('\n');
  }
  const TOOL_DEFS = [
    {
      name: 'add_event',
      description: "Save an event to the user's calendar. Returns a confirmation with the saved date.",
      input_schema: { type: 'object', properties: {
        title: { type: 'string', description: 'Short event title' },
        date: { type: 'string', description: 'Date as YYYY-MM-DD' },
        time: { type: 'string', description: 'Optional 24-hour time as HH:MM' },
        notes: { type: 'string', description: 'Optional extra detail' } }, required: ['title', 'date'] },
    },
    {
      name: 'delete_event',
      description: 'Remove an event from the calendar by its id (shown in square brackets in the calendar list).',
      input_schema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    },
  ];
  const TOOL_RUN = {
    add_event: async (i) => {
      const title = String(i.title || '').trim().slice(0, 120);
      const date = String(i.date || '');
      if (!title || !validYmd(date)) throw new Error('Need a title and a real date as YYYY-MM-DD.');
      const m = /^(\d{1,2}):(\d{2})$/.exec(String(i.time || '').trim());
      const time = m && +m[1] < 24 && +m[2] < 60 ? pad(+m[1]) + ':' + m[2] : '';
      const notes = String(i.notes || '').trim().slice(0, 200);
      await saveEvent(crypto.randomUUID(), { title, date, time, notes, createdAt: Date.now() });
      return 'Saved "' + title + '" on ' + parseYmd(date).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }) + (time ? ' at ' + fmtTime(time) : '') + '.';
    },
    delete_event: async (i) => {
      const id = String(i.id || '');
      if (!events[id]) throw new Error('No event with that id.');
      const t = events[id].title;
      await removeEvent(id);
      return 'Removed "' + t + '".';
    },
  };

  async function callAssistant(system, messages, signal, withTools) {
    const { data } = await sb.auth.getSession();
    const token = data.session && data.session.access_token;
    const res = await fetch(CFG.SUPABASE_URL + '/functions/v1/assistant', {
      method: 'POST', signal,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, apikey: CFG.SUPABASE_ANON_KEY },
      body: JSON.stringify({ system, messages, tools: withTools ? TOOL_DEFS : [] }),
    });
    if (!res.ok) {
      const err = new Error('http'); err.status = res.status; throw err;
    }
    return res.json();
  }
  const errText = (e) => {
    const s = e && e.status;
    if (s === 401) return 'Your session expired. Reload the page and sign in again.';
    if (s === 403) return "This account isn't allowed to use the assistant.";
    if (s === 429) return 'Too many requests right now. Wait a moment and try again.';
    if (s === 404) return "The assistant function isn't deployed yet. See the README.";
    if (s === 413) return 'This chat has grown too long. Start a new chat.';
    return 'Something went wrong reaching Claude. Try again.';
  };
  function toApiMessages(list) {
    const out = [];
    for (const m of list.slice(-30)) {
      const last = out[out.length - 1];
      if (last && last.role === m.role) last.content += '\n\n' + m.content;
      else out.push({ role: m.role, content: m.content });
    }
    while (out.length && out[0].role !== 'user') out.shift();
    return out;
  }

  async function reply(id) {
    if (busy) return;
    const chat = chats[id];
    if (!chat) return;
    busy = true; failure = null; pending = { id };
    ctl = new AbortController();
    render();
    const msgs = toApiMessages(chat.messages);
    const slot = chat.bot || 1;
    const system = slot === 1 ? buildRules() : buildGeneralRules(slot);
    let text = '';
    try {
      for (let round = 0; round < 6; round++) {
        const r = await callAssistant(system, msgs, ctl.signal, slot === 1);
        const blocks = r.content || [];
        const t = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('');
        if (t.trim()) text += (text ? '\n\n' : '') + t.trim();
        const uses = blocks.filter((b) => b.type === 'tool_use');
        if (r.stop_reason !== 'tool_use' || !uses.length) break;
        msgs.push({ role: 'assistant', content: blocks });
        const results = [];
        for (const u of uses) {
          try { results.push({ type: 'tool_result', tool_use_id: u.id, content: String(await TOOL_RUN[u.name](u.input || {})) }); }
          catch (err) { results.push({ type: 'tool_result', tool_use_id: u.id, is_error: true, content: 'Error: ' + (err.message || 'failed') }); }
        }
        msgs.push({ role: 'user', content: results });
      }
    } catch (e) {
      if (e && e.name !== 'AbortError') failure = { id, text: errText(e) };
    }
    pending = null; busy = false; ctl = null;
    if (text.trim()) {
      const latest = chats[id] || chat;
      const at = Date.now();
      await saveChat(id, { ...latest, messages: [...latest.messages, { role: 'assistant', content: text.trim(), at }], updatedAt: at });
    }
    render();
  }

  async function send(raw) {
    const text = raw.trim();
    if (!text || busy) return;
    const at = Date.now();
    const id = activeId || crypto.randomUUID();
    activeId = id;
    const base = chats[id] || { bot: activeBot, title: text.slice(0, 48), messages: [], createdAt: at, updatedAt: at };
    await saveChat(id, { ...base, messages: [...base.messages, { role: 'user', content: text.slice(0, 8000), at }], updatedAt: at });
    reply(id);
  }

  // ---------- rendering ----------
  function render() {
    $('app').dataset.kind = activeBot === 1 ? 'calendar' : 'general';
    renderBots(); renderList(); renderMsgs(); renderEvents(); renderComposer();
  }
  function renderBots() {
    const box = $('bots');
    box.textContent = '';
    for (const n of [1, 2, 3, 4]) {
      const b = el('button', 'bot' + (n === activeBot ? ' active' : '')); b.type = 'button';
      b.append(el('b', '', botName(n)), el('small', '', n === 1 ? 'calendar' : 'chat'));
      b.onclick = () => {
        if (n === activeBot) return;
        activeBot = n; failure = null; confirmDel = null;
        const f = botChats()[0]; activeId = f ? f[0] : null;
        render();
      };
      box.append(b);
    }
  }

  function renderList() {
    const ul = $('chatList');
    ul.textContent = '';
    const items = botChats().sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0));
    if (!items.length) ul.append(el('li', 'note', loaded ? 'No chats with this bot yet.' : 'Loading your chats…'));
    for (const [id, c] of items) {
      const li = el('li', 'chat-item' + (id === activeId ? ' active' : ''));
      const open = el('button', 'open'); open.type = 'button';
      open.append(el('b', '', c.title || 'Chat'), el('small', '', fmtStamp(c.updatedAt || Date.now())));
      open.onclick = () => { activeId = id; failure = null; confirmDel = null; show('chat'); render(); };
      const del = el('button', 'del' + (confirmDel === id ? ' confirm' : ''), confirmDel === id ? 'Delete?' : '✕'); del.type = 'button';
      del.setAttribute('aria-label', confirmDel === id ? 'Confirm delete chat' : 'Delete chat');
      del.onclick = () => {
        if (confirmDel === id) { confirmDel = null; removeChat(id); }
        else { confirmDel = id; renderList(); setTimeout(() => { if (confirmDel === id) { confirmDel = null; renderList(); } }, 4000); }
      };
      li.append(open, del);
      ul.append(li);
    }
  }

  function bubble(role, content, at) {
    const m = el('div', 'msg ' + role);
    m.append(el('div', 'bubble', content));
    if (at) m.append(el('time', '', fmtStamp(at)));
    return m;
  }

  function renderMsgs() {
    const box = $('msgs');
    const chat = activeId ? chats[activeId] : null;
    $('chatTitle').textContent = botName(activeBot) + ' · ' + (chat ? chat.title : 'New chat');
    box.textContent = '';
    if (!chat || !chat.messages.length) {
      const e = el('div', 'empty');
      if (activeBot === 1) {
        e.append(el('h3', '', 'What are we planning?'));
        e.append(el('p', '', 'Tell me what is on your calendar and I will keep track of it. Ask me later what is coming up.'));
        const chips = el('div', 'chips');
        for (const s of ["What's on my calendar this week?", 'Add dentist next Friday at 2pm', 'Help me plan tomorrow']) {
          const b = el('button', 'chip', s); b.type = 'button'; b.onclick = () => send(s); chips.append(b);
        }
        e.append(chips);
      } else {
        e.append(el('h3', '', botName(activeBot)));
        e.append(el('p', '', bots[activeBot].instructions ? 'Say hello to start a chat.' : 'Say hello to start a chat. Use "Edit this bot" to give it a name and a personality.'));
      }
      box.append(e);
    } else {
      for (const m of chat.messages) box.append(bubble(m.role, m.content, m.at));
    }
    if (pending && pending.id === activeId) {
      const live = bubble('assistant', 'Thinking…');
      live.firstChild.classList.add('thinking');
      box.append(live);
    }
    if (failure && failure.id === activeId) {
      const b = el('div', 'banner');
      b.append(el('span', '', failure.text));
      const last = chats[activeId] && chats[activeId].messages.slice(-1)[0];
      if (last && last.role === 'user') {
        const r = el('button', 'btn', 'Try again'); r.type = 'button'; r.onclick = () => reply(activeId); b.append(r);
      }
      box.append(b);
    }
    box.scrollTop = box.scrollHeight;
  }

  function renderComposer() {
    $('stop').hidden = !busy;
    $('sendBtn').hidden = busy;
  }

  function evRow(e) {
    const row = el('div', 'ev');
    row.append(el('span', 't', e.title));
    if (e.time) row.append(el('span', 'when', fmtTime(e.time)));
    const x = el('button', 'x', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Remove ' + e.title);
    x.onclick = () => removeEvent(e.id);
    row.append(x);
    return row;
  }
  function renderEvents() {
    const n = new Date();
    const today = ymd(n);
    const tomorrow = ymd(new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1));
    const all = sortedEvents();
    const upcoming = all.filter((e) => e.date >= today);
    const past = all.filter((e) => e.date < today).reverse().slice(0, 30);
    const box = $('events');
    box.textContent = '';
    if (!upcoming.length) box.append(el('p', 'note', 'Nothing coming up. Tell the assistant about your week, or add an event below.'));
    let lastDate = null, group = null;
    for (const e of upcoming) {
      if (e.date !== lastDate) {
        group = el('section', 'day' + (e.date === today ? ' today' : ''));
        group.append(el('h3', '', fmtDay(e.date) + (e.date === today ? ' · Today' : e.date === tomorrow ? ' · Tomorrow' : '')));
        box.append(group); lastDate = e.date;
      }
      group.append(evRow(e));
    }
    $('earlierWrap').hidden = !past.length;
    const pastBox = $('earlier');
    pastBox.textContent = '';
    for (const e of past) {
      const g = el('section', 'day');
      g.append(el('h3', '', fmtDay(e.date)), evRow(e));
      pastBox.append(g);
    }
  }

  function show(p) { $('app').dataset.panel = p; }

  // ---------- events ----------
  $('composer').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = $('input').value;
    if (!v.trim()) return;
    $('input').value = ''; $('input').style.height = 'auto';
    send(v);
  });
  $('input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('composer').requestSubmit(); }
  });
  $('input').addEventListener('input', () => {
    const t = $('input'); t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 150) + 'px';
  });
  $('stop').onclick = () => { if (ctl) ctl.abort(); };
  $('newChat').onclick = () => { if (busy) return; activeId = null; failure = null; show('chat'); render(); $('input').focus(); };
  $('openChats').onclick = () => show('chats');
  $('openCal').onclick = () => show('calendar');
  $('backFromChats').onclick = () => show('chat');
  $('backFromCal').onclick = () => show('chat');
  $('evDate').value = ymd(new Date());
  $('addEv').addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = $('evTitle').value.trim();
    const date = $('evDate').value;
    if (!title || !validYmd(date)) return;
    const time = $('evTime').value;
    $('evTitle').value = ''; $('evTime').value = '';
    await saveEvent(crypto.randomUUID(), { title: title.slice(0, 120), date, time, notes: '', createdAt: Date.now() });
  });
  $('editBot').onclick = () => {
    $('botName').value = bots[activeBot].name;
    $('botInstr').value = bots[activeBot].instructions;
    $('botInstrWrap').hidden = activeBot === 1;
    $('botDlg').hidden = false;
    $('botName').focus();
  };
  $('botCancel').onclick = () => { $('botDlg').hidden = true; };
  $('botForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('botName').value.trim().slice(0, 40);
    if (!name) return;
    bots[activeBot] = { name, instructions: activeBot === 1 ? '' : $('botInstr').value.trim().slice(0, 800) };
    $('botDlg').hidden = true;
    render();
    await saveBot(activeBot);
  });
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'visible' && started && !busy) { await load(); render(); }
  });

  async function start() {
    render();
    await load();
    render();
  }
})();
