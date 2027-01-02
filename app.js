const SUPABASE_URL = 'https://pvxezidmqeibvxywbfej.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB2eGV6aWRtcWVpYnZ4eXdiZmVqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTg3MjM1ODgsImV4cCI6MjExNDI5OTU4OH0.TuqxZTu_nz8AXlJbVhAflS-YZeO5aBb2f6oWTQAiJAU';

let sb = null;
let currentUser = null, currentProfile = null;
let videos = [], likesMap = {}, commentsMap = {}, commentLikesMap = {}, followingList = [];
let feedTab = 'foryou', profileTab = 'posts', exploreTag = '';
let muted = true, isSignup = false, curVid = null, seenIds = new Set();
let pendingFile = null, otherUser = null, prevScreen = 'explore';
let camStream = null, recorder = null, chunks = [], camTimer = null, camSec = 0, camFacing = 'user';
let feedPage = 0, feedSize = 10, feedHasMore = true, feedLoading = false, feedObs = null;
let blockedSet = new Set(), blockedLoaded = false;
let activeVid = null, activeSince = 0;
let pendingDeepId = new URLSearchParams(location.search).get('v');
let reportVid = null;
let bookmarkedSet = new Set();
let replyToComment = null;

function banner(msg, isErr = true) {
  function showBanner(msg, isErr = true) { banner(msg, isErr); }
  function showBanner(msg, isErr = true) { banner(msg, isErr); }
  const b = document.getElementById('banner'); if (!b) return;
  b.textContent = msg; b.style.background = isErr ? '#b91c1c' : '#065f46';
  b.classList.add('show');
  if (!isErr) setTimeout(() => b.classList.remove('show'), 3000);
}
function hideBanner() { const b = document.getElementById('banner'); if (b) b.classList.remove('show'); }
function busy(on, txt = 'Processing...') {
  const ov = document.getElementById('busy'); const tx = document.getElementById('busyText');
  if (tx) tx.textContent = txt; if (ov) ov.classList.toggle('show', on);
}
function myUser() { return currentProfile?.username || currentUser?.user_metadata?.username || currentUser?.email?.split('@')[0] || 'user'; }
function esc(s) { return String(s || '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function fmtV(n) { n = Number(n) || 0; return n >= 1e6 ? (n/1e6).toFixed(1)+'M' : n >= 1e3 ? (n/1e3).toFixed(1)+'K' : n; }
function timeAgo(ts) {
  const d = Math.floor((Date.now() - new Date(ts).getTime()) / 1000);
  if (d < 60) return 'just now';
  if (d < 3600) return Math.floor(d/60) + 'm';
  if (d < 86400) return Math.floor(d/3600) + 'h';
  return Math.floor(d/86400) + 'd';
}

window.addEventListener('error', e => banner('Error: ' + e.message));
window.addEventListener('unhandledrejection', e => banner('Error: ' + (e.reason?.message || e.reason)));
document.addEventListener('visibilitychange', () => { if (document.hidden) flushWatch(); });

let fbTried = false;
function boot() {
  if (!window.supabase) {
    if (!fbTried) {
      fbTried = true;
      const s = document.createElement('script');
      s.src = 'https://unpkg.com/@supabase/supabase-js@2.45.4/dist/umd/supabase.js';
      s.onload = boot;
      s.onerror = () => banner('Supabase library load nahi hui');
      document.head.appendChild(s);
    } else banner('Supabase library load nahi hui');
    return;
  }
  init();
}

async function init() {
  try {
    sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
    sb.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') {
        document.getElementById('resetPassSheet').classList.add('active');
      }
    });
    const { data: { session } } = await sb.auth.getSession();
    if (window.location.hash.includes('type=recovery')) {
      document.getElementById('resetPassSheet').classList.add('active');
    }
    if (session?.user) {
      currentUser = session.user;
      await ensureProfile();
      await loadBlocked();
      await loadBookmarks();
      await updateNotifBadge();
      hideBanner();
      go('feed');
    } else {
      hideBanner();
      go('login');
    }
  } catch (e) { banner('Init Error: ' + e.message); }
}

async function ensureProfile() {
  if (!currentUser || !sb) return;
  let un = (currentUser.user_metadata?.username || currentUser.email?.split('@')[0] || 'user').toLowerCase().replace(/[^a-z0-9_]/g, '') || 'user';
  const { data } = await sb.from('profiles').select('*').eq('id', currentUser.id).maybeSingle();
  if (data) { currentProfile = data; return; }
  const { data: ex } = await sb.from('profiles').select('id').eq('username', un).maybeSingle();
  if (ex && ex.id !== currentUser.id) un += '_' + Math.random().toString(36).slice(2, 6);
  const { data: ins } = await sb.from('profiles').upsert({ id: currentUser.id, username: un, display_name: currentUser.user_metadata?.username || un, bio: '✨ Flickgram creator' }).select('*').maybeSingle();
  currentProfile = ins || { id: currentUser.id, username: un, display_name: un, bio: '✨ Flickgram creator' };
}

async function loadBlocked() {
  blockedSet = new Set();
  if (!currentUser) { blockedLoaded = true; return; }
  try {
    const { data } = await sb.from('blocks').select('blocked_username').eq('blocker_id', currentUser.id);
    (data || []).forEach(b => blockedSet.add(b.blocked_username));
  } catch(e) {}
  blockedLoaded = true;
}

async function loadBookmarks() {
  bookmarkedSet = new Set();
  if (!currentUser) return;
  try {
    const { data } = await sb.from('bookmarks').select('video_id').eq('user_id', currentUser.id);
    (data || []).forEach(b => bookmarkedSet.add(b.video_id));
  } catch(e) {}
}

async function updateNotifBadge() {
  if (!currentUser || !sb) return;
  try {
    const { data } = await sb.from('notifications').select('id').eq('user_id', currentUser.id).eq('read', false);
    const cnt = (data || []).length;
    const badge = document.getElementById('notifBadge');
    if (badge) {
      if (cnt > 0) { badge.textContent = cnt > 9 ? '9+' : cnt; badge.classList.add('show'); }
      else badge.classList.remove('show');
    }
  } catch(e) {}
}

function go(name) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  const el = document.getElementById(name); if (el) el.classList.add('active');
  ['feed','explore','profile','upload'].forEach(n => {
    const nav = document.getElementById('nav_' + n);
    if (nav) nav.classList.toggle('active', n === name);
  });
  if (name === 'feed') { loadFeed(true); bindFeedScroll(); }
  if (name === 'explore') loadExplore();
  if (name === 'profile') loadMyProfile();
  if (name === 'upload') resetUpload();
  if (name === 'notifications') loadNotifications();
  if (name === 'admin') {
  if (!currentProfile?.is_admin) { banner('Admin access nahi hai'); return; }
  loadAdmin();
}
}

function bindFeedScroll() {
  const el = document.getElementById('feedScroll');
  if (!el || el.dataset.bound) return;
  el.dataset.bound = '1';
  el.addEventListener('scroll', () => {
    if (feedLoading || !feedHasMore) return;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 700) loadFeed(false);
  }, { passive: true });
}

