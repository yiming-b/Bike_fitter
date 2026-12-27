import { cameraLevel } from '/level.js';

const $ = (id) => document.getElementById(id), token = location.hash.slice(1);
const url = `/signal/${encodeURIComponent(token)}/phone`;
const say = (t) => { $('msg').textContent = t; };
const send = (m) => fetch(url, { method: 'POST', body: JSON.stringify(m) });
let pc = null, channel = null, stream = null, pending = [], polling = false, retry = 0;

async function poll() {
  if (polling) return;
  polling = true;
  for (;;) {
    try {
      const r = await fetch(url);
      if (r.status === 404) { say('This link has expired. Scan the new code on the computer.'); $('go').hidden = true; return; }
      if (r.status === 409) { polling = false; say('This page was opened again somewhere else. Use the newer one, or tap Reconnect.'); return; }
      for (const m of await r.json()) {
        if (m.answer) { await pc.setRemoteDescription(m.answer); for (const c of pending.splice(0)) await pc.addIceCandidate(c).catch(() => {}); }
        else if (m.ice) { if (pc?.remoteDescription) await pc.addIceCandidate(m.ice).catch(() => {}); else pending.push(m.ice); }
      }
    } catch { await new Promise((ok) => setTimeout(ok, 1500)); }
  }
}
async function connect() {
  pc?.close(); pending = [];
  pc = new RTCPeerConnection(); const me = pc;
  channel = pc.createDataChannel('level', { ordered: false, maxRetransmits: 0 });
  pc.onicecandidate = (e) => e.candidate && send({ ice: e.candidate });
  pc.onconnectionstatechange = () => {
    if (me !== pc) return;
    if (pc.connectionState === 'connected') { retry = 0; say('Connected. Keep this page open and the phone still.'); }
    if (pc.connectionState === 'failed') {
      if (retry++ < 3) { say('Reconnecting…'); connect(); } else say('The phone cannot reach the computer directly. Guest and campus Wi-Fi often block this: use a phone hotspot or home Wi-Fi.');
    }
  };
  const track = stream.getVideoTracks()[0];
  track.contentHint = 'detail';
  const sender = pc.addTrack(track, stream);
  const p = sender.getParameters();
  if (p.encodings?.length) { p.encodings[0].maxBitrate = 10_000_000; p.degradationPreference = 'maintain-resolution'; await sender.setParameters(p).catch(() => {}); }
  await pc.setLocalDescription(await pc.createOffer());
  await send({ offer: pc.localDescription });
}
async function openCamera(deviceId) {
  stream?.getTracks().forEach((t) => t.stop());
  stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: 'environment' } }), width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 60 } } });
  $('v').srcObject = stream; $('v').play().catch(() => {});
  const cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
  $('lens').replaceChildren(...cams.map((c, i) => new Option(c.label || `Camera ${i + 1}`, c.deviceId)));
  $('lens').value = stream.getVideoTracks()[0].getSettings().deviceId || ''; $('lens').hidden = cams.length < 2;
}
let last = 0;
function onTilt(e) {
  if (e.beta == null) return;
  const l = cameraLevel(e.beta, e.gamma), k = 4, lim = (x) => Math.max(-66, Math.min(66, x * k));
  $('level').hidden = false; $('level').className = Math.abs(l.pitch) <= 4 && Math.abs(l.roll) <= 3 ? 'ok' : '';
  $('dot').style.transform = `translate(${lim(l.roll)}px,${lim(-l.pitch)}px)`;
  if (channel?.readyState === 'open' && performance.now() - last > 200) { last = performance.now(); channel.send(JSON.stringify(l)); }
}
const stayAwake = () => navigator.wakeLock?.request('screen').catch(() => {});
$('go').onclick = async () => {
  if (!navigator.mediaDevices?.getUserMedia) return say('This browser cannot use the camera here. Open the link in Safari or Chrome.');
  const DO = window.DeviceOrientationEvent; // iPhones ask permission, and only inside a tap
  if (DO?.requestPermission) await DO.requestPermission().catch(() => {});
  addEventListener('deviceorientation', onTilt);
  try { say('Starting…'); await openCamera(); } catch (e) { return say(`Camera did not start (${e.name}${e.message ? `: ${e.message}` : ""}). Allow camera access and try again.`); }
  $('go').textContent = 'Reconnect'; $('go').className = ''; retry = 0; stayAwake(); poll();
  try { await connect(); } catch { say('Could not reach the computer. Is Bike Fitter still running?'); }
};
$('lens').onchange = async () => { try { await openCamera($('lens').value); await connect(); } catch (e) { say(e.message); } };
document.addEventListener('visibilitychange', () => { if (!document.hidden && stream) stayAwake(); });
if (token) send({ hello: 1 }).catch(() => {}); else { say('Open this page by scanning the code on the computer.'); $('go').hidden = true; }
