/* =====================================================
   FLICKGRAM — CHAT + VOICE/VIDEO CALL (WebRTC)
   ===================================================== */

(function () {
  // ---------- Inject CSS ----------
  const css = `
  .msg-inbox-btn{position:fixed;bottom:76px;right:12px;width:44px;height:44px;border-radius:50%;background:#ff0050;color:#fff;border:none;font-size:20px;z-index:120;box-shadow:0 4px 14px rgba(0,0,0,.5);cursor:pointer;display:flex;align-items:center;justify-content:center}
  .chat-screen{position:absolute;inset:0;background:#0a0a0a;display:none;flex-direction:column;z-index:320}
  .chat-screen.active{display:flex}
  .chat-top{height:52px;display:flex;align-items:center;gap:10px;padding:0 12px;background:#111;border-bottom:1px solid #222;flex-shrink:0}
  .chat-back{background:#1c1c1c;border:none;color:#fff;width:34px;height:34px;border-radius:50%;font-size:17px;cursor:pointer}
  .chat-title{font-weight:700;font-size:15px;flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .chat-top-btn{background:#1c1c1c;border:none;color:#fff;width:36px;height:36px;border-radius:50%;font-size:16px;cursor:pointer}
  .chat-list{flex:1;overflow-y:auto;padding:14px 12px;display:flex;flex-direction:column;gap:8px}
  .bubble{max-width:78%;padding:9px 12px;border-radius:16px;font-size:14px;line-height:1.35;word-break:break-word;position:relative}
  .bubble.me{align-self:flex-end;background:#ff0050;color:#fff;border-bottom-right-radius:4px}
  .bubble.them{align-self:flex-start;background:#1e1e24;color:#eee;border-bottom-left-radius:4px}
  .bubble .btime{display:block;font-size:10px;opacity:.7;margin-top:3px;text-align:right}
  .chat-input-row{display:flex;gap:8px;padding:10px 12px;border-top:1px solid #222;background:#111;flex-shrink:0}
  .chat-input-row input{flex:1;padding:11px 14px;border-radius:24px;border:1px solid #2a2a2a;background:#181818;color:#fff;outline:none;font-size:14px}
  .chat-input-row button{padding:0 18px;border:none;border-radius:24px;background:#ff0050;color:#fff;font-weight:700;cursor:pointer}

  /* Call Overlay */
  .call-overlay{position:fixed;inset:0;background:#000;z-index:900;display:none;flex-direction:column}
  .call-overlay.active{display:flex}
  .call-videos{flex:1;position:relative;display:flex;align-items:center;justify-content:center;overflow:hidden;background:#050505}
  .call-remote{width:100%;height:100%;object-fit:cover;background:#000}
  .call-local{position:absolute;bottom:16px;right:16px;width:110px;height:160px;border-radius:12px;object-fit:cover;border:2px solid #333;background:#000;z-index:5}
  .call-status{position:absolute;top:18px;left:0;right:0;text-align:center;font-size:14px;font-weight:600;color:#fff;text-shadow:0 2px 6px #000}
  .call-actions{height:96px;background:#0a0a0a;display:flex;align-items:center;justify-content:center;gap:18px}
  .cbtn-round{width:56px;height:56px;border-radius:50%;border:none;font-size:20px;color:#fff;background:#222;cursor:pointer;display:flex;align-items:center;justify-content:center}
  .cbtn-round.end{background:#dc2626;width:64px;height:64px}
  .incoming-call{position:fixed;inset:0;background:rgba(0,0,0,.85);z-index:950;display:none;align-items:center;justify-content:center}
  .incoming-call.active{display:flex}
  .incoming-box{width:88%;max-width:340px;background:#141414;border-radius:18px;padding:24px;text-align:center;border:1px solid #333}
  .incoming-box h3{margin:0 0 6px;font-size:18px}
  .incoming-box p{color:#aaa;font-size:13px;margin:0 0 20px}
  .incoming-btns{display:flex;gap:14px;justify-content:center}
  .incoming-btns button{width:64px;height:64px;border-radius:50%;border:none;font-size:24px;color:#fff;cursor:pointer}
  .incoming-btns .acc{background:#16a34a}
  .incoming-btns .dec{background:#dc2626}
  `;
  const st = document.createElement('style');
  st.textContent = css;
  document.head.appendChild(st);

  // ---------- State ----------
  let chatWith = null; // {id, username}
  let chatChannel = null;
  let callChannel = null;
  let pc = null, localStream = null, remoteStream = null;
  let callType = null; // 'voice' | 'video'
  let callRole = null; // 'caller' | 'receiver'
  let currentRoom = null;
  let targetUserId = null;

  // ---------- Helpers ----------
  function chatTime(ts) {
    const d = new Date(ts);
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  function ensureUI() {
    if (document.getElementById('chatScreen')) return;

    // Chat Screen
    const chat = document.createElement('div');
    chat.className = 'chat-screen';
    chat.id = 'chatScreen';
    chat.innerHTML = `
      <div class="chat-top">
        <button class="chat-back" onclick="closeChatScreen()">←</button>
        <div class="chat-title" id="chatTitle">Chat</div>
        <button class="chat-top-btn" onclick="startCallFromChat('voice')">📞</button>
        <button class="chat-top-btn" onclick="startCallFromChat('video')">📹</button>
      </div>
      <div class="chat-list" id="chatList"></div>
      <div class="chat-input-row">
        <input id="chatInput" placeholder="Message likhein..." onkeydown="if(event.key==='Enter')sendChatMsg()" />
        <button onclick="sendChatMsg()">Send</button>
      </div>
    `;
    document.querySelector('.app').appendChild(chat);

    // Call Overlay
    const call = document.createElement('div');
    call.className = 'call-overlay';
    call.id = 'callOverlay';
    call.innerHTML = `
      <div class="call-videos">
        <video id="callRemote" class="call-remote" autoplay playsinline></video>
        <video id="callLocal" class="call-local" autoplay playsinline muted></video>
        <div class="call-status" id="callStatus">Connecting...</div>
      </div>
      <div class="call-actions">
        <button class="cbtn-round" id="btnMute" onclick="toggleMuteCall()">🎙️</button>
        <button class="cbtn-round end" onclick="endCall()">📴</button>
      </div>
    `;
    document.body.appendChild(call);

    // Incoming Call Modal
    const inc = document.createElement('div');
    inc.className = 'incoming-call';
    inc.id = 'incomingCall';
    inc.innerHTML = `
      <div class="incoming-box">
        <h3 id="incCaller">@user</h3>
        <p id="incType">Incoming call...</p>
        <div class="incoming-btns">
          <button class="dec" onclick="declineIncoming()">📴</button>
          <button class="acc" onclick="acceptIncoming()">📞</button>
        </div>
      </div>
    `;
    document.body.appendChild(inc);
  }

  // ---------- Expose global functions ----------
  window.openChatWith = async function (username) {
    ensureUI();
    if (!sb || !currentUser) { banner('Login karein'); return; }

    const { data: prof } = await sb.from('profiles').select('*').eq('username', username).maybeSingle();
    if (!prof) { banner('User nahi mila'); return; }
    chatWith = { id: prof.id, username: prof.username };

    document.getElementById('chatTitle').textContent = '@' + prof.username;
    document.getElementById('chatScreen').classList.add('active');
    document.getElementById('chatList').innerHTML = '<p style="color:#777;text-align:center;">Loading messages...</p>';

    await loadMessages(prof.id);
    subscribeMessages(prof.id);
  };

  window.closeChatScreen = function () {
    const el = document.getElementById('chatScreen');
    if (el) el.classList.remove('active');
    if (chatChannel && sb) { sb.removeChannel(chatChannel); chatChannel = null; }
    chatWith = null;
  };

  async function loadMessages(otherId) {
    const { data, error } = await sb.from('messages')
      .select('*')
      .or(`and(sender_id.eq.${currentUser.id},receiver_id.eq.${otherId}),and(sender_id.eq.${otherId},receiver_id.eq.${currentUser.id})`)
      .order('created_at', { ascending: true });
    const list = document.getElementById('chatList');
    if (error) { list.innerHTML = '<p style="color:#f55">Error: ' + esc(error.message) + '</p>'; return; }
    renderMessages(data || []);
  }

  function renderMessages(msgs) {
    const list = document.getElementById('chatList');
    if (!msgs.length) {
      list.innerHTML = '<p style="color:#666;text-align:center;padding:30px;">Abhi koi message nahi. Pehla message bhejein!</p>';
      return;
    }
    list.innerHTML = msgs.map(m => {
      const me = m.sender_id === currentUser.id;
      return `<div class="bubble ${me ? 'me' : 'them'}">${esc(m.content)}<span class="btime">${chatTime(m.created_at)}</span></div>`;
    }).join('');
    list.scrollTop = list.scrollHeight;
  }

  function subscribeMessages(otherId) {
  if (chatChannel && sb) sb.removeChannel(chatChannel);

  chatChannel = sb.channel('chat_' + currentUser.id)
    .on('postgres_changes', {
      event: 'INSERT',
      schema: 'public',
      table: 'messages',
      filter: `receiver_id=eq.${currentUser.id}`
    }, payload => {
      if (chatWith) loadMessages(chatWith.id);
    })
    .on('postgres_changes', {
      event: 'INSERT',
      schema: 'public',
      table: 'messages',
      filter: `sender_id=eq.${currentUser.id}`
    }, payload => {
      if (chatWith) loadMessages(chatWith.id);
    })
    .subscribe((status, err) => {
      console.log('Chat channel status:', status, err);
    });
}

  window.sendChatMsg = async function () {
    const inp = document.getElementById('chatInput');
    const txt = inp.value.trim();
    if (!txt || !chatWith) return;
    inp.value = '';
    const { error } = await sb.from('messages').insert({
      sender_id: currentUser.id,
      receiver_id: chatWith.id,
      content: txt
    });
    if (error) { banner('Message Error: ' + error.message); return; }
    await loadMessages(chatWith.id);
  };

  // ---------- WEBRTC CALLS ----------
  const ICE_SERVERS = {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'turn:openrelay.metered.ca:80', username: 'openrelayproject', credential: 'openrelayproject' },
      { urls: 'turn:openrelay.metered.ca:443', username: 'openrelayproject', credential: 'openrelayproject' }
    ]
  };

  window.startCallFromChat = function (type) {
    if (!chatWith) { banner('Pehle chat kholein'); return; }
    startCall(chatWith.id, chatWith.username, type, 'caller');
  };

  async function startCall(targetId, targetUsername, type, role) {
    ensureUI();
    targetUserId = targetId;
    callType = type;
    callRole = role;
    currentRoom = 'room_' + Date.now() + '_' + Math.floor(Math.random() * 9999);

    document.getElementById('callStatus').textContent = role === 'caller' ? 'Calling @' + targetUsername + '...' : 'Connecting...';
    document.getElementById('callOverlay').classList.add('active');
    document.getElementById('callLocal').style.display = type === 'video' ? 'block' : 'none';
    document.getElementById('callRemote').style.display = type === 'video' ? 'block' : 'none';

    try {
      localStream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: type === 'video' ? { facingMode: 'user' } : false
      });
      document.getElementById('callLocal').srcObject = localStream;
    } catch (e) {
      banner('Mic/Camera permission nahi mili');
      endCall();
      return;
    }

    createPeerConnection(targetId);
    subscribeCallSignals(targetId);

    if (role === 'caller') {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await sendSignal('offer', offer, targetId);
    }
  }

  function createPeerConnection(targetId) {
    if (pc) { try { pc.close(); } catch(e){} }
    pc = new RTCPeerConnection(ICE_SERVERS);
    remoteStream = new MediaStream();
    document.getElementById('callRemote').srcObject = remoteStream;

    if (localStream) {
      localStream.getTracks().forEach(t => pc.addTrack(t, localStream));
    }

    pc.ontrack = ev => {
      ev.streams[0].getTracks().forEach(t => remoteStream.addTrack(t));
      document.getElementById('callStatus').textContent = 'Connected';
    };

    pc.onicecandidate = ev => {
      if (ev.candidate) sendSignal('ice', ev.candidate, targetId);
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        document.getElementById('callStatus').textContent = 'Connected';
      } else if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') {
        endCall();
      }
    };
  }

  let callSub = null;
  function subscribeCallSignals(targetId) {
    if (callSub && sb) { sb.removeChannel(callSub); callSub = null; }
    callSub = sb.channel('call_' + currentRoom)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'call_signals' }, async payload => {
        const sig = payload.new;
        if (sig.receiver_id !== currentUser.id && sig.sender_id !== currentUser.id) return;
        if (sig.room !== currentRoom) return;

        try {
          if (sig.type === 'offer') {
            await pc.setRemoteDescription(new RTCSessionDescription(sig.data));
            const ans = await pc.createAnswer();
            await pc.setLocalDescription(ans);
            await sendSignal('answer', ans, targetId);
          } else if (sig.type === 'answer') {
            await pc.setRemoteDescription(new RTCSessionDescription(sig.data));
          } else if (sig.type === 'ice') {
            await pc.addIceCandidate(new RTCIceCandidate(sig.data));
          } else if (sig.type === 'end') {
            endCall(false);
          }
        } catch (e) { console.warn('Signal err', e); }
      })
      .subscribe();
  }

  async function sendSignal(type, data, receiverId) {
    await sb.from('call_signals').insert({
      room: currentRoom,
      type,
      data,
      sender_id: currentUser.id,
      receiver_id: receiverId
    });
  }

  // Incoming call listener (always active when logged in)
  let incomingChannel = null;
  function listenIncoming() {
    if (!sb || !currentUser) return;
    if (incomingChannel) sb.removeChannel(incomingChannel);
    incomingChannel = sb.channel('incoming_' + currentUser.id)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'call_signals' }, async payload => {
        const sig = payload.new;
        if (sig.type !== 'offer' || sig.receiver_id !== currentUser.id) return;
        if (document.getElementById('callOverlay').classList.contains('active')) return;

        // Fetch caller username
        const { data: p } = await sb.from('profiles').select('username').eq('id', sig.sender_id).maybeSingle();
        currentRoom = sig.room;
        targetUserId = sig.sender_id;
        callRole = 'receiver';
        callType = sig.data?.sdp?.includes('m=video') ? 'video' : 'voice';
        window._pendingOffer = sig.data;

        document.getElementById('incCaller').textContent = '@' + (p?.username || 'user');
        document.getElementById('incType').textContent = callType === 'video' ? 'Incoming Video Call...' : 'Incoming Voice Call...';
        document.getElementById('incomingCall').classList.add('active');
      })
      .subscribe();
  }

  window.acceptIncoming = async function () {
    document.getElementById('incomingCall').classList.remove('active');
    ensureUI();
    const offer = window._pendingOffer;
    window._pendingOffer = null;
    if (!offer) return;

    document.getElementById('callStatus').textContent = 'Connecting...';
    document.getElementById('callOverlay').classList.add('active');
    document.getElementById('callLocal').style.display = callType === 'video' ? 'block' : 'none';
    document.getElementById('callRemote').style.display = callType === 'video' ? 'block' : 'none';

    try {
      localStream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: callType === 'video' ? { facingMode: 'user' } : false
      });
      document.getElementById('callLocal').srcObject = localStream;
    } catch (e) {
      banner('Mic/Camera permission nahi mili');
      endCall();
      return;
    }

    createPeerConnection(targetUserId);
    subscribeCallSignals(targetUserId);

    await pc.setRemoteDescription(new RTCSessionDescription(offer));
    const ans = await pc.createAnswer();
    await pc.setLocalDescription(ans);
    await sendSignal('answer', ans, targetUserId);
  };

  window.declineIncoming = async function () {
    document.getElementById('incomingCall').classList.remove('active');
    if (currentRoom && targetUserId) {
      await sendSignal('end', { reason: 'declined' }, targetUserId);
    }
    window._pendingOffer = null;
  };

  window.toggleMuteCall = function () {
    if (!localStream) return;
    const audio = localStream.getAudioTracks()[0];
    if (audio) {
      audio.enabled = !audio.enabled;
      document.getElementById('btnMute').textContent = audio.enabled ? '🎙️' : '🔇';
    }
  };

  window.endCall = async function (sendEnd = true) {
    try {
      if (sendEnd && targetUserId && currentRoom) await sendSignal('end', { reason: 'hangup' }, targetUserId);
    } catch(e) {}
    document.getElementById('callOverlay').classList.remove('active');
    document.getElementById('incomingCall').classList.remove('active');
    if (pc) { try { pc.close(); } catch(e){} pc = null; }
    if (localStream) { localStream.getTracks().forEach(t => t.stop()); localStream = null; }
    if (callSub && sb) { sb.removeChannel(callSub); callSub = null; }
    currentRoom = null; targetUserId = null; callType = null; callRole = null;
  };

  // Add buttons on Other Profile and Drawer when DOM ready
  function injectProfileButtons() {
    const pa = document.querySelector('#otherProfile .pactions');
    if (pa && !document.getElementById('opMsgBtn')) {
      pa.innerHTML = `
        <button id="opFollowBtn" onclick="toggleFollowOther()">Follow</button>
        <button id="opMsgBtn" onclick="openChatWith(otherUser)">💬 Message</button>
        <button id="opBlockBtn" onclick="toggleBlockOther()">Block</button>
      `;
    }
  }

  // Watch for screen changes / login to init realtime
  setInterval(() => {
  injectProfileButtons();
  if (typeof currentUser !== 'undefined' && currentUser && typeof sb !== 'undefined' && sb && !incomingChannel) {
    listenIncoming();
  }
}, 2000);

})();