function toggleAuth() {
  isSignup = !isSignup;
  document.getElementById('usernameInput').style.display = isSignup ? 'block' : 'none';
  document.getElementById('authBtn').textContent = isSignup ? 'Create Account' : 'Login';
  document.getElementById('authSwitch').innerHTML = isSignup
    ? 'Already have an account? <span onclick="toggleAuth()">Login</span>'
    : 'New here? <span onclick="toggleAuth()">Create account</span>';
  hideBanner();
}

async function handleAuth() {
  if (!sb) { banner('Supabase connect nahi hua'); return; }
  const btn = document.getElementById('authBtn');
  const email = document.getElementById('emailInput').value.trim();
  const pass = document.getElementById('passwordInput').value.trim();
  const un = document.getElementById('usernameInput').value.trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
  if (!email || !pass) { banner('Email aur password dono bharein'); return; }
  btn.disabled = true; const old = btn.textContent; btn.textContent = 'Please wait...';
  hideBanner();
  try {
    if (isSignup) {
      if (un.length < 3) { banner('Username kam se kam 3 letters ka ho'); btn.disabled = false; btn.textContent = old; return; }
      const { data, error } = await sb.auth.signUp({ email, password: pass, options: { data: { username: un } } });
      if (error) { banner('Signup Error: ' + error.message); btn.disabled = false; btn.textContent = old; return; }
      if (!data.session) {
        const li = await sb.auth.signInWithPassword({ email, password: pass });
        if (li.error) { banner('Account bana, login fail: ' + li.error.message); btn.disabled = false; btn.textContent = old; return; }
        currentUser = li.data.user;
      } else currentUser = data.user;
      await ensureProfile(); await loadBlocked(); await loadBookmarks();
      btn.disabled = false; btn.textContent = old; hideBanner();
      banner('Welcome to Flickgram! 🎉', false); go('feed');
    } else {
      const { data, error } = await sb.auth.signInWithPassword({ email, password: pass });
      if (error) { banner('Login Error: ' + error.message); btn.disabled = false; btn.textContent = old; return; }
      currentUser = data.user;
      await ensureProfile(); await loadBlocked(); await loadBookmarks(); await updateNotifBadge();
      btn.disabled = false; btn.textContent = old; hideBanner(); go('feed');
    }
  } catch (e) { banner('Auth Error: ' + e.message); btn.disabled = false; btn.textContent = old; }
}

async function sendResetEmail() {
  const email = document.getElementById('emailInput').value.trim();
  if (!email) { banner('Pehle apna email daalein'); return; }
  const { error } = await sb.auth.resetPasswordForEmail(email, {
    redirectTo: location.origin + location.pathname
  });
  if (error) banner('Reset Error: ' + error.message);
  else banner('Password reset link email par bhej diya gaya!', false);
}

async function updateNewPassword() {
  const np = document.getElementById('newPassInput').value.trim();
  if (np.length < 6) { banner('Password kam se kam 6 letters ka ho'); return; }
  const { error } = await sb.auth.updateUser({ password: np });
  if (error) { banner('Update Error: ' + error.message); return; }
  document.getElementById('resetPassSheet').classList.remove('active');
  banner('Password update ho gaya! 🎉', false);
  go('feed');
}

async function logout() {
  if (sb) await sb.auth.signOut();
  location.href = location.origin + location.pathname;
}

/* ================= FEED ================= */
function switchFeed(tab) {
  feedTab = tab;
  document.getElementById('tabFollowing').classList.toggle('active', tab === 'following');
  document.getElementById('tabForYou').classList.toggle('active', tab === 'foryou');
  loadFeed(true);
}

function flushWatch() {
  if (activeVid && activeSince) {
    const secs = Math.round((Date.now() - activeSince) / 1000);
    const id = activeVid; activeVid = null; activeSince = 0;
    if (secs >= 2) Promise.resolve(sb.rpc('add_watch_time', { vid: id, secs: Math.min(secs, 60) })).catch(()=>{});
  }
}

async function loadFeed(reset = true) {
  if (!sb) return;
  const box = document.getElementById('feedScroll');
  if (!blockedLoaded && currentUser) await loadBlocked();
  if (reset) {
    flushWatch();
    feedPage = 0; feedHasMore = true; feedLoading = false;
    videos = []; box.innerHTML = '';
    if (feedObs) { feedObs.disconnect(); feedObs = null; }
  }
  if (feedLoading || !feedHasMore) return;
  feedLoading = true;
  try {
    const offset = feedPage * feedSize;
    let raw = [];
    if (feedTab === 'foryou') {
      const { data, error } = await sb.rpc('get_for_you_feed', { p_limit: feedSize, p_offset: offset });
      if (error) {
        const { data: fb } = await sb.from('videos').select('*').order('created_at', { ascending: false }).range(offset, offset + feedSize - 1);
        raw = fb || [];
      } else raw = data || [];
    } else {
      if (!followingList.length) {
        const { data: fol } = await sb.from('follows').select('following_username').eq('follower_id', currentUser.id);
        followingList = (fol || []).map(f => f.following_username);
      }
      if (!followingList.length) {
        feedLoading = false; feedHasMore = false;
        if (reset) box.innerHTML = `<div class="empty"><div style="font-size:38px">👥</div><div>Abhi aap kisi ko follow nahi karte.</div><button onclick="switchFeed('foryou')">For You dekho</button></div>`;
        return;
      }
      const { data, error } = await sb.from('videos').select('*').in('username', followingList).order('created_at', { ascending: false }).range(offset, offset + feedSize - 1);
      raw = data || [];
    }
    if (currentUser && feedTab !== 'following') {
      const { data: fol } = await sb.from('follows').select('following_username').eq('follower_id', currentUser.id);
      followingList = (fol || []).map(f => f.following_username);
    }
    let pageVids = raw.filter(v => !blockedSet.has(v.username) && (!v.hidden || v.username === myUser()));
    if (pageVids.length) {
      const ids = pageVids.map(v => v.id);
      const [lr, cr] = await Promise.all([
        sb.from('likes').select('*').in('video_id', ids),
        sb.from('comments').select('*').in('video_id', ids)
      ]);
      (lr.data || []).forEach(l => (likesMap[l.video_id] ||= []).push(l.user_id));
      (cr.data || []).forEach(c => { if (!blockedSet.has(c.username)) (commentsMap[c.video_id] ||= []).push(c); });

      const allCids = (cr.data || []).map(c => c.id);
      if (allCids.length) {
        const { data: cl } = await sb.from('comment_likes').select('*').in('comment_id', allCids);
        (cl || []).forEach(x => (commentLikesMap[x.comment_id] ||= []).push(x.user_id));
      }

      if (!feedObs) {
        feedObs = new IntersectionObserver(entries => {
          entries.forEach(en => {
            const vidEl = en.target.querySelector('video'); if (!vidEl) return;
            const id = en.target.dataset.id;
            if (en.isIntersecting) {
              if (activeVid && activeVid !== id) flushWatch();
              vidEl.muted = muted; vidEl.play().catch(()=>{});
              if (activeVid !== id) { activeVid = id; activeSince = Date.now(); }
              if (!seenIds.has(id)) {
                seenIds.add(id);
                Promise.resolve(sb.rpc('increment_video_view', { vid: id })).catch(()=>{});
              }
            } else { vidEl.pause(); if (activeVid === id) flushWatch(); }
          });
        }, { threshold: 0.65 });
      }
      pageVids.forEach((v, i) => {
        const card = buildCard(v, videos.length + i);
        box.appendChild(card); feedObs.observe(card); videos.push(v);
      });
    }
    if (raw.length < feedSize) feedHasMore = false;
    feedPage++;
    if (reset && !videos.length && !feedHasMore) {
      if (feedTab === 'following') box.innerHTML = `<div class="empty"><div style="font-size:38px">👥</div><div>Following me koi video nahi.</div><button onclick="switchFeed('foryou')">For You dekho</button></div>`;
      else box.innerHTML = `<div class="empty"><div style="font-size:38px">🎬</div><div>Koi video nahi mili. Create (+) se upload karein!</div><button onclick="go('upload')">Create Video</button></div>`;
    }
    if (pageVids.length === 0 && raw.length === feedSize && feedHasMore) { feedLoading = false; return loadFeed(false); }
    if (reset && pendingDeepId) { const t = pendingDeepId; pendingDeepId = null; await handleDeepLink(t); }
  } catch (e) { banner('Feed Error: ' + e.message); }
  finally { feedLoading = false; }
}

