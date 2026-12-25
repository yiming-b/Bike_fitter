// Computer side of the phone-camera link. Set-up messages use plain HTTP
// polling because some phone browsers refuse WebSockets on a self-made
// certificate. The video itself goes directly from phone to computer.
export async function openPhoneLink({ onStream, onLevel, onState }) {
  const s = await (await fetch('/api/phone-session', { method: 'POST' })).json();
  const url = `/signal/${s.token}/desk`;
  const send = (m) => fetch(url, { method: 'POST', body: JSON.stringify(m) });
  let pc = null, open = true, pending = [];
  const fresh = () => {
    pc?.close(); pending = [];
    pc = new RTCPeerConnection(); const me = pc;
    pc.onicecandidate = (e) => e.candidate && send({ ice: e.candidate });
    pc.ontrack = (e) => onStream(e.streams[0] || new MediaStream([e.track]));
    pc.ondatachannel = (e) => { e.channel.onmessage = (m) => { try { onLevel(JSON.parse(m.data)); } catch { /* ignore */ } }; };
    pc.onconnectionstatechange = () => me === pc && onState(pc.connectionState);
  };
  const handle = async (m) => {
    if (m.offer) {
      fresh();
      await pc.setRemoteDescription(m.offer);
      await pc.setLocalDescription(await pc.createAnswer());
      await send({ answer: pc.localDescription });
      for (const c of pending.splice(0)) await pc.addIceCandidate(c).catch(() => {});
    } else if (m.ice) {
      if (pc?.remoteDescription) await pc.addIceCandidate(m.ice).catch(() => {}); else pending.push(m.ice);
    } else if (m.hello) onState('phone-open');
  };
  (async () => {
    while (open) {
      try {
        const r = await fetch(url);
        if (r.status === 404) { onState('expired'); break; }
        for (const m of await r.json()) await handle(m);
      } catch { await new Promise((ok) => setTimeout(ok, 1500)); }
    }
  })();
  return { links: s.links, close() { open = false; pc?.close(); } };
}
