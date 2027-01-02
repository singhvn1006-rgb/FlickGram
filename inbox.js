/* =====================================================
   FLICKGRAM — MESSAGE INBOX + UNREAD BADGE + TOAST
   ===================================================== */
(function () {
  let inboxChannel = null;
  let profileCache = {};

  /* ---------- CSS ---------- */
  const css = `
  .inbox-top{height:52px;display:flex;align-items:center;gap:10px;padding:0 12px;background:#111;border-bottom:1px solid #222;flex-shrink:0}
  .inbox-title{font-weight:800;font-size:16px;flex:1}
  .inbox-list{flex:1;overflow-y:auto;padding:8px 12px 20px}
  .inbox-row{display:flex;align-items:center;gap:12px;padding:12px;border-radius:14px;background:#141414;margin-bottom:8px;cursor:pointer;border:1px solid #1f1f1f}
  .inbox-row:active{background:#1c1c1c}
  .inbox-av{width:46px;height:46px;border-radius:50%;background:linear-gradient(135deg,#ff0050,#00f2ea);display:flex;align-items:center;justify-content:center;font-weight:800;font-size:18px;flex-shrink:0}
  .inbox-mid{flex:1;min-width:0}
  .inbox-name{font-weight:700;font-size:14px;margin-bottom:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .inbox-last{font-size:12px;color:#888;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .inbox-right{text-align:right;flex-shrink:0}
  .inbox-time{font-size:10px;color:#666;margin-bottom:4px}
  .inbox-badge{background:#ff0050;color:#fff;font-size:10px;font-weight:800;padding:2px 7px;border-radius:12px;display:inline-block}
  .inbox-empty{text-align:center;color:#666;padding:50px 20px;font-size:14px}
  .msg-toast{position:fixed;top:8px;left:50%;transform:translate(-50%,-120%);background:#1e1e26;border:1px solid #333;color:#fff;padding:12px 16px;border-radius:14px;font-size:13px;z-index:960;max-width:92vw;width:340px;box-shadow:0 8px 24px rgba(0,0,0,.6);transition:transform .3s ease;cursor:pointer}
  .msg-toast.show{transform:translate(-50%,0)}
  .msg-toast b{color:#ff7a9c}
  `;
  const st = document.createElement('style');
  st.textContent = css;
  document.head.appendChild(st);

  /* ---------- Helpers ---------- */
  function esc2(s){ return String(s||'').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
  function tAgo(ts){
    const d = Math.floor((Date.now() - new Date(ts).getTime())/1000);
    if (d < 60) return 'now';
    if (d < 3600) return Math.floor(d/60)+'m';
    if (d < 86400) return Math.floor(d/3600)+'h';
    return Math.floor(d/86400)+'d';
  }
  function myId(){ return (typeof currentUser !== 'undefined' && currentUser) ? currentUser.id : null; }

  async function getProfile(id){
    if (profileCache[id]) return profileCache[id];
    try {
      const { data } = await sb.from('profiles').select('id,username,display_name').eq('id', id).maybeSingle();
      if (data) profileCache[id] = data;
      return data;
    } catch(e){ return null; }
  }

  /* ---------- Inject UI ---------- */
  function injectUI(){
    // Inbox screen
    if (!document.getElementById('inbox')) {
      const scr = document.createElement('div');
      scr.className = 'screen';
      scr.id = 'inbox';
      scr.innerHTML = `
        <div class="inbox-top">
          <button class="oback" onclick="go('feed')">←</button>
          <div class="inbox-title">Messages</div>
        </div>
        <div class="inbox-list" id="inboxList"></div>
      `;
      const app = document.querySelector('.app');
      if (app) app.appendChild(scr);
    }
    // Topbar envelope button (feed के ऊपर)
    const topbar = document.querySelector('#feed .topbar');
    if (topbar && !document.getElementById('mailBtn')) {
      const b = document.createElement('button');
      b.className = 'bell-btn';
      b.id = 'mailBtn';
      b.innerHTML = '✉️<span class="nb" id="msgBadge"></span>';
      b.onclick = () => openInbox();
      topbar.appendChild(b);
    }
    // Drawer में Messages item
    const dbody = document.querySelector('.drawer-body');
    if (dbody && !document.getElementById('drMsgBtn')) {
      const notifBtn = Array.from(dbody.querySelectorAll('.drawer-item')).find(el => el.textContent.includes('Notifications'));
      const btn = document.createElement('button');
      btn.className = 'drawer-item';
      btn.id = 'drMsgBtn';
      btn.innerHTML = '<span class="di">✉️</span> Messages <span class="drawer-badge" id="drMsgBadge" style="display:none">0</span>';
      btn.onclick = () => { if (typeof closeDrawer === 'function') closeDrawer(); openInbox(); };
      if (notifBtn) notifBtn.parentNode.insertBefore(btn, notifBtn.nextSibling);
      else dbody.insertBefore(btn, dbody.firstChild);
    }
    // Toast
    if (!document.getElementById('msgToast')) {
      const t = document.createElement('div');
      t.className = 'msg-toast';
      t.id = 'msgToast';
      t.onclick = () => {
        const u = t.dataset.user;
        t.classList.remove('show');
        if (u && typeof openChatWith === 'function') openChatWith(u);
      };
      document.body.appendChild(t);
    }
  }

  /* ---------- Unread badge ---------- */
  async function updateUnreadBadge(){
    const me = myId();
    if (!me || !sb) return;
    try {
      const { data } = await sb.from('messages').select('id').eq('receiver_id', me).eq('read', false).limit(99);
      const cnt = (data || []).length;
      const badge = document.getElementById('msgBadge');
      if (badge) {
        if (cnt > 0) { badge.textContent = cnt > 9 ? '9+' : cnt; badge.classList.add('show'); }
        else badge.classList.remove('show');
      }
      const dr = document.getElementById('drMsgBadge');
      if (dr) {
        if (cnt > 0) { dr.textContent = cnt > 9 ? '9+' : cnt; dr.style.display = 'inline-block'; }
        else dr.style.display = 'none';
      }
    } catch(e){}
  }

  /* ---------- Inbox list ---------- */
  window.openInbox = function(){
    injectUI();
    loadInbox();
    go('inbox');
  };

  async function loadInbox(){
    const me = myId();
    const list = document.getElementById('inboxList');
    if (!me || !sb || !list) return;
    list.innerHTML = '<p style="color:#777;text-align:center;padding:30px;">Loading...</p>';
    try {
      const { data, error } = await sb.from('messages')
        .select('*')
        .or(`sender_id.eq.${me},receiver_id.eq.${me}`)
        .order('created_at', { ascending: false })
        .limit(300);
      if (error) { list.innerHTML = '<p style="color:#f55;text-align:center;padding:30px;">' + esc2(error.message) + '</p>'; return; }

      const map = {};
      (data || []).forEach(m => {
        const other = m.sender_id === me ? m.receiver_id : m.sender_id;
        if (!other) return;
        if (!map[other]) map[other] = { other, last: m, unread: 0 };
        if (m.receiver_id === me && !m.read) map[other].unread++;
      });
      const convs = Object.values(map);
      if (!convs.length) {
        list.innerHTML = '<div class="inbox-empty">Abhi koi message nahi hai.<br>Kisi ki profile se 💬 Message dabaakar baat shuru karein.</div>';
        return;
      }
      const profs = await Promise.all(convs.map(c => getProfile(c.other)));
      list.innerHTML = '';
      convs.forEach((c, i) => {
        const p = profs[i];
        if (!p) return;
        const row = document.createElement('div');
        row.className = 'inbox-row';
        row.innerHTML = `
          <div class="inbox-av">${(p.username||'U')[0].toUpperCase()}</div>
          <div class="inbox-mid">
            <div class="inbox-name">${esc2(p.display_name || p.username)}</div>
            <div class="inbox-last">${c.last.sender_id === me ? 'You: ' : ''}${esc2(c.last.content)}</div>
          </div>
          <div class="inbox-right">
            <div class="inbox-time">${tAgo(c.last.created_at)}</div>
            ${c.unread > 0 ? `<span class="inbox-badge">${c.unread}</span>` : ''}
          </div>
        `;
        row.onclick = () => { openChatWith(p.username); };
        list.appendChild(row);
      });
    } catch(e){
      list.innerHTML = '<p style="color:#f55;text-align:center;padding:30px;">Error: ' + esc2(e.message) + '</p>';
    }
  }

  /* ---------- Mark read ---------- */
  async function markReadFromSender(senderId){
    const me = myId();
    if (!me || !sb || !senderId) return;
    try {
      await sb.from('messages').update({ read: true }).eq('receiver_id', me).eq('sender_id', senderId).eq('read', false);
      await updateUnreadBadge();
    } catch(e){}
  }

  // chat खोलते ही उस sender के मैसेज read हो जाएं
  function wrapOpenChat(){
    if (!window.openChatWith || window.openChatWith._wrapped) return;
    const orig = window.openChatWith;
    const wrapped = async function(username){
      await orig(username);
      try {
        const { data: p } = await sb.from('profiles').select('id').eq('username', username).maybeSingle();
        if (p) await markReadFromSender(p.id);
      } catch(e){}
      await updateUnreadBadge();
      const inb = document.getElementById('inbox');
      if (inb && inb.classList.contains('active')) loadInbox();
    };
    wrapped._wrapped = true;
    window.openChatWith = wrapped;
  }

  /* ---------- Toast ---------- */
  let toastTimer = null;
  function showToast(username, content){
    const t = document.getElementById('msgToast');
    if (!t) return;
    t.innerHTML = `<b>@${esc2(username)}</b> &nbsp;${esc2(content)}`;
    t.dataset.user = username;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 4000);
  }

  /* ---------- Realtime ---------- */
  function subscribeInbox(){
    const me = myId();
    if (!me || !sb || inboxChannel) return;
    inboxChannel = sb.channel('inbox_' + me)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `receiver_id=eq.${me}` }, async payload => {
        const m = payload.new;
        const chatOpen = document.getElementById('chatScreen')?.classList.contains('active');
        const title = document.getElementById('chatTitle')?.textContent || '';
        const sender = await getProfile(m.sender_id);
        const uname = sender?.username || 'user';
        if (chatOpen && title === '@' + uname) {
          await markReadFromSender(m.sender_id);
        } else {
          showToast(uname, m.content);
        }
        await updateUnreadBadge();
        const inb = document.getElementById('inbox');
        if (inb && inb.classList.contains('active')) loadInbox();
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages', filter: `receiver_id=eq.${me}` }, () => {
        updateUnreadBadge();
        const inb = document.getElementById('inbox');
        if (inb && inb.classList.contains('active')) loadInbox();
      })
      .subscribe();
  }

  /* ---------- Boot ---------- */
  function tick(){
    injectUI();
    if (typeof sb !== 'undefined' && sb && typeof currentUser !== 'undefined' && currentUser) {
      wrapOpenChat();
      subscribeInbox();
      updateUnreadBadge();
    }
  }
  setInterval(tick, 1500);
  window.addEventListener('load', tick);
})();