async function handleDeepLink(id) {
  try {
    let target = videos.find(v => v.id === id);
    if (!target) {
      const { data } = await sb.from('videos').select('*').eq('id', id).maybeSingle();
      if (data) {
        target = data;
        const box = document.getElementById('feedScroll');
        const card = buildCard(target, videos.length);
        box.appendChild(card); if (feedObs) feedObs.observe(card); videos.push(target);
      }
    }
    if (target) setTimeout(() => { const c = document.querySelector(`.vcard[data-id="${id}"]`); if (c) c.scrollIntoView({ behavior: 'smooth' }); }, 400);
  } catch(e) {}
}

function buildCard(v, idx) {
  const card = document.createElement('div');
  card.className = 'vcard'; card.dataset.id = v.id;
  const liked = (likesMap[v.id] || []).includes(currentUser?.id);
  const lc = (likesMap[v.id] || []).length;
  const cc = (commentsMap[v.id] || []).filter(c => !blockedSet.has(c.username)).length;
  const isF = followingList.includes(v.username);
  const own = v.username === myUser();
  const saved = bookmarkedSet.has(v.id);
  const cap = esc(v.caption).replace(/(#[\w]+)/g, '<span class="tag" onclick="event.stopPropagation();searchTag(\'$1\')">$1</span>');
  card.innerHTML = `
    <div class="vfallback">Loading video…</div>
    <video src="${v.video_url}" loop muted playsinline preload="${idx < 2 ? 'auto' : 'metadata'}"></video>
    <button class="mute" onclick="event.stopPropagation();toggleMute(this)">${muted ? '🔇' : '🔊'}</button>
    <div class="cicon">▶️</div>
    <div class="ov-right">
      <div class="av-wrap">
        <div class="av" onclick="event.stopPropagation();openUser('${esc(v.username)}')">${(v.username || 'U')[0].toUpperCase()}</div>
        ${own ? '' : `<div class="fplus ${isF ? 'following' : ''}" onclick="event.stopPropagation();toggleFollow('${esc(v.username)}')">${isF ? '✓' : '+'}</div>`}
      </div>
      <div class="act ${liked ? 'liked' : ''}" onclick="event.stopPropagation();toggleLike('${v.id}')"><div class="ic">${liked ? '❤️' : '🤍'}</div><div>${lc}</div></div>
      <div class="act" onclick="event.stopPropagation();openComments('${v.id}')"><div class="ic">💬</div><div class="cc-c-${v.id}">${cc}</div></div>
      <div class="act" onclick="event.stopPropagation();toggleBookmark('${v.id}')"><div class="ic">${saved ? '🔖' : '📌'}</div><div>${saved ? 'Saved' : 'Save'}</div></div>
      <div class="act" onclick="event.stopPropagation();shareVideo('${v.id}')"><div class="ic">↗️</div><div>Share</div></div>
      ${own ? `<div class="act" onclick="event.stopPropagation();deleteVideo('${v.id}')"><div class="ic">🗑️</div><div>Delete</div></div>` : `<div class="act" onclick="event.stopPropagation();openReport('${v.id}')"><div class="ic">🚩</div><div>Report</div></div>`}
    </div>
    <div class="ov-bottom">
      <div class="uname" onclick="event.stopPropagation();openUser('${esc(v.username)}')">@${esc(v.username)}</div>
      <div class="cap">${cap}</div>
      <div class="vline">👁️ ${fmtV(v.views)} views</div>
    </div>
    <div class="pwrap"><div class="pfill"></div></div>
  `;
  const vid = card.querySelector('video');
  const fb = card.querySelector('.vfallback');
  const fill = card.querySelector('.pfill');
  const ci = card.querySelector('.cicon');
  vid.muted = muted;
  vid.onloadeddata = () => fb.style.display = 'none';
  vid.onerror = () => fb.textContent = 'Video load nahi hua';
  vid.ontimeupdate = () => { if (vid.duration) fill.style.width = (vid.currentTime / vid.duration * 100) + '%'; };
  let lt = 0;
  card.onclick = e => {
    const now = Date.now();
    if (now - lt < 280) { dblLike(v.id, e.clientX - card.getBoundingClientRect().left, e.clientY - card.getBoundingClientRect().top); lt = 0; }
    else { lt = now; setTimeout(() => { if (lt === now) { if (vid.paused) { vid.play().catch(()=>{}); ci.textContent = '▶️'; ci.classList.add('show'); setTimeout(()=>ci.classList.remove('show'), 400); } else { vid.pause(); ci.textContent = '⏸️'; ci.classList.add('show'); setTimeout(()=>ci.classList.remove('show'), 400); } } }, 290); }
  };
  return card;
}

async function dblLike(id, x, y) {
  if (!currentUser) return;
  if (!(likesMap[id] || []).includes(currentUser.id)) {
    await sb.from('likes').insert({ video_id: id, user_id: currentUser.id });
    await loadFeed(true);
  }
  const c = document.querySelector(`.vcard[data-id="${id}"]`);
  if (c) {
    const h = document.createElement('div'); h.className = 'fheart'; h.textContent = '❤️';
    h.style.left = x + 'px'; h.style.top = y + 'px'; c.appendChild(h); setTimeout(() => h.remove(), 700);
  }
}
function toggleMute() { muted = !muted; document.querySelectorAll('.vcard video').forEach(v => v.muted = muted); document.querySelectorAll('.mute').forEach(b => b.textContent = muted ? '🔇' : '🔊'); }
async function toggleLike(id) {
  if (!currentUser) return;
  if ((likesMap[id] || []).includes(currentUser.id)) await sb.from('likes').delete().eq('video_id', id).eq('user_id', currentUser.id);
  else await sb.from('likes').insert({ video_id: id, user_id: currentUser.id });
  await loadFeed(true);
}
async function toggleFollow(un) {
  if (!currentUser || un === myUser()) return;
  if (followingList.includes(un)) await sb.from('follows').delete().eq('follower_id', currentUser.id).eq('following_username', un);
  else await sb.from('follows').insert({ follower_id: currentUser.id, following_username: un });
  await loadFeed(true);
}
async function toggleBookmark(id) {
  if (!currentUser) return;
  if (bookmarkedSet.has(id)) {
    await sb.from('bookmarks').delete().eq('user_id', currentUser.id).eq('video_id', id);
    bookmarkedSet.delete(id); banner('Removed from Saved', false);
  } else {
    await sb.from('bookmarks').insert({ user_id: currentUser.id, video_id: id });
    bookmarkedSet.add(id); banner('Saved!', false);
  }
  await loadFeed(true);
}
async function deleteVideo(id) {
  if (!confirm('Video delete karein?')) return;
  const v = videos.find(x => x.id === id);
  busy(true, 'Deleting...');
  await sb.from('videos').delete().eq('id', id).eq('user_id', currentUser.id);
  const m = '/storage/v1/object/public/videos/'; const paths = [];
  if (v?.video_url?.includes(m)) { const p = v.video_url.split(m)[1]; if (p) paths.push(p); }
  if (v?.thumbnail_url?.includes(m)) { const p = v.thumbnail_url.split(m)[1]; if (p) paths.push(p); }
  if (paths.length) await sb.storage.from('videos').remove(paths);
  busy(false); banner('Video deleted', false); loadFeed(true);
}
function shareVideo(id) {
  const url = location.origin + location.pathname + '?v=' + id;
  if (navigator.share) navigator.share({ title: 'Flickgram', text: 'Check this!', url }).catch(()=>{});
  else { navigator.clipboard?.writeText(url); banner('Link copied!', false); }
}
function searchTag(tag) {
  go('explore');
  document.getElementById('searchInput').value = tag;
  exploreTag = '';
  setTimeout(() => loadExplore(), 150);
}

/* ================= NOTIFICATIONS ================= */
async function loadNotifications() {
  if (!currentUser || !sb) return;
  const box = document.getElementById('notifList');
  box.innerHTML = '<p style="color:#888;text-align:center;padding:20px;">Loading...</p>';
  try {
    const { data } = await sb.from('notifications').select('*').eq('user_id', currentUser.id).order('created_at', { ascending: false }).limit(50);
    const list = data || [];
    if (!list.length) { box.innerHTML = '<p style="color:#666;text-align:center;padding:40px;">Koi notification nahi</p>'; return; }
    box.innerHTML = list.map(n => `
      <div class="notif-row ${n.read ? '' : 'unread'}" onclick="handleNotifClick(${n.id}, '${esc(n.type)}', '${esc(n.actor_username)}', '${n.video_id || ''}')">
        <div class="notif-avatar">${(n.actor_username||'U')[0].toUpperCase()}</div>
        <div class="notif-body">
          <div class="notif-text"><b>@${esc(n.actor_username)}</b> ${esc(n.text || '')}</div>
          <div class="notif-time">${timeAgo(n.created_at)}</div>
        </div>
      </div>
    `).join('');
  } catch(e) { box.innerHTML = '<p style="color:#f55;text-align:center;padding:20px;">Error: ' + esc(e.message) + '</p>'; }
}
async function handleNotifClick(id, type, actor, videoId) {
  await sb.from('notifications').update({ read: true }).eq('id', id);
  if (type === 'follow') openUser(actor);
  else if (videoId) { pendingDeepId = videoId; go('feed'); }
}
async function markAllRead() {
  if (!currentUser) return;
  await sb.from('notifications').update({ read: true }).eq('user_id', currentUser.id).eq('read', false);
  await loadNotifications(); await updateNotifBadge();
  banner('All marked as read', false);
}

/* ================= REPORT ================= */
function openReport(id) { reportVid = id; document.getElementById('reportSheet').classList.add('active'); }
function closeReport() { document.getElementById('reportSheet').classList.remove('active'); reportVid = null; }
async function submitReport(reason) {
  if (!reportVid || !currentUser) return;
  const vid = reportVid; closeReport();
  const { error } = await sb.from('reports').insert({ video_id: vid, reporter_id: currentUser.id, reason });
  if (error) { if (error.code === '23505') banner('Aap is video ko pehle report kar chuke hain', false); else banner('Report Error: ' + error.message); }
  else banner('Report submit ho gayi — dhanyavaad', false);
}

/* ================= COMMENTS (Like + Reply + Time) ================= */
function openComments(id) {
  curVid = id;
  replyToComment = null;
  updateReplyBar();
  document.getElementById('commentModal').classList.add('active');
  renderComments();
}
function closeComments() {
  document.getElementById('commentModal').classList.remove('active');
  curVid = null; replyToComment = null; updateReplyBar();
}
function setReply(cid, un) {
  replyToComment = { id: cid, username: un };
  updateReplyBar();
  document.getElementById('commentInput').focus();
}
function cancelReply() {
  replyToComment = null; updateReplyBar();
}
function updateReplyBar() {
  const bar = document.getElementById('replyBar');
  if (!bar) return;
  if (replyToComment) {
    document.getElementById('replyText').textContent = 'Replying to @' + replyToComment.username;
    bar.classList.add('show');
  } else bar.classList.remove('show');
}
function renderComments() {
  const list = document.getElementById('commentsList');
  const all = (commentsMap[curVid] || []).filter(c => !blockedSet.has(c.username));
  document.getElementById('commentCount').textContent = `Comments (${all.length})`;
  if (!all.length) {
    list.innerHTML = '<p style="color:#666;text-align:center;padding:36px 0;">No comments yet!</p>';
    return;
  }
  const tops = all.filter(c => !c.parent_id).sort((a,b) => new Date(a.created_at) - new Date(b.created_at));
  const repliesOf = pid => all.filter(c => c.parent_id === pid).sort((a,b) => new Date(a.created_at) - new Date(b.created_at));

  const renderOne = (c, isReply = false) => {
    const cliked = (commentLikesMap[c.id] || []).includes(currentUser?.id);
    const clc = (commentLikesMap[c.id] || []).length || c.like_count || 0;
    return `
      <div class="citem ${isReply ? 'citem-reply' : ''}">
        <div class="cav">${(c.username||'U')[0].toUpperCase()}</div>
        <div style="flex:1">
          <div style="display:flex;gap:6px;align-items:center">
            <span class="cname">@${esc(c.username)}</span>
            <span style="font-size:11px;color:#777">${timeAgo(c.created_at)}</span>
          </div>
          <div class="ctext">${esc(c.text)}</div>
          <div class="citem-actions">
            <span class="${cliked ? 'cliked' : ''}" onclick="toggleCommentLike('${c.id}')">${cliked ? '❤️' : '🤍'} ${clc || ''}</span>
            <span onclick="setReply('${c.id}','${esc(c.username)}')">Reply</span>
          </div>
        </div>
      </div>
    `;
  };

  let html = '';
  tops.forEach(t => {
    html += renderOne(t, false);
    repliesOf(t.id).forEach(r => { html += renderOne(r, true); });
  });
  list.innerHTML = html;
  list.scrollTop = list.scrollHeight;
}
async function refreshCommentsForVideo(videoId) {
  const { data } = await sb.from('comments').select('*').eq('video_id', videoId);
  const filtered = (data || []).filter(c => !blockedSet.has(c.username));
  commentsMap[videoId] = filtered;
  const cids = filtered.map(c => c.id);
  if (cids.length) {
    const { data: cl } = await sb.from('comment_likes').select('*').in('comment_id', cids);
    cids.forEach(id => { commentLikesMap[id] = []; });
    (cl || []).forEach(x => (commentLikesMap[x.comment_id] ||= []).push(x.user_id));
  }
  const countEl = document.querySelector('.cc-c-' + videoId);
  if (countEl) countEl.textContent = filtered.length;
}
async function postComment() {
  const inp = document.getElementById('commentInput'); const t = inp.value.trim();
  if (!t || !curVid || !currentUser) return;
  await sb.from('comments').insert({
    video_id: curVid,
    user_id: currentUser.id,
    username: myUser(),
    text: t,
    parent_id: replyToComment ? replyToComment.id : null
  });
  inp.value = '';
  replyToComment = null; updateReplyBar();
  await refreshCommentsForVideo(curVid);
  renderComments();
}
async function toggleCommentLike(cid) {
  if (!currentUser) return;
  const liked = (commentLikesMap[cid] || []).includes(currentUser.id);
  if (liked) await sb.from('comment_likes').delete().eq('comment_id', cid).eq('user_id', currentUser.id);
  else await sb.from('comment_likes').insert({ comment_id: cid, user_id: currentUser.id });
  await refreshCommentsForVideo(curVid);
  renderComments();
}

/* ================= EXPLORE ================= */
let exTimer = null;
function debounceExplore() { clearTimeout(exTimer); exTimer = setTimeout(loadExplore, 300); }
function setTag(t, el) { exploreTag = t; document.querySelectorAll('#exploreChips .chip').forEach(c => c.classList.remove('active')); if (el) el.classList.add('active'); loadExplore(); }
function thumbOrVideo(v) { return v.thumbnail_url ? `<img src="${v.thumbnail_url}" loading="lazy" />` : `<video src="${v.video_url}" muted playsinline preload="metadata"></video>`; }
async function loadExplore() {
  if (!sb) return;
  if (!blockedLoaded && currentUser) await loadBlocked();
  const q = (document.getElementById('searchInput').value || '').trim().toLowerCase();
  const tag = exploreTag.toLowerCase();
  const uSec = document.getElementById('usersSection');
  const grid = document.getElementById('exploreGrid');
  try {
    const [pr, vr] = await Promise.all([
      sb.from('profiles').select('*').limit(200),
      sb.from('videos').select('*').order('created_at', { ascending: false }).limit(100)
    ]);
    const profs = pr.data || [], vids = vr.data || [];
    let us = [];
if (q) {
  us = profs.filter(p => {
    const un = (p.username || '').toLowerCase(), dn = (p.display_name || '').toLowerCase();
    if (blockedSet.has(un)) return false;
    return (un.includes(q) || dn.includes(q));
  });
  us.sort((a, b) => ((a.username||'').toLowerCase().startsWith(q) ? 0 : 1) - ((b.username||'').toLowerCase().startsWith(q) ? 0 : 1));
}

if (!q) {
  uSec.innerHTML = '';
  uSec.style.display = 'none';
} else {
  uSec.style.display = 'flex';
  uSec.innerHTML = us.length
    ? `<div class="sec-title">Users (${us.length})</div>` + us.slice(0, 10).map(u => `
        <div class="urow" onclick="openUser('${esc(u.username)}')">
          <div class="uav">${(u.username||'U')[0].toUpperCase()}</div>
          <div class="uinfo"><div class="uname">${esc(u.display_name || u.username)}</div><div class="uhandle">@${esc(u.username)}</div></div>
          <button class="ubtn">View</button>
        </div>`).join('')
    : `<div class="sec-title">Users</div><p style="color:#666;font-size:13px;">Koi user nahi mila</p>`;
}
    const list = vids.filter(v => {
      if (blockedSet.has(v.username)) return false;
      if (v.hidden && v.username !== myUser()) return false;
      const txt = ((v.caption || '') + ' ' + (v.username || '')).toLowerCase();
      return (!q || txt.includes(q)) && (!tag || txt.includes(tag));
    });
    grid.innerHTML = list.length
      ? list.map(v => `<div class="ex-item" onclick="openFromExplore('${v.id}')">${thumbOrVideo(v)}<div class="vw">▶ ${fmtV(v.views)}</div></div>`).join('')
      : '<p style="grid-column:1/-1;color:#666;text-align:center;padding:28px;">Koi video nahi mili</p>';
  } catch (e) { banner('Explore Error: ' + e.message); }
}
function openFromExplore(id) {
  feedTab = 'foryou';
  document.getElementById('tabFollowing').classList.remove('active');
  document.getElementById('tabForYou').classList.add('active');
  pendingDeepId = id; go('feed');
}

/* ================= OTHER PROFILE + BLOCK ================= */
function backOther() {
  const si = document.getElementById('searchInput');
  if (si) si.value = '';
  const usEl = document.getElementById('usersSection');
  if (usEl) { usEl.innerHTML = ''; usEl.style.display = 'none'; }
  go(prevScreen);
}
function updateBlockBtn(un) {
  const b = document.getElementById('opBlockBtn'); if (!b) return;
  const bl = blockedSet.has(un);
  b.textContent = bl ? 'Unblock' : 'Block';
  b.style.background = bl ? '#7f1d1d' : '#242424';
  b.style.color = '#fff';
}
async function openUser(un) {
  if (!un || !sb) return;
  if (un === myUser()) { go('profile'); return; }
  const si = document.getElementById('searchInput');
if (si) si.value = '';
const usEl = document.getElementById('usersSection');
if (usEl) { usEl.innerHTML = ''; usEl.style.display = 'none'; }
  const act = document.querySelector('.screen.active');
  if (act && act.id !== 'otherProfile') prevScreen = act.id;
  otherUser = un; go('otherProfile');
  document.getElementById('opTop').textContent = un;
  document.getElementById('opAv').textContent = un[0].toUpperCase();
  document.getElementById('opName').textContent = un;
  document.getElementById('opHandle').textContent = '@' + un;
  document.getElementById('opBio').textContent = 'Loading...';
  document.getElementById('opGrid').innerHTML = '';
  updateBlockBtn(un);
  try {
    const pr = await sb.from('profiles').select('*').eq('username', un).maybeSingle();
    const p = pr.data; const targetId = p?.id;
    const [postsR, folR, fwersR, myFolR] = await Promise.all([
      sb.from('videos').select('*').eq('username', un).order('created_at', { ascending: false }),
      sb.from('follows').select('id').eq('following_username', un),
      targetId ? sb.from('follows').select('id').eq('follower_id', targetId) : Promise.resolve({ data: [] }),
      sb.from('follows').select('following_username').eq('follower_id', currentUser.id)
    ]);
    followingList = (myFolR.data || []).map(f => f.following_username);
    const posts = (postsR.data || []).filter(v => !v.hidden);
    document.getElementById('opName').textContent = p?.display_name || un;
    document.getElementById('opBio').textContent = p?.bio || '✨ Flickgram creator';
    document.getElementById('opPosts').textContent = posts.length;
    document.getElementById('opFollowers').textContent = (folR.data || []).length;
    document.getElementById('opFollowing').textContent = (fwersR.data || []).length;
    const isF = followingList.includes(un);
    const btn = document.getElementById('opFollowBtn');
    btn.textContent = isF ? 'Following ✓' : 'Follow';
    btn.style.background = isF ? '#242424' : '#ff0050';
    updateBlockBtn(un);
    const grid = document.getElementById('opGrid');
    grid.innerHTML = posts.length
      ? posts.map(v => `<div class="gitem" onclick="openFromExplore('${v.id}')">${thumbOrVideo(v)}</div>`).join('')
      : '<p style="grid-column:1/-1;color:#666;text-align:center;padding:36px;">No posts yet</p>';
  } catch (e) { banner('Profile Error: ' + e.message); }
}
async function toggleFollowOther() {
  if (!otherUser) return;
  if (followingList.includes(otherUser)) await sb.from('follows').delete().eq('follower_id', currentUser.id).eq('following_username', otherUser);
  else await sb.from('follows').insert({ follower_id: currentUser.id, following_username: otherUser });
  await openUser(otherUser);
}
async function toggleBlockOther() {
  if (!otherUser || !currentUser) return;
  if (blockedSet.has(otherUser)) {
    await sb.from('blocks').delete().eq('blocker_id', currentUser.id).eq('blocked_username', otherUser);
    blockedSet.delete(otherUser); banner('User unblocked', false);
  } else {
    await sb.from('blocks').insert({ blocker_id: currentUser.id, blocked_username: otherUser });
    blockedSet.add(otherUser); banner('User blocked — unki videos aapko nahi dikhengi', false);
  }
  updateBlockBtn(otherUser);
}

/* ================= FOLLOWERS / FOLLOWING LIST ================= */
async function openFollowList(username, type) {
  if (!username || !sb) return;
  document.getElementById('followListTitle').textContent = '@' + username + ' • ' + (type === 'followers' ? 'Followers' : 'Following');
  const body = document.getElementById('followListBody');
  body.innerHTML = '<p style="color:#888;text-align:center;padding:20px;">Loading...</p>';
  document.getElementById('followListSheet').classList.add('active');
  try {
    let profiles = [];
    if (type === 'followers') {
      const { data: rows } = await sb.from('follows').select('follower_id').eq('following_username', username);
      const ids = (rows || []).map(r => r.follower_id);
      if (ids.length) { const { data: profs } = await sb.from('profiles').select('*').in('id', ids); profiles = profs || []; }
    } else {
      const { data: profData } = await sb.from('profiles').select('id').eq('username', username).maybeSingle();
      const targetId = profData?.id;
      if (targetId) {
        const { data: rows } = await sb.from('follows').select('following_username').eq('follower_id', targetId);
        const unames = (rows || []).map(r => r.following_username);
        if (unames.length) { const { data: profs } = await sb.from('profiles').select('*').in('username', unames); profiles = profs || []; }
      }
    }
    profiles = profiles.filter(p => !blockedSet.has(p.username));
    if (!profiles.length) { body.innerHTML = '<p style="color:#666;text-align:center;padding:24px;">कोई यूज़र नहीं मिला</p>'; return; }
    body.innerHTML = profiles.map(u => `
      <div class="urow" onclick="closeFollowList(); openUser('${esc(u.username)}')">
        <div class="uav">${(u.username || 'U')[0].toUpperCase()}</div>
        <div class="uinfo"><div class="uname">${esc(u.display_name || u.username)}</div><div class="uhandle">@${esc(u.username)}</div></div>
        <button class="ubtn">View</button>
      </div>
    `).join('');
  } catch (e) { body.innerHTML = '<p style="color:#f55;text-align:center;padding:20px;">Error: ' + esc(e.message) + '</p>'; }
}
function closeFollowList() { document.getElementById('followListSheet').classList.remove('active'); }

/* ================= UPLOAD ================= */
function resetUpload() {
  pendingFile = null;
  document.getElementById('videoFile').value = '';
  document.getElementById('captionInput').value = '';
  document.getElementById('previewVideo').src = '';
  document.getElementById('previewWrap').style.display = 'none';
  document.getElementById('uploadBoxText').textContent = 'Tap to select video or record above';
  document.getElementById('postBtn').disabled = true;
  document.getElementById('postBtn').textContent = 'Post';
}
document.getElementById('videoFile').addEventListener('change', e => { if (e.target.files[0]) setFile(e.target.files[0]); });
function setFile(f) {
  pendingFile = f;
  document.getElementById('previewVideo').src = URL.createObjectURL(f);
  document.getElementById('previewWrap').style.display = 'block';
  document.getElementById('uploadBoxText').textContent = 'Tap to change video';
  document.getElementById('postBtn').disabled = false;
}
function getMime() {
  const arr = ['video/mp4;codecs=h264,aac','video/mp4','video/webm;codecs=vp8,opus','video/webm'];
  for (const t of arr) if (window.MediaRecorder && MediaRecorder.isTypeSupported(t)) return t;
  return '';
}
async function compress(file) {
  if (file.size <= 10 * 1024 * 1024) return file;
  return new Promise(res => {
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.src = URL.createObjectURL(file);
    v.onloadedmetadata = () => {
      const maxDim = 720; const sc = Math.min(1, maxDim / Math.max(v.videoWidth, v.videoHeight));
      const w = Math.max(2, Math.round(v.videoWidth * sc)); const h = Math.max(2, Math.round(v.videoHeight * sc));
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const ctx = c.getContext('2d'); const st = c.captureStream(30);
      if (v.captureStream) v.captureStream().getAudioTracks().forEach(t => st.addTrack(t));
      const m = getMime();
      const rec = new MediaRecorder(st, { mimeType: m || undefined, videoBitsPerSecond: 2500000, audioBitsPerSecond: 128000 });
      const ch = []; rec.ondataavailable = e => { if (e.data.size) ch.push(e.data); };
      rec.onstop = () => { URL.revokeObjectURL(v.src); const b = new Blob(ch, { type: m || 'video/webm' }); const ext = (m || '').includes('mp4') ? 'mp4' : 'webm'; res(new File([b], 'vid_' + Date.now() + '.' + ext, { type: b.type })); };
      rec.start(); v.play().catch(()=>{});
      const dr = () => { if (v.ended) { try { rec.stop(); } catch(e){} return; } ctx.drawImage(v, 0, 0, w, h); requestAnimationFrame(dr); };
      v.onended = () => { try { rec.stop(); } catch(e){} }; dr();
    };
    v.onerror = () => res(file);
  });
}
function makeThumb(file) {
  return new Promise(resolve => {
    let done = false;
    const finish = b => { if (done) return; done = true; try { URL.revokeObjectURL(v.src); } catch(e){} resolve(b); };
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'metadata'; v.src = URL.createObjectURL(file);
    const timer = setTimeout(() => finish(null), 5000);
    v.onloadedmetadata = () => { try { v.currentTime = Math.min(0.7, Math.max(0, (v.duration || 1) * 0.25)); } catch(e) {} };
    v.onseeked = () => {
      try {
        clearTimeout(timer);
        const w = Math.min(480, v.videoWidth || 480);
        const h = Math.round((v.videoHeight || 854) * (w / (v.videoWidth || 480))) || 854;
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
        c.toBlob(b => finish(b), 'image/jpeg', 0.75);
      } catch(e) { clearTimeout(timer); finish(null); }
    };
    v.onerror = () => { clearTimeout(timer); finish(null); };
  });
}
async function openCamera() {
  document.getElementById('cameraModal').classList.add('active');
  document.getElementById('camTimer').textContent = '0s / 15s';
  document.getElementById('recBtn').classList.remove('recording');
  await startCam();
}
async function startCam() {
  if (camStream) camStream.getTracks().forEach(t => t.stop());
  try {
    camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: camFacing, width: { ideal: 720 }, height: { ideal: 1280 }, frameRate: { ideal: 30 } }, audio: true });
    document.getElementById('camPreview').srcObject = camStream;
  } catch (e) { banner('Camera permission nahi mili'); closeCam(); }
}
function switchCam() { camFacing = camFacing === 'user' ? 'environment' : 'user'; if (!recorder || recorder.state !== 'recording') startCam(); }
function closeCam() {
  document.getElementById('cameraModal').classList.remove('active'); clearInterval(camTimer);
  if (recorder?.state === 'recording') try { recorder.stop(); } catch(e){}
  if (camStream) { camStream.getTracks().forEach(t => t.stop()); camStream = null; }
}
function toggleRec() {
  const b = document.getElementById('recBtn');
  if (recorder?.state === 'recording') { recorder.stop(); b.classList.remove('recording'); clearInterval(camTimer); }
  else {
    if (!camStream) return;
    chunks = []; const m = getMime();
    recorder = new MediaRecorder(camStream, m ? { mimeType: m, videoBitsPerSecond: 2500000, audioBitsPerSecond: 128000 } : { videoBitsPerSecond: 2500000 });
    recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    recorder.onstop = () => {
      const um = recorder.mimeType || m || 'video/webm';
      const b2 = new Blob(chunks, { type: um });
      const ext = um.includes('mp4') ? 'mp4' : 'webm';
      const f = new File([b2], 'rec_' + Date.now() + '.' + ext, { type: b2.type });
      closeCam(); go('upload'); setFile(f);
    };
    recorder.start(); b.classList.add('recording'); camSec = 0;
    camTimer = setInterval(() => { camSec++; document.getElementById('camTimer').textContent = camSec + 's / 15s'; if (camSec >= 15) toggleRec(); }, 1000);
  }
}
async function publishVideo() {
  if (!pendingFile || !currentUser) return;
  const btn = document.getElementById('postBtn');
  btn.disabled = true; btn.textContent = 'Processing...';
  try {
    if (pendingFile.size > 10 * 1024 * 1024) { busy(true, 'Compressing HD video...'); pendingFile = await compress(pendingFile); }
    busy(true, 'Creating thumbnail...'); let thumbBlob = null; try { thumbBlob = await makeThumb(pendingFile); } catch(e) {}
    busy(true, 'Uploading HD video...');
    const ext = pendingFile.name.split('.').pop() || 'webm';
    const path = `${currentUser.id}/${Date.now()}.${ext}`;
    const { error: ue } = await sb.storage.from('videos').upload(path, pendingFile);
    if (ue) { busy(false); banner('Upload fail: ' + ue.message); btn.disabled = false; btn.textContent = 'Post'; return; }
    const { data: { publicUrl } } = sb.storage.from('videos').getPublicUrl(path);
    let thumbUrl = null;
    if (thumbBlob) {
      try {
        const tp = `${currentUser.id}/thumb_${Date.now()}.jpg`;
        const { error: te } = await sb.storage.from('videos').upload(tp, thumbBlob, { contentType: 'image/jpeg' });
        if (!te) thumbUrl = sb.storage.from('videos').getPublicUrl(tp).data.publicUrl;
      } catch(e) {}
    }
    const { error: de } = await sb.from('videos').insert({ user_id: currentUser.id, username: myUser(), caption: document.getElementById('captionInput').value.trim(), video_url: publicUrl, thumbnail_url: thumbUrl });
    if (de) { busy(false); banner('DB Error: ' + de.message); btn.disabled = false; btn.textContent = 'Post'; return; }
    busy(false); resetUpload(); hideBanner(); banner('Video uploaded! 🎉', false); go('feed');
  } catch (e) { busy(false); banner('Upload Error: ' + e.message); btn.disabled = false; btn.textContent = 'Post'; }
}

/* ================= MY PROFILE ================= */
function switchPTab(t) {
  profileTab = t;
  document.getElementById('ptabPosts').classList.toggle('active', t === 'posts');
  document.getElementById('ptabLiked').classList.toggle('active', t === 'liked');
  const s = document.getElementById('ptabSaved'); if (s) s.classList.toggle('active', t === 'saved');
  loadMyProfile();
}
async function loadMyProfile() {
  if (!currentUser || !sb) return;
  await ensureProfile();
  const un = myUser();
  document.getElementById('myAv').textContent = un[0].toUpperCase();
  document.getElementById('myName').textContent = currentProfile?.display_name || un;
  document.getElementById('myHandle').textContent = '@' + un;
  document.getElementById('myBio').textContent = currentProfile?.bio || '✨ Flickgram creator';
  const ab = document.getElementById('adminBtn');
  updateDrawerProfile();
if (ab) ab.style.display = currentProfile?.is_admin ? 'block' : 'none';
  const { data: myPosts } = await sb.from('videos').select('*').eq('username', un).order('created_at', { ascending: false });
  document.getElementById('myPosts').textContent = (myPosts || []).length;
  const { data: fol } = await sb.from('follows').select('id').eq('following_username', un);
  document.getElementById('myFollowers').textContent = (fol || []).length;
  const { data: fwing } = await sb.from('follows').select('id').eq('follower_id', currentUser.id);
  document.getElementById('myFollowing').textContent = (fwing || []).length;
  let list = profileTab === 'posts' ? (myPosts || []) : [];
  if (profileTab === 'liked') {
    const { data: lr } = await sb.from('likes').select('video_id').eq('user_id', currentUser.id);
    const ids = (lr || []).map(l => l.video_id);
    if (ids.length) { const { data: lv } = await sb.from('videos').select('*').in('id', ids); list = lv || []; }
  }
  if (profileTab === 'saved') {
    const { data: br } = await sb.from('bookmarks').select('video_id').eq('user_id', currentUser.id);
    const ids = (br || []).map(b => b.video_id);
    if (ids.length) { const { data: bv } = await sb.from('videos').select('*').in('id', ids); list = bv || []; }
  }
  const grid = document.getElementById('myGrid');
  grid.innerHTML = list.length
    ? list.map(v => `<div class="gitem" onclick="openFromExplore('${v.id}')">${thumbOrVideo(v)}</div>`).join('')
    : `<p style="grid-column:1/-1;color:#666;text-align:center;padding:36px;">${profileTab === 'posts' ? 'No posts yet' : profileTab === 'liked' ? 'No liked videos yet' : 'No saved videos yet'}</p>`;
}
function openEdit() {
  document.getElementById('editName').value = currentProfile?.display_name || myUser();
  document.getElementById('editUsername').value = myUser();
  document.getElementById('editBio').value = currentProfile?.bio || '';
  document.getElementById('editSheet').classList.add('active');
}
function closeEdit() { document.getElementById('editSheet').classList.remove('active'); }
async function saveEdit() {
  const newUn = document.getElementById('editUsername').value.trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
  if (newUn && newUn !== myUser()) {
    const { error } = await sb.rpc('change_my_username', { new_un: newUn });
    if (error) { banner('Username Error: ' + error.message); return; }
  }
  const { error } = await sb.from('profiles').update({
    display_name: document.getElementById('editName').value.trim() || myUser(),
    bio: document.getElementById('editBio').value.trim()
  }).eq('id', currentUser.id);
  if (error) { banner('Save Error: ' + error.message); return; }
  await ensureProfile(); closeEdit(); loadMyProfile();
}
async function deleteMyAccount() {
  if (!confirm('Pakka account delete karna hai? Aapki saari videos hamesha ke liye delete ho jayengi.')) return;
  if (!confirm('Ye action wapas nahi ho sakta. Confirm karein?')) return;
  busy(true, 'Deleting account...');
  try {
    try {
      const { data: files } = await sb.storage.from('videos').list(currentUser.id, { limit: 100 });
      if (files?.length) {
        await sb.storage.from('videos').remove(files.map(f => `${currentUser.id}/${f.name}`));
      }
    } catch(e) {}
    const { error } = await sb.rpc('delete_my_account');
    if (error) { busy(false); banner('Delete Error: ' + error.message); return; }
    await sb.auth.signOut().catch(()=>{});
    busy(false);
    location.href = location.origin + location.pathname;
  } catch(e) {
    busy(false); banner('Delete Error: ' + e.message);
  }
}
/* ================= ADMIN PANEL ================= */
async function loadAdmin() {
  if (!currentProfile?.is_admin) { banner('Admin access nahi hai'); return; }
  const box = document.getElementById('adminList');
  box.innerHTML = '<p style="color:#888;text-align:center;padding:20px;">Loading...</p>';
  try {
    const [reportsRes, hiddenRes] = await Promise.all([
      sb.from('reports').select('*').order('created_at', { ascending: false }),
      sb.from('videos').select('*').eq('hidden', true)
    ]);
    const reports = reportsRes.data || [];
    const hiddenVids = hiddenRes.data || [];
    const reportedMap = {};
    reports.forEach(r => {
      if (!r.video_id) return;
      if (!reportedMap[r.video_id]) reportedMap[r.video_id] = [];
      reportedMap[r.video_id].push(r.reason);
    });
    const allIds = new Set([...Object.keys(reportedMap), ...hiddenVids.map(v => v.id)]);
    if (!allIds.size) {
      box.innerHTML = '<p style="color:#666;text-align:center;padding:40px;">Koi report ya hidden video nahi hai 🎉</p>';
      return;
    }
    const { data: allVids } = await sb.from('videos').select('*').in('id', [...allIds]);
    const vmap = {};
    (allVids || []).forEach(v => vmap[v.id] = v);

    box.innerHTML = [...allIds].map(vid => {
      const v = vmap[vid];
      const reasons = reportedMap[vid] || [];
      const isHidden = v?.hidden;
      if (!v) return `<div class="admin-card"><div class="admin-info"><b>Video ID: ${vid}</b><div style="color:#888;font-size:12px">Video delete ho chuki hai</div></div></div>`;
      return `
        <div class="admin-card">
          <div class="admin-video-preview">${v.thumbnail_url ? `<img src="${v.thumbnail_url}"/>` : `<video src="${v.video_url}" muted playsinline preload="metadata"></video>`}</div>
          <div class="admin-info">
            <div class="admin-user">@${esc(v.username)} ${isHidden ? '<span style="color:#f55;font-size:11px">[HIDDEN]</span>' : ''}</div>
            <div class="admin-cap">${esc(v.caption || '(no caption)')}</div>
            <div class="admin-reports">🚩 ${reasons.length} reports${reasons.length ? ': ' + esc(reasons.join(', ')) : ''}</div>
            <div class="admin-actions">
              <button class="admin-btn danger" onclick="adminDeleteVideo('${v.id}', '${esc(v.video_url)}', '${esc(v.thumbnail_url || '')}')">Delete</button>
              <button class="admin-btn" onclick="adminDismiss('${v.id}')">Dismiss & Unhide</button>
            </div>
          </div>
        </div>
      `;
    }).join('');
  } catch(e) {
    box.innerHTML = '<p style="color:#f55;text-align:center;padding:20px;">Error: ' + esc(e.message) + '</p>';
  }
}

async function adminDeleteVideo(vid, videoUrl, thumbUrl) {
  if (!confirm('Ye video hamesha ke liye delete karein?')) return;
  busy(true, 'Deleting...');
  try {
    const m = '/storage/v1/object/public/videos/';
    const paths = [];
    if (videoUrl?.includes(m)) { const p = videoUrl.split(m)[1]; if (p) paths.push(p); }
    if (thumbUrl?.includes(m)) { const p = thumbUrl.split(m)[1]; if (p) paths.push(p); }
    if (paths.length) await sb.storage.from('videos').remove(paths);
    await sb.from('reports').delete().eq('video_id', vid);
    await sb.from('videos').delete().eq('id', vid);
    busy(false); banner('Video deleted', false); loadAdmin();
  } catch(e) { busy(false); banner('Delete Error: ' + e.message); }
}

async function adminDismiss(vid) {
  if (!confirm('Reports dismiss karein aur video wapas public karein?')) return;
  busy(true, 'Dismissing...');
  try {
    await sb.from('reports').delete().eq('video_id', vid);
    await sb.from('videos').update({ hidden: false }).eq('id', vid);
    busy(false); banner('Reports dismissed, video unhidden', false); loadAdmin();
  } catch(e) { busy(false); banner('Dismiss Error: ' + e.message); }
}
/* ================= SIDE DRAWER ================= */
function openDrawer() {
  updateDrawerProfile();
  document.getElementById('drawerOverlay').classList.add('show');
  document.getElementById('sideDrawer').classList.add('open');
}
function closeDrawer() {
  document.getElementById('drawerOverlay').classList.remove('show');
  document.getElementById('sideDrawer').classList.remove('open');
}
function updateDrawerProfile() {
  const un = myUser();
  const a = document.getElementById('drAvatar');
  const n = document.getElementById('drName');
  const h = document.getElementById('drHandle');
  const ab = document.getElementById('drAdminBtn');
  if (a) a.textContent = (un || 'U')[0].toUpperCase();
  if (n) n.textContent = currentProfile?.display_name || un;
  if (h) h.textContent = '@' + un;
  if (ab) ab.style.display = currentProfile?.is_admin ? 'flex' : 'none';
}
function openCreatorHub() {
  showBanner('🎬 Creator Hub & Monetization jald aa rahe hain!', false);
}
window.addEventListener('load', boot);
