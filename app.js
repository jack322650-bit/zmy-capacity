// 竹夢園 入場AI檢測系統 — 主程式
import * as A from './analysis.js';

const MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';
const $ = s => document.querySelector(s);
const app = $('#app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const fmtDate = ts => { const d = new Date(ts); const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };
const LV = i => i == null ? '<span class="lv lvx">未評</span>' : `<span class="lv lv${i}">${A.LEVELS[i]}</span>`;

// ================= 儲存（IndexedDB） =================
const DB = {
  db: null,
  open() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('zmy-capacity', 1);
      r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('kv'); d.createObjectStore('persons', { keyPath: 'id' }); d.createObjectStore('sessions', { keyPath: 'id' }); d.createObjectStore('blobs'); };
      r.onsuccess = () => { this.db = r.result; res(); };
      r.onerror = () => rej(r.error);
    });
  },
  tx(store, mode, fn) {
    return new Promise((res, rej) => {
      const t = this.db.transaction(store, mode), s = t.objectStore(store); let out;
      const q = fn(s); if (q) q.onsuccess = () => { out = q.result; };
      t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
    });
  },
  get(store, key) { return this.tx(store, 'readonly', s => s.get(key)); },
  put(store, val, key) { return this.tx(store, 'readwrite', s => key === undefined ? s.put(val) : s.put(val, key)); },
  del(store, key) { return this.tx(store, 'readwrite', s => s.delete(key)); },
  all(store) { return this.tx(store, 'readonly', s => s.getAll()); },
  keys(store) { return this.tx(store, 'readonly', s => s.getAllKeys()); },
};
async function kv(key, fallback) { const v = await DB.get('kv', key); return v === undefined ? fallback : v; }
const setKv = (key, v) => DB.put('kv', v, key);

let CFG = { ...A.DEFAULTS };
async function loadCfg() { CFG = { ...A.DEFAULTS, ...(await kv('settings', {})) }; }

// ================= 密碼 =================
let unlockedUntil = 0;
function modal(html) { const m = document.createElement('div'); m.className = 'modal'; m.innerHTML = `<div class="card">${html}</div>`; document.body.appendChild(m); return m; }
async function askPwd(reason = '此操作需要管理密碼') {
  if (Date.now() < unlockedUntil) { unlockedUntil = Date.now() + 10 * 60e3; return true; }
  const pwd = await kv('pwd', '000000');
  return new Promise(res => {
    const m = modal(`<h2>輸入管理密碼</h2><p class="mute">${esc(reason)}</p><input id="pw" class="pin" type="password" inputmode="numeric" autocomplete="off" maxlength="12"><p id="pwErr" class="mute" style="color:var(--poor)"></p><div class="row"><button class="ghost" id="pwNo">取消</button><button id="pwOk">確定</button></div>`);
    const inp = m.querySelector('#pw'); setTimeout(() => inp.focus(), 50);
    const ok = () => { if (inp.value === pwd) { unlockedUntil = Date.now() + 10 * 60e3; m.remove(); res(true); } else { m.querySelector('#pwErr').textContent = '密碼錯誤'; inp.value = ''; } };
    m.querySelector('#pwOk').onclick = ok; inp.onkeydown = e => { if (e.key === 'Enter') ok(); };
    m.querySelector('#pwNo').onclick = () => { m.remove(); res(false); };
  });
}
function confirmBox(text, yes = '確定', no = '取消') {
  return new Promise(res => {
    const m = modal(`<p style="font-size:19px">${esc(text)}</p><div class="row"><button class="ghost" id="cNo">${esc(no)}</button><button id="cYes">${esc(yes)}</button></div>`);
    m.querySelector('#cYes').onclick = () => { m.remove(); res(true); };
    m.querySelector('#cNo').onclick = () => { m.remove(); res(false); };
  });
}
function choose(title, options) {
  return new Promise(res => {
    const m = modal(`<h2>${esc(title)}</h2>${options.map((o, i) => `<button class="ghost" style="width:100%;margin:5px 0" data-i="${i}">${esc(o)}</button>`).join('')}<button class="plain" id="chNo" style="width:100%">取消</button>`);
    m.querySelectorAll('[data-i]').forEach(b => b.onclick = () => { m.remove(); res(options[+b.dataset.i]); });
    m.querySelector('#chNo').onclick = () => { m.remove(); res(null); };
  });
}
function toast(text, ms = 2200) { const m = modal(`<p style="font-size:19px;margin:0;text-align:center">${esc(text)}</p>`); setTimeout(() => m.remove(), ms); }

// ================= 聲音與語音 =================
let actx = null;
function audioInit() { try { actx ??= new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === 'suspended') actx.resume(); } catch { } try { speechSynthesis.speak(new SpeechSynthesisUtterance('')); } catch { } }
function tone(freq, dur, when = 0, vol = 0.25) {
  if (!actx) return; const o = actx.createOscillator(), g = actx.createGain(); o.frequency.value = freq; o.connect(g); g.connect(actx.destination);
  const t = actx.currentTime + when; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.02); g.gain.setValueAtTime(vol, t + dur - 0.03); g.gain.linearRampToValueAtTime(0, t + dur); o.start(t); o.stop(t + dur);
}
const beep = (f = 880, d = 0.15) => tone(f, d);
function ring() { for (let k = 0; k < 3; k++) for (let i = 0; i < 10; i++) { tone(440, 0.05, k * 1.2 + i * 0.08, 0.3); tone(480, 0.05, k * 1.2 + i * 0.08 + 0.04, 0.3); } }
let zhVoice = null;
function speak(text, rate = 1) {
  try {
    if (!zhVoice) zhVoice = speechSynthesis.getVoices().find(v => /zh[-_]TW/i.test(v.lang)) || speechSynthesis.getVoices().find(v => /^zh/i.test(v.lang)) || null;
    const u = new SpeechSynthesisUtterance(text); u.lang = 'zh-TW'; if (zhVoice) u.voice = zhVoice; u.rate = rate; speechSynthesis.cancel(); speechSynthesis.speak(u);
    return new Promise(r => { u.onend = r; u.onerror = r; setTimeout(r, 400 + text.length * 260 / rate); });
  } catch { return Promise.resolve(); }
}

// ================= 鏡頭與姿勢模型 =================
const Cam = {
  stream: null, video: $('#cam'),
  async start() {
    if (this.stream && this.stream.active) return;
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('此瀏覽器無法使用鏡頭（請用 Safari 並以 https 網址開啟）');
    this.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } }, audio: false });
    this.video.srcObject = this.stream; await this.video.play().catch(() => { });
    for (let i = 0; i < 50 && !this.video.videoWidth; i++) await sleep(100);
    fitFrame();
  },
  stop() { this.stream?.getTracks().forEach(t => t.stop()); this.stream = null; },
  get W() { return this.video.videoWidth || 1280; }, get H() { return this.video.videoHeight || 720; },
};
function fitFrame() {
  const v = $('#view'), f = $('#frame'), ar = Cam.W / Cam.H;
  const w = v.clientWidth, h = v.clientHeight; let fw = w, fh = w / ar; if (fh > h) { fh = h; fw = h * ar; }
  f.style.width = fw + 'px'; f.style.height = fh + 'px';
  const c = $('#ov'); c.width = Math.round(fw * devicePixelRatio); c.height = Math.round(fh * devicePixelRatio);
}
addEventListener('resize', () => { if ($('#stage').classList.contains('on')) fitFrame(); });

const Pose = {
  lm: null, loading: null,
  async init(onMsg = () => { }) {
    if (this.lm) return; if (this.loading) return this.loading;
    this.loading = (async () => {
      onMsg('載入姿勢模型…');
      const CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
      const vision = await import(CDN + '/vision_bundle.mjs');
      const fs = await vision.FilesetResolver.forVisionTasks(CDN + '/wasm');
      let buf = await DB.get('blobs', 'model:pose_lite');
      if (!buf) {
        onMsg('第一次使用：下載姿勢模型（約 5 MB）…');
        const r = await fetch(MODEL_URL); if (!r.ok) throw new Error('模型下載失敗，請確認網路');
        buf = await r.arrayBuffer(); await DB.put('blobs', buf, 'model:pose_lite');
      }
      const opts = d => ({ baseOptions: { modelAssetBuffer: new Uint8Array(buf), delegate: d }, runningMode: 'VIDEO', numPoses: 1, minPoseDetectionConfidence: 0.5, minTrackingConfidence: 0.5 });
      try { this.lm = await vision.PoseLandmarker.createFromOptions(fs, opts('GPU')); }
      catch { this.lm = await vision.PoseLandmarker.createFromOptions(fs, opts('CPU')); }
    })();
    try { await this.loading; } finally { this.loading = null; }
  },
  last: 0,
  detect(video) { let ts = performance.now(); if (ts <= this.last) ts = this.last + 1; this.last = ts; return this.lm.detectForVideo(video, ts); },
};

// 小畫布：色標追蹤；大畫布：紙屑計數
const small = document.createElement('canvas'), sctx = small.getContext('2d', { willReadFrequently: true });
const big = document.createElement('canvas'), bctx = big.getContext('2d', { willReadFrequently: true });
function grabSmall() { const w = 320, h = Math.round(320 * Cam.H / Cam.W); small.width = w; small.height = h; sctx.drawImage(Cam.video, 0, 0, w, h); return { data: sctx.getImageData(0, 0, w, h).data, w, h }; }
function grabGray() {
  const w = Cam.W, h = Cam.H; big.width = w; big.height = h; bctx.drawImage(Cam.video, 0, 0, w, h);
  const d = bctx.getImageData(0, 0, w, h).data, g = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = (d[j] * 77 + d[j + 1] * 150 + d[j + 2] * 29) >> 8;
  return { g, w, h };
}

// ================= 疊圖 =================
const BONES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28]];
function drawOverlay(ctx, cw, ch, lm, opts = {}) {
  ctx.clearRect(0, 0, cw, ch);
  const z = opts.zone;
  if (z) { ctx.strokeStyle = '#ffd23f'; ctx.lineWidth = 3 * devicePixelRatio; ctx.beginPath(); z.corners.forEach((p, i) => i ? ctx.lineTo(p.x * cw, p.y * ch) : ctx.moveTo(p.x * cw, p.y * ch)); ctx.closePath(); ctx.stroke(); }
  if (opts.boxes) for (const b of opts.boxes) { ctx.strokeStyle = b.color || '#ffd23f'; ctx.lineWidth = 4 * devicePixelRatio; ctx.setLineDash([12 * devicePixelRatio, 8 * devicePixelRatio]); ctx.strokeRect(b.x0 * cw, b.y0 * ch, (b.x1 - b.x0) * cw, (b.y1 - b.y0) * ch); ctx.setLineDash([]); }
  if (opts.taps) { ctx.fillStyle = '#ffd23f'; opts.taps.forEach(p => { ctx.beginPath(); ctx.arc(p.x * cw, p.y * ch, 9 * devicePixelRatio, 0, 7); ctx.fill(); }); }
  if (lm) {
    ctx.strokeStyle = opts.ok === false ? '#ff6b57' : '#3ee0a8'; ctx.lineWidth = 4 * devicePixelRatio; ctx.lineCap = 'round';
    for (const [a, b] of BONES) { if (!lm[a] || !lm[b]) continue; ctx.beginPath(); ctx.moveTo(lm[a].x * cw, lm[a].y * ch); ctx.lineTo(lm[b].x * cw, lm[b].y * ch); ctx.stroke(); }
    ctx.fillStyle = '#fff'; for (const i of A.KEEP) { const p = lm[i]; if (!p) continue; ctx.beginPath(); ctx.arc(p.x * cw, p.y * ch, 4 * devicePixelRatio, 0, 7); ctx.fill(); }
  }
  if (opts.marks) for (const m of opts.marks) { if (!m.p) continue; ctx.strokeStyle = m.color || '#ff3bd4'; ctx.lineWidth = 3 * devicePixelRatio; ctx.strokeRect(m.p.x0 * cw, m.p.y0 * ch, (m.p.x1 - m.p.x0) * cw, (m.p.y1 - m.p.y0) * ch); }
  if (opts.path && opts.path.length > 1) { ctx.strokeStyle = '#4fc3ff'; ctx.lineWidth = 3 * devicePixelRatio; ctx.beginPath(); opts.path.forEach((p, i) => i ? ctx.lineTo(p.x * cw, p.y * ch) : ctx.moveTo(p.x * cw, p.y * ch)); ctx.stroke(); }
}

// ================= 舞台（全螢幕鏡頭畫面） =================
const Stage = {
  show(title) { $('#stage').classList.add('on'); $('#stage').classList.remove('hidefeed'); $('#map').style.display = 'none'; $('#big').style.display = 'none'; $('#hudTitle').textContent = title; $('#hudInfo').textContent = ''; $('#msg').textContent = ''; $('#msg').style.display = 'none'; $('#count').textContent = ''; $('#hudBot').innerHTML = ''; requestAnimationFrame(fitFrame); },
  hide() { $('#stage').classList.remove('on'); this.stopLoop(); },
  msg(t) { const m = $('#msg'); m.textContent = t || ''; m.style.display = t ? 'block' : 'none'; },
  info(t) { $('#hudInfo').textContent = t; },
  buttons(list) { const b = $('#hudBot'); b.innerHTML = ''; for (const [label, fn, cls] of list) { const e = document.createElement('button'); e.textContent = label; if (cls) e.className = cls; e.onclick = fn; b.appendChild(e); } },
  running: false, handler: null, lastT: 0, fpsN: 0, fpsT: 0, fps: 0,
  startLoop(handler) {
    this.handler = handler; if (this.running) return; this.running = true;
    const tick = () => {
      if (!this.running) return; requestAnimationFrame(tick);
      const now = performance.now(); if (now - this.lastT < 1000 / 15 || Cam.video.readyState < 2 || !Pose.lm) return; this.lastT = now;
      let res; try { res = Pose.detect(Cam.video); } catch (e) { console.warn(e); return; }
      this.fpsN++; if (now - this.fpsT > 1000) { this.fps = this.fpsN * 1000 / (now - this.fpsT); this.fpsN = 0; this.fpsT = now; $('#fps').textContent = `${this.fps.toFixed(0)} fps`; }
      this.handler?.(now, res.landmarks?.[0] || null, res.worldLandmarks?.[0] || null);
    };
    requestAnimationFrame(tick);
  },
  stopLoop() { this.running = false; this.handler = null; },
};
const ov = $('#ov'), octx = ov.getContext('2d');
function frameTap(handler) { // 點擊座標換算為原始影像座標（畫面是鏡像）
  const f = $('#frame');
  const fn = e => { const r = f.getBoundingClientRect(); const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height; handler({ x: f.classList.contains('nomirror') ? x : 1 - x, y }); };
  f.addEventListener('click', fn); return () => f.removeEventListener('click', fn);
}

// ================= 錄影 =================
function pickMime() { for (const m of ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm']) if (window.MediaRecorder?.isTypeSupported?.(m)) return m; return ''; }
class Rec {
  constructor(stream) { this.chunks = []; const mime = pickMime(); this.mime = mime || 'video/mp4'; this.r = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 2_500_000 } : undefined); this.r.ondataavailable = e => { if (e.data?.size) this.chunks.push(e.data); }; }
  start() { this.r.start(1000); this.t0 = performance.now(); }
  stop() { return new Promise(res => { if (this.r.state === 'inactive') return res(new Blob(this.chunks, { type: this.mime })); this.r.onstop = () => res(new Blob(this.chunks, { type: this.mime })); this.r.stop(); }); }
}

// ================= 檢測項目定義 =================
const MARK = { dustpan: '畚箕', broom: '掃把頭色標', mopTop: '拖把柄上方色標', mopBottom: '拖把柄下方色標', mopHead: '拖把頭', bucket: '好神拖水桶' };
const MCOLOR = { dustpan: '#7CFC00', broom: '#ff3bd4', mopTop: '#ff9f1c', mopBottom: '#4fc3ff', mopHead: '#ffffff', bucket: '#b388ff' };
const TESTS = {
  attB: { name: '專注力小測驗', kind: 'screen', steps: ['畫面會一張一張出現垃圾圖片', '看到「寶特瓶」就馬上點畫面', '其他垃圾不要點'] },
  squat: { name: '蹲下起立 8 次', kind: 'cam', group: '體能', steps: ['站在腳印上，面向鏡頭', '雙手放鬆，完全蹲下到底', '再站直，算一次', '連續做 8 次'] },
  lift: { name: '雙手提重 8 公斤', kind: 'cam', group: '體能', steps: ['垃圾袋放在腳前的標記上', '蹲下，雙手提起袋子', '站直，原地站好不要動', '聽到結束再蹲下放回'] },
  arms: { name: '手臂貼緊耳朵', kind: 'cam', group: '體能', steps: ['站在腳印上，面向鏡頭', '雙手往上舉高，手臂貼緊耳朵', '手肘伸直，維持不動', '聽到結束再放下'] },
  sweepPose: { name: '單手掃把＋畚箕姿勢', kind: 'cam', group: '掃地', markers: ['dustpan'], steps: ['一手拿掃把、一手拿畚箕', '畚箕貼地', '蹲低身體做掃進畚箕的動作'] },
  sweepTwo: { name: '雙手掃把動作', kind: 'cam', group: '掃地', markers: ['broom'], steps: ['雙手握住掃把', '朝同一個方向往前推掃', '收回時掃把稍微抬起'] },
  sweepPath: { name: '掃地範圍', kind: 'cam', group: '掃地', zone: true, markers: ['broom'], manualEnd: true, interrupt: true, steps: ['在黃色膠帶框內掃地', '一排一排掃，每排要有重疊', '框內每個地方都要掃到', '掃完停下來，系統會自動結束'] },
  wash: { name: '好神拖清洗脫水', kind: 'cam', group: '好神拖', markers: ['mopTop', 'mopBottom'], body: false, steps: ['把好神拖水桶放到畫面上的黃色框', '拖把放進脫水籃', '先把拖把扶直，和水桶垂直', '再慢慢往下壓，重複 5 次'] },
  mopHands: { name: '好神拖拖地雙手動作', kind: 'cam', group: '好神拖', markers: ['mopTop', 'mopHead'], steps: ['雙手握住拖把柄', '左右推拉拖地'] },
  mopPath: { name: '拖地範圍', kind: 'cam', group: '好神拖', zone: true, markers: ['mopHead'], manualEnd: true, interrupt: true, steps: ['在黃色膠帶框內拖地', '拖把貼地，一排一排拖，每排要有重疊', '框內每個地方都要拖到', '拖完停下來，系統會自動結束'] },
};
const ORDER = ['pre', 'attB', 'squat', 'lift', 'arms', 'sweepPose', 'sweepTwo', 'sweepPath', 'wash', 'mopHands', 'mopPath', 'post'];
const TEST_IDS = Object.keys(TESTS);
function durOf(id) { return { lift: CFG.liftHoldSec, arms: CFG.armsHoldSec, sweepPose: CFG.sweepPoseSec, sweepTwo: CFG.sweepTwoSec, mopHands: CFG.mopHandsSec }[id]; }
function stepsFor(id) { const s = [...TESTS[id].steps]; if (id === 'lift') s[2] = `站直，原地站好 ${CFG.liftHoldSec} 秒`; if (id === 'arms') s[2] = `手肘伸直，維持 ${CFG.armsHoldSec} 秒`; return s; }

// ================= 場地 =================
async function getSites() { return kv('sites', []); }
async function currentSite() { const sites = await getSites(); const id = await kv('siteId', null); return sites.find(s => s.id === id) || sites[0] || null; }

// ================= 首頁 =================
let S = null; // 目前的檢測流程狀態
async function home() {
  Stage.hide(); document.body.classList.remove('friendly'); S = null;
  try { navigator.wakeLockSentinel?.release?.(); } catch { }
  const site = await currentSite();
  app.innerHTML = `<div class="wrap">
    <div class="top"><div><h1>竹夢園 入場AI檢測</h1><div class="mute">場地：${site ? esc(site.name) : '尚未設定（請到後台做場地校正）'}</div></div>
    <button class="ghost" id="toAdmin">後台</button></div>
    <h2>請選擇版本</h2>
    <div class="ver"><button id="vG">一般版<small>正常速度說明</small></button><button id="vF" style="background:#2f6f8f">友善版<small>慢速示範、語音一步一步</small></button></div>
    <div class="card row"><button class="ghost" id="toReview">檢視檢測結果</button></div>
    <p class="mute">檢測影片與資料只存在這台裝置上。</p></div>`;
  $('#vG').onclick = () => { audioInit(); pickPerson('general'); };
  $('#vF').onclick = () => { audioInit(); pickPerson('friendly'); };
  $('#toAdmin').onclick = async () => { if (await askPwd('進入後台')) admin(); };
  $('#toReview').onclick = () => review();
}

async function pickPerson(version) {
  const fr = version === 'friendly';
  document.body.classList.toggle('friendly', fr);
  const recent = fr ? (await DB.all('persons')).filter(p => p.version === 'friendly').sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0)).slice(0, 12) : [];
  app.innerHTML = `<div class="wrap"><div class="top"><h1>${fr ? '友善版' : '一般版'}</h1><button class="plain" id="back">返回</button></div>
    ${fr ? `<div class="card"><label style="font-size:22px;font-weight:700">姓名<input id="nm" autocomplete="off" style="font-size:28px;margin-top:6px"></label>
      ${recent.length ? `<p class="mute" style="margin:10px 0 0">之前測過（點一下帶入）</p><div class="chips">${recent.map(p => `<button class="ghost" data-id="${esc(p.id)}">${esc(p.name)}</button>`).join('')}</div>` : ''}</div>` : ''}
    <div class="card"><label style="font-size:22px;font-weight:700">年齡<input id="age" class="agebox" type="number" inputmode="numeric" min="10" max="99" placeholder="例如 35" style="margin-top:6px"></label></div>
    <p id="err" style="color:var(--poor);font-size:19px;min-height:28px"></p>
    <div class="row"><button class="big" id="go">開始檢測</button></div></div>`;
  $('#back').onclick = home;
  app.querySelectorAll('input').forEach(i => i.oninput = () => { $('#err').textContent = ''; });
  app.querySelectorAll('[data-id]').forEach(b => b.onclick = () => { const p = recent.find(x => x.id === b.dataset.id); $('#nm').value = p.name; if (p.age) $('#age').value = p.age; });
  $('#go').onclick = async () => {
    const age = Number($('#age').value);
    const name = fr ? $('#nm').value.trim() : '';
    if (fr && !name) return $('#err').textContent = '請輸入姓名';
    if (!Number.isInteger(age) || age < 10 || age > 99) return $('#err').textContent = '請輸入正確年齡（10～99）';
    let person;
    if (fr) {
      person = (await DB.all('persons')).find(p => p.version === 'friendly' && p.name === name) || { id: uid(), name, version: 'friendly', photo: null };
      person.age = age; person.lastAt = Date.now(); await DB.put('persons', person);
    } else person = { id: 'g-' + uid(), name: '一般受測者', version: 'general', age };
    startSession(person, version, age);
  };
}
async function startSession(person, version, age) {
  const site = await currentSite();
  if (!site) { toast('請先到後台完成場地校正'); return home(); }
  try { navigator.wakeLockSentinel = await navigator.wakeLock?.request('screen'); } catch { }
  const sess = { id: uid(), personId: person.id, personName: person.name, age, version, siteId: site.id, siteName: site.name, startedAt: Date.now(), practice: false, items: {}, cfg: { ...CFG } };
  await DB.put('sessions', sess);
  S = { sess, person, site, version, idx: 0 };
  next();
}
const friendly = () => S?.version === 'friendly';
async function save() { await DB.put('sessions', S.sess); }
async function next() {
  const id = ORDER[S.idx];
  if (!id) return finish();
  if (id === 'pre') return selfPre();
  if (id === 'post') return selfPost();
  return intro(id);
}
function advance() { S.idx++; next(); }

// ================= 自評 =================
const REGIONS = [['neck', '脖子', 'M140 72h40v22h-40z'], ['lsh', '左肩', 'M96 96h44v30h-44z'], ['rsh', '右肩', 'M180 96h44v30h-44z'], ['back', '背／腰', 'M128 130h64v74h-64z'], ['lhand', '左手腕', 'M66 200h34v40h-34z'], ['rhand', '右手腕', 'M220 200h34v40h-34z'], ['lknee', '左膝', 'M124 290h32v34h-32z'], ['rknee', '右膝', 'M164 290h32v34h-32z'], ['lank', '左腳踝', 'M124 370h32v30h-32z'], ['rank', '右腳踝', 'M164 370h32v30h-32z']];
function bodySvg(sel) {
  return `<svg viewBox="0 0 320 420"><circle cx="160" cy="40" r="28" fill="#e8efec" stroke="#9fb5ae" stroke-width="2"/><path d="M110 96h100l12 110h-124z M96 100l-30 100h30zM224 100l30 100h-30zM120 206h36l-4 194h-30zM164 206h36l2 194h-30z" fill="#f3f6f5" stroke="#cbd7d3" stroke-width="2"/>
  ${REGIONS.map(([k, n, d]) => `<path class="rg${sel.has(k) ? ' on' : ''}" data-k="${k}" d="${d}" rx="6"><title>${n}</title></path>`).join('')}</svg>`;
}
function selfPre() {
  const sel = new Set(); let mood = null;
  const draw = () => {
    app.innerHTML = `<div class="wrap"><h1>今天身體狀況</h1><p class="mute">哪裡會痠或痛？點一下（沒有就直接按下一步）</p>
    <div class="card body">${bodySvg(sel)}<p class="mute" style="text-align:center">${[...sel].map(k => REGIONS.find(r => r[0] === k)[1]).join('、') || '沒有選'}</p></div>
    <h2>今天精神好嗎？</h2><div class="faces">${[['good', '😀', '很好'], ['ok', '🙂', '普通'], ['bad', '😣', '不舒服']].map(([k, e, n]) => `<button data-m="${k}" class="${mood === k ? 'sel' : ''}"><span style="font-size:40px">${e}</span>${n}</button>`).join('')}</div>
    <div class="row" style="margin-top:16px"><button class="big" id="go">下一步</button></div></div>`;
    app.querySelectorAll('.rg').forEach(r => r.onclick = () => { sel.has(r.dataset.k) ? sel.delete(r.dataset.k) : sel.add(r.dataset.k); draw(); });
    app.querySelectorAll('[data-m]').forEach(b => b.onclick = () => { mood = b.dataset.m; draw(); });
    $('#go').onclick = async () => {
      S.sess.pre = { pain: [...sel].map(k => REGIONS.find(r => r[0] === k)[1]), mood: { good: '很好', ok: '普通', bad: '不舒服' }[mood] || '未填' };
      await save();
      const risky = [...sel].filter(k => ['back', 'lsh', 'rsh', 'lknee', 'rknee'].includes(k));
      if (risky.length || mood === 'bad') await confirmBox('請工作人員確認：受測者有痠痛或身體不舒服。蹲起、提重、手臂高舉可在該項按「跳過」。', '我知道了', '返回');
      if (friendly()) speak('好，我們開始。');
      advance();
    };
    if (friendly()) speak('今天身體哪裡會痠痛嗎？點一下。');
  };
  draw();
}
function selfPost() {
  let v = null;
  const draw = () => {
    app.innerHTML = `<div class="wrap"><h1>做完了，現在覺得多累？</h1><p class="mute">0 = 一點都不累，10 = 非常累</p>
    <div class="scale">${Array.from({ length: 11 }, (_, i) => `<button data-v="${i}" class="${v === i ? 'sel' : ''}" style="background:hsl(${120 - i * 12} 60% ${v === i ? 80 : 94}%)">${i}</button>`).join('')}</div>
    <div class="row mute" style="justify-content:space-between"><span>😀 不累</span><span>😐</span><span>😫 很累</span></div>
    <div class="row" style="margin-top:20px"><button class="big" id="go" ${v == null ? 'disabled' : ''}>完成</button></div></div>`;
    app.querySelectorAll('[data-v]').forEach(b => b.onclick = () => { v = +b.dataset.v; draw(); });
    $('#go').onclick = async () => { S.sess.post = { fatigue: v }; await save(); advance(); };
  };
  draw();
  if (friendly()) speak('做完了，你現在覺得多累？點一個數字。');
}

// ================= 項目說明與示範影片 =================
let introToken = 0;
async function intro(id) {
  Stage.hide(); const tok = ++introToken;
  const T = TESTS[id], steps = stepsFor(id);
  const demo = await DB.get('blobs', 'demo:' + id);
  const n = TEST_IDS.indexOf(id) + 1;
  app.innerHTML = `<div class="wrap"><div class="prog"><i style="width:${n / TEST_IDS.length * 100}%"></i></div>
    <div class="top" style="margin-top:10px"><h1>${n}. ${esc(T.name)}</h1></div>
    ${demo ? `<video class="demo" id="demo" playsinline controls></video>` : `<div class="card mute">尚未拍攝示範影片（後台 → 拍攝示範影片）。請工作人員現場示範。</div>`}
    <ol class="steps">${steps.map(s => `<li>${esc(s)}</li>`).join('')}</ol>
    <div class="row"><button class="big" id="go">開始</button></div>
    <div class="row" style="margin-top:8px">${friendly() && T.kind === 'cam' ? '<button class="ghost" id="prac">先練習一次（不計分）</button>' : ''}<button class="danger" id="skip">跳過此項</button></div></div>`;
  if (demo) {
    const v = $('#demo'); v.src = URL.createObjectURL(demo); v.playbackRate = friendly() ? 0.6 : 1; v.defaultPlaybackRate = v.playbackRate;
    v.play().catch(() => { });
  }
  if (friendly()) (async () => { await speak(T.name, 0.9); for (const s of steps) { if (tok !== introToken) return; await speak(s, 0.85); } })();
  $('#go').onclick = () => { introToken++; speechSynthesis.cancel(); $('#demo')?.pause(); run(id, false); };
  $('#prac') && ($('#prac').onclick = () => { introToken++; speechSynthesis.cancel(); $('#demo')?.pause(); run(id, true); });
  $('#skip').onclick = async () => {
    const reason = await choose('跳過原因', ['安全疑慮', '身體不適', '受測者拒絕', '設備問題', '不適用']);
    if (!reason) return;
    introToken++; S.sess.items[id] = { status: 'skipped', reason, at: Date.now() }; await save(); speechSynthesis.cancel(); advance();
  };
}

function run(id, practice) { return TESTS[id].kind === 'screen' ? runAttB(practice) : runCam(id, practice); }

// ================= 專注力 B（螢幕） =================
const ICONS = {
  bottle: '<svg viewBox="0 0 120 200"><rect x="46" y="6" width="28" height="18" rx="4" fill="#2a7de1"/><path d="M48 24h24v18c14 10 22 22 22 38v100c0 8-6 14-14 14H40c-8 0-14-6-14-14V80c0-16 8-28 22-38z" fill="#bfe3ff" stroke="#3b8fd6" stroke-width="4"/><rect x="26" y="96" width="68" height="34" fill="#3b8fd6"/></svg>',
  can: '<svg viewBox="0 0 120 200"><rect x="26" y="30" width="68" height="150" rx="10" fill="#d33" stroke="#911" stroke-width="4"/><rect x="30" y="22" width="60" height="14" rx="6" fill="#bbb"/><rect x="26" y="80" width="68" height="40" fill="#fff"/></svg>',
  box: '<svg viewBox="0 0 200 160"><path d="M20 50l80-30 80 30v80l-80 26-80-26z" fill="#d9a066" stroke="#8b5a2b" stroke-width="5"/><path d="M20 50l80 28 80-28M100 78v78" stroke="#8b5a2b" stroke-width="5" fill="none"/></svg>',
  banana: '<svg viewBox="0 0 200 160"><path d="M30 40c20 90 110 110 150 60-40 20-110 10-130-70z" fill="#ffd93b" stroke="#b8901a" stroke-width="5"/><path d="M60 110l-30 30M90 125l-10 30" stroke="#b8901a" stroke-width="8" stroke-linecap="round"/></svg>',
  paper: '<svg viewBox="0 0 200 160"><rect x="30" y="20" width="140" height="120" fill="#f4f1e8" stroke="#777" stroke-width="4"/><path d="M45 45h110M45 65h110M45 85h70M45 105h110" stroke="#777" stroke-width="6"/></svg>',
  bag: '<svg viewBox="0 0 200 180"><path d="M50 50h100l15 110H35z" fill="#e7f6e7" stroke="#5aa55a" stroke-width="5"/><path d="M70 50c0-30 60-30 60 0" fill="none" stroke="#5aa55a" stroke-width="6"/></svg>',
};
async function runAttB(practice) {
  const ver = S.version, iv = ver === 'friendly' ? CFG.attBIntervalFriendly : CFG.attBIntervalGeneral;
  const others = ['can', 'box', 'banana', 'paper', 'bag'];
  const makeTrials = n => { const out = []; for (let i = 0; i < n; i++) { const target = i >= 2 && Math.random() < CFG.attBTargetRatio; out.push({ target, icon: target ? 'bottle' : others[Math.floor(Math.random() * others.length)] }); } return out; };
  const n = practice ? 6 : Math.floor(CFG.attBSec / iv);
  const trials = practice ? [{ target: false, icon: 'can' }, { target: true, icon: 'bottle' }, { target: false, icon: 'box' }, { target: true, icon: 'bottle' }, { target: false, icon: 'banana' }, { target: true, icon: 'bottle' }] : makeTrials(n);
  let stop = false;
  app.innerHTML = `<div class="wrap"><div class="top"><h2 style="margin:0">看到寶特瓶就點</h2><span class="mute" id="ab">0 / ${trials.length}</span></div>
    <div class="stim" id="stim"></div><p id="fb" class="mute" style="text-align:center;font-size:22px;min-height:34px"></p><div class="row"><button class="danger" id="abStop">停止</button></div></div>`;
  $('#abStop').onclick = () => { stop = true; };
  const stim = $('#stim'); let cur = null;
  const onTap = e => { e.preventDefault(); if (cur && !cur.tapped) { cur.tapped = true; cur.rt = (performance.now() - cur.on) / 1000; if (practice) $('#fb').textContent = cur.target ? '對！' : '這個不是寶特瓶喔'; else beep(cur.target ? 990 : 330, 0.08); } };
  stim.addEventListener('pointerdown', onTap);
  if (practice || friendly()) await speak('看到寶特瓶，就點一下。', 0.9);
  for (let c = 3; c > 0; c--) { stim.innerHTML = `<b style="font-size:90px">${c}</b>`; await sleep(800); }
  const t0 = performance.now();
  for (let i = 0; i < trials.length && !stop; i++) {
    cur = trials[i]; cur.t = (performance.now() - t0) / 1000; cur.tapped = false; cur.on = performance.now(); if (practice) $('#fb').textContent = '';
    stim.innerHTML = ICONS[cur.icon]; $('#ab').textContent = `${i + 1} / ${trials.length}`;
    await sleep(iv * 800); stim.innerHTML = ''; await sleep(iv * 200);
    if (practice && cur.target && !cur.tapped) $('#fb').textContent = '剛剛是寶特瓶，要點喔';
  }
  cur = null; stim.removeEventListener('pointerdown', onTap);
  if (practice) { await speak('練習完成，我們開始正式測驗。'); return runAttB(false); }
  const done = trials.filter(t => t.t != null).map(({ target, tapped, rt, t }) => ({ target, tapped, rt: rt ?? null, t }));
  const r = A.analyzeAttB(done, CFG);
  S.sess.items.attB = { status: stop ? 'stopped' : 'done', at: Date.now(), aiLevel: r.level, metrics: r.metrics, notes: r.notes, events: [], trials: done, duration: (performance.now() - t0) / 1000 };
  await save();
  miniResult('attB', r);
}

// ================= 鏡頭檢測 =================
// v2：檢測中不顯示受測者影像與骨架，只顯示軌跡模擬、數字與角度；影片仍完整錄下供就服員檢視
const mapC = $('#map'), mctx = mapC.getContext('2d');
function setRunView(mode) { // mode: 'feed' | 'map' | 'big'
  const st = $('#stage'); st.classList.toggle('hidefeed', mode !== 'feed');
  mapC.style.display = mode === 'map' ? 'block' : 'none';
  $('#big').style.display = mode === 'big' ? 'flex' : 'none';
  if (mode !== 'feed') octx.clearRect(0, 0, ov.width, ov.height);
}
function bigView(main, sub = '', color = '#fff') { const b = $('#big'); b.innerHTML = `<div style="color:${color}">${esc(main)}</div>${sub ? `<small>${esc(sub)}</small>` : ''}`; }
function drawMap(pm, cur, label) {
  const v = $('#view'), w = v.clientWidth, h = v.clientHeight, dpr = devicePixelRatio;
  if (mapC.width !== Math.round(w * dpr)) { mapC.width = Math.round(w * dpr); mapC.height = Math.round(h * dpr); }
  const c = mctx, W = mapC.width, H = mapC.height, pad = 24 * dpr, top = 56 * dpr;
  const s = Math.min((W - 2 * pad) / pm.wCm, (H - top - pad) / pm.hCm), ox = (W - pm.wCm * s) / 2, oy = top + (H - top - pad - pm.hCm * s) / 2;
  c.fillStyle = '#0d1412'; c.fillRect(0, 0, W, H);
  c.fillStyle = '#1d2a26'; c.fillRect(ox, oy, pm.wCm * s, pm.hCm * s);
  const cs = pm.cell * s;
  for (let j = 0; j < pm.gh; j++) for (let i = 0; i < pm.gw; i++) {
    const n = pm.counts[j * pm.gw + i]; if (!n) continue;
    c.fillStyle = n >= 3 ? '#1e9e5a' : n === 2 ? '#3fcf7f' : 'rgba(126,214,170,.45)';
    c.fillRect(ox + i * cs, oy + j * cs, cs + 0.5, cs + 0.5);
  }
  c.strokeStyle = '#ffd23f'; c.lineWidth = 3 * dpr; c.strokeRect(ox, oy, pm.wCm * s, pm.hCm * s);
  if (cur) { c.fillStyle = '#ffd23f'; c.beginPath(); c.arc(ox + cur.x * s, oy + cur.y * s, Math.max(6 * dpr, pm.rad * s * 0.35), 0, 7); c.fill(); }
  c.fillStyle = '#fff'; c.font = `700 ${20 * dpr}px -apple-system,"PingFang TC",sans-serif`; c.textAlign = 'center';
  c.fillText(label, W / 2, 36 * dpr);
}
function makeCoach() { // 即時語音指導（同一句話間隔不少於 coachGapSec）
  const last = {};
  return (key, text) => { const now = performance.now(); if (now - (last[key] || -1e9) < CFG.coachGapSec * 1000) return; last[key] = now; speak(text, friendly() ? 0.9 : 1.05); };
}

async function runCam(id, practice) {
  const T = TESTS[id], site = S.site;
  const need = [...(T.markers || []), ...(id === 'wash' ? ['bucket'] : [])];
  for (const m of need) if (!site.colors?.[m]) { toast(`尚未設定「${MARK[m]}」顏色，請到後台場地校正`, 3000); return; }
  if (T.zone && !site.zone) { toast('尚未設定地面範圍，請到後台場地校正', 3000); return; }
  if (id === 'wash' && !site.bucketBox) { toast('尚未設定好神拖水桶位置，請到後台場地校正', 3000); return; }
  Stage.show(T.name + (practice ? '（練習）' : '')); setRunView('feed');
  Stage.msg('啟動鏡頭…');
  try { await Cam.start(); await Pose.init(Stage.msg); } catch (e) { Stage.msg(''); Stage.hide(); await confirmBox('無法啟動：' + e.message, '確定', '返回'); return intro(id); }
  const W = Cam.W, H = Cam.H, zone = site.zone, zh = zone ? A.zoneH(zone) : null;
  const frames = [], tracks = {}; need.forEach(m => tracks[m] = []);
  const tool = { sweepPath: 'broom', mopPath: 'mopHead' }[id];
  const pm = T.zone ? new A.PassMap(zone.wCm, zone.hCm, id === 'mopPath' ? CFG.mopHeadCm : CFG.broomWidthCm, CFG.revisitSec) : null;
  const path = [];
  let phase = id === 'wash' ? 'bucket' : 'position', okSince = null, rec = null, t0 = 0, aborted = false, finishing = false;
  let tInt = null, intDone = false, lastContactT = 0, prevFloor = null, bucketOkSince = null;
  const coach = makeCoach();
  const needBody = T.body !== false;
  const maxSec = { squat: CFG.squatMaxSec, lift: CFG.liftHoldSec + 40, arms: CFG.armsHoldSec + 30, wash: CFG.washMaxSec, sweepPath: CFG.debrisMaxSec, mopPath: CFG.mopPathMaxSec }[id] ?? (durOf(id) || 60);
  const elapsed = () => (performance.now() - t0) / 1000;

  const stopBtn = ['停止／跳過', async () => {
    const reason = await choose('停止原因', ['安全疑慮', '身體不適', '受測者拒絕', '設備問題', '重新開始']);
    if (!reason) return;
    aborted = reason; finishNow();
  }, 'danger'];
  Stage.buttons(T.manualEnd ? [['完成', () => finishNow()], stopBtn] : [stopBtn]);
  if (phase === 'bucket') { Stage.msg('請把好神拖水桶放到黃色框內'); speak('請把好神拖水桶，放到畫面上的黃色框裡面。', friendly() ? 0.9 : 1); }
  else Stage.msg(friendly() ? '請站到腳印上' : '請站到定位');

  let resolveDone; const done = new Promise(r => resolveDone = r);
  function finishNow() { if (finishing) return; finishing = true; resolveDone(); }

  Stage.startLoop((now, lm, wl) => {
    const marks = [];
    if (need.length) {
      const g = grabSmall();
      for (const m of need) { const p = A.trackColor(g.data, g.w, g.h, site.colors[m]); marks.push({ m, p, color: MCOLOR[m] }); if (phase === 'run') tracks[m].push({ t: elapsed(), p }); }
    }
    const mk = m => marks.find(x => x.m === m)?.p || null;
    const f = lm ? { lm: lm.map(p => ({ x: p.x, y: p.y, v: p.visibility ?? 1 })), w: wl } : null;
    const bodyOk = !needBody || (f && A.bodyVisible(f, [11, 12, 23, 24, 25, 26, 27, 28], 0.5));
    if (phase === 'bucket') { // 引導水桶擺放
      const b = mk('bucket'), box = site.bucketBox;
      const inBox = b && b.x >= box.x0 && b.x <= box.x1 && b.y >= box.y0 && b.y <= box.y1;
      drawOverlay(octx, ov.width, ov.height, null, { boxes: [{ ...box, color: inBox ? '#3ee0a8' : '#ffd23f' }], marks: marks.filter(x => x.m === 'bucket') });
      if (inBox) { bucketOkSince ??= now; Stage.msg('水桶位置正確，請保持'); if (now - bucketOkSince > 1500) { phase = 'position'; speak('水桶位置正確。'); } }
      else { bucketOkSince = null; Stage.msg(b ? '水桶再移到黃色框裡' : '請把好神拖水桶放到黃色框內'); }
      return;
    }
    const markOk = !T.markers?.length || T.zone || (T.markers || []).every(m => mk(m));
    if (phase === 'position') {
      drawOverlay(octx, ov.width, ov.height, null, { zone, marks, boxes: id === 'wash' ? [{ ...site.bucketBox, color: '#3ee0a8' }] : [] });
      if (bodyOk && markOk) { okSince ??= now; Stage.msg('很好，保持不動'); if (now - okSince > 1000) { phase = 'count'; countdown(); } }
      else { okSince = null; Stage.msg(!bodyOk ? (friendly() ? '請站到腳印上，全身要在畫面裡' : '全身未完整入鏡') : `找不到${(T.markers || []).filter(m => !mk(m)).map(m => MARK[m]).join('、')}`); }
      return;
    }
    if (phase !== 'run') return;
    const t = elapsed();
    if (lm) frames.push(A.compactFrame(t, lm, wl));
    // 地面軌跡（掃把頭／拖把頭接觸地面）
    if (pm) {
      const p = mk(tool); let cur = null;
      if (p) {
        const q = A.applyH(zh.toFloor, { x: p.x, y: p.y1 });
        const inside = q.x >= -5 && q.y >= -5 && q.x <= zone.wCm + 5 && q.y <= zone.hCm + 5;
        const fast = prevFloor && t > prevFloor.t && Math.hypot(q.x - prevFloor.x, q.y - prevFloor.y) / (t - prevFloor.t) > 400;
        if (inside && !fast) { path.push({ t, x: q.x, y: q.y }); pm.add(t, q.x, q.y); lastContactT = t; prevFloor = { t, x: q.x, y: q.y }; cur = q; }
      }
      const st = pm.stats();
      drawMap(pm, cur, `覆蓋 ${Math.round(st.coverage * 100)}%　重複 ${Math.round(st.repeat * 100)}%　${Math.floor(t)} 秒`);
      // 自動結束：開始作業後停止超過 idleEndSec 秒
      if (path.length > 30 && t > 15 && t - lastContactT > CFG.idleEndSec) { speak('偵測到已停止作業，自動結束'); finishNow(); }
    }
    if (T.interrupt && !practice && !intDone && t >= tInt) { intDone = true; if (Math.random() < 0.5) ring(); else speak(`${S.person.name === '一般受測者' ? '你好' : S.person.name}～`, 1); }
    live(t, marks);
    if (t >= maxSec) finishNow();
  });

  async function countdown() {
    Stage.msg(''); setRunView(pm ? 'map' : 'big'); bigView('準備');
    for (let c = 3; c > 0; c--) { bigView(String(c)); beep(660); if (friendly()) speak(String(c), 1.2); await sleep(900); if (finishing) break; }
    beep(1100, 0.3);
    if (finishing) return;
    rec = new Rec(Cam.stream); rec.start(); t0 = rec.t0; phase = 'run';
    tInt = CFG.interruptMinSec + Math.random() * (CFG.interruptMaxSec - CFG.interruptMinSec);
    bigView('開始');
    if (id === 'wash') speak('把拖把放進脫水籃，先扶直，再慢慢往下壓。', friendly() ? 0.85 : 1);
    else if (friendly()) speak('開始', 1);
  }

  // 即時進度與語音指導
  let liveN = 0, liveDone = false, seenEv = 0, seenWash = 0;
  function live(t, marks) {
    if (liveDone || ++liveN % 5) return;
    const F = frames.map(A.expandFrame);
    if (id === 'squat') {
      const r = A.analyzeSquat(F, W, H, CFG); bigView(`${r.raw.valid} / ${CFG.squatTarget}`, '完整蹲下次數');
      const ev = r.events.filter(e => e.type === 'half' || e.type === 'bend');
      if (ev.length > seenEv) { const e = ev[ev.length - 1]; coach('squat', e.type === 'bend' ? '膝蓋要彎，蹲下去，不要只彎腰' : '要蹲到底'); seenEv = ev.length; }
      if (r.raw.valid > (live.n || 0)) { beep(990); if (friendly()) speak(String(r.raw.valid), 1.2); live.n = r.raw.valid; }
      if (r.raw.valid >= CFG.squatTarget) { liveDone = true; setTimeout(finishNow, 1500); }
    } else if (id === 'lift') {
      const r = A.analyzeLift(F, W, H, CFG);
      if (r.metrics['提起姿勢'] === '彎腰提起' && !live.stoop) { live.stoop = true; coach('lift', '下次要蹲下來提，保護腰部'); }
      if (r.raw.holdT0 == null) bigView('提起袋子', '蹲下，雙手提起後站直');
      else { const left = CFG.liftHoldSec - (t - r.raw.holdT0); bigView(`${Math.max(0, Math.ceil(left))}`, '站好不要動（秒）'); if (r.raw.dropT != null || left <= 0) { if (left <= 0) { beep(1100, 0.4); speak('時間到，請蹲下慢慢放下'); } liveDone = true; setTimeout(finishNow, 2500); } }
    } else if (id === 'arms') {
      const r = A.analyzeArms(F, W, H, CFG);
      const warns = r.events.filter(e => e.type === 'warn').length; if (warns > seenEv) { coach('arms', '手再舉高，貼緊耳朵'); seenEv = warns; }
      if (r.raw.t0 == null) bigView('舉高雙手', '手臂貼緊耳朵');
      else { const left = CFG.armsHoldSec - (t - r.raw.t0); const ok = F.length && A.armsCorrect(F[F.length - 1], CFG); bigView(`${Math.max(0, Math.ceil(left))}`, ok ? '姿勢正確，維持住（秒）' : '手再舉高、貼緊耳朵', ok ? '#3ee0a8' : '#ffb347'); if (left <= 0) { beep(1100, 0.4); speak('時間到，可以放下'); liveDone = true; setTimeout(finishNow, 1200); } }
    } else if (id === 'wash') {
      const top = marks.find(x => x.m === 'mopTop')?.p, bot = marks.find(x => x.m === 'mopBottom')?.p;
      const ang = A.toolAngle(top, bot, W, H);
      const r = A.analyzeWash(F, W, H, tracks.mopTop, tracks.mopBottom, CFG); const n = r.metrics['下壓次數'] || 0;
      const ok = Number.isFinite(ang) && ang <= CFG.washVerticalDeg;
      bigView(Number.isFinite(ang) ? `${Math.round(ang)}°` : '—', `${ok ? '垂直 ✓' : '拖把要扶直'}　下壓 ${n} / 5 次`, ok ? '#3ee0a8' : '#ff8a65');
      const pr = r.raw.presses || [];
      if (pr.length > seenWash) { const p = pr[pr.length - 1]; coach('wash', p.vertical ? (p.speed === '過快' ? '很好，下壓再慢一點' : '很好') : '拖把要扶直，再往下壓'); seenWash = pr.length; }
      else if (Number.isFinite(ang) && ang > CFG.washVerticalDeg + 8) coach('washTilt', '拖把歪了，請扶直');
      if (n >= 5) { liveDone = true; speak('清洗完成'); setTimeout(finishNow, 1500); }
    } else if (id === 'sweepPose') {
      const left = durOf(id) - t; bigView(`${Math.max(0, Math.ceil(left))}`, '秒');
      const r = A.analyzeSweepPose(F.slice(-30), W, H, tracks.dustpan.slice(-30), CFG);
      if (F.length > 30 && Number.isFinite(r.raw.nearR) && r.raw.nearR < 0.5) coach('dust', '畚箕要貼地');
      if (left <= 0) { liveDone = true; beep(1100, 0.4); finishNow(); }
    } else if (id === 'mopHands') {
      const left = durOf(id) - t; bigView(`${Math.max(0, Math.ceil(left))}`, '秒');
      const r = A.analyzeMopHands(F.slice(-30), W, H, tracks.mopTop.slice(-30), tracks.mopHead.slice(-30), CFG);
      if (F.length > 30 && Number.isFinite(r.raw.twoR) && r.raw.twoR < 0.5) coach('hands', '雙手握住拖把');
      if (left <= 0) { liveDone = true; beep(1100, 0.4); finishNow(); }
    } else if (durOf(id)) { const left = durOf(id) - t; bigView(`${Math.max(0, Math.ceil(left))}`, '秒'); if (left <= 0) { liveDone = true; beep(1100, 0.4); finishNow(); } }
  }

  await done;
  const clip = rec ? await rec.stop() : null;
  const duration = t0 ? elapsed() : 0;
  if (aborted === '重新開始') { Stage.stopLoop(); return runCam(id, practice); }
  if (practice) { Stage.stopLoop(); Stage.hide(); await speak('練習完成'); return intro(id); }
  if (aborted) return endCam(id, { reason: aborted, clip, frames, tracks, duration, W, H }, true);
  Stage.stopLoop();
  bigView('分析中…'); setRunView('big'); await sleep(50);
  const F = frames.map(A.expandFrame);
  let r, attA = null;
  try {
    if (id === 'squat') r = A.analyzeSquat(F, W, H, CFG);
    else if (id === 'lift') r = A.analyzeLift(F, W, H, CFG);
    else if (id === 'arms') r = A.analyzeArms(F, W, H, CFG);
    else if (id === 'sweepPose') r = A.analyzeSweepPose(F, W, H, tracks.dustpan, CFG);
    else if (id === 'sweepTwo') r = A.analyzeSweepTwo(F, W, H, tracks.broom, CFG);
    else if (id === 'sweepPath') r = A.analyzeCoverage(A.contactPath(tracks.broom, zh.toFloor, zone), zone, CFG, 'sweep');
    else if (id === 'wash') r = A.analyzeWash(F, W, H, tracks.mopTop, tracks.mopBottom, CFG);
    else if (id === 'mopHands') r = A.analyzeMopHands(F, W, H, tracks.mopTop, tracks.mopHead, CFG);
    else if (id === 'mopPath') r = A.analyzeCoverage(A.contactPath(tracks.mopHead, zh.toFloor, zone), zone, CFG, 'mop');
    if (T.interrupt && tInt != null && intDone) attA = A.analyzeAttA(F, W, H, tInt, CFG);
  } catch (e) { console.error(e); r = { level: null, notes: ['分析發生錯誤：' + e.message + '（影片已保存，請就服員看影片判斷）'], events: [], metrics: {} }; }
  await endCam(id, { r, attA, clip, frames, tracks, duration, W, H, tInt: intDone ? tInt : null }, false);
}

async function endCam(id, d, skipped) {
  Stage.stopLoop();
  const sid = S.sess.id;
  const item = { status: skipped ? 'stopped' : 'done', at: Date.now() };
  if (d) {
    item.duration = d.duration; item.W = d.W; item.H = d.H; item.fps = Stage.fps;
    if (d.clip && d.clip.size) { await DB.put('blobs', d.clip, `clip:${sid}:${id}`); item.clip = true; item.mime = d.clip.type; }
    await DB.put('blobs', { frames: d.frames, tracks: d.tracks, spread: d.spreadS || null, before: d.before?.list || null, after: d.after?.list || null }, `data:${sid}:${id}`);
    if (skipped) item.reason = d.reason;
    if (d.r) { item.aiLevel = d.r.level; item.metrics = d.r.metrics; item.notes = d.r.notes; item.events = d.r.events; if (d.r.raw?.counts) item.cover = { counts: d.r.raw.counts, gw: d.r.raw.gw, gh: d.r.raw.gh }; }
    if (d.attA) { item.attA = { aiLevel: d.attA.level, metrics: d.attA.metrics, notes: d.attA.notes, events: d.attA.events }; item.tInt = d.tInt; }
  }
  S.sess.items[id] = item;
  if (d?.attA) {
    const parts = [['sweepPath', '掃地'], ['mopPath', '拖地']].filter(([k]) => S.sess.items[k]?.attA).map(([k, nm]) => ({ nm, ...S.sess.items[k].attA }));
    const metrics = {}; for (const p of parts) for (const [k, v] of Object.entries(p.metrics)) metrics[`${p.nm}：${k}`] = v;
    S.sess.items.attA = { status: 'done', at: Date.now(), aiLevel: Math.max(...parts.map(p => p.aiLevel ?? 1)), metrics, notes: parts.flatMap(p => p.notes.map(n => `${p.nm}：${n}`)), events: [] };
  }
  await save();
  Stage.hide();
  if (skipped) return advance();
  miniResult(id, d.r);
}

// ================= 單項結果 =================
function miniResult(id, r) {
  const T = TESTS[id];
  const lv = r?.level;
  const fr = friendly();
  app.innerHTML = `<div class="wrap" style="text-align:center"><h1>${esc(T.name)}</h1>
    ${fr ? `<div class="stars">${lv === 0 ? '★★★' : lv === 1 ? '★★☆' : '★☆☆'}</div><h2>${lv === 0 ? '太棒了！' : '做得很好，繼續加油！'}</h2>`
      : `<p style="font-size:26px">${LV(lv)}</p><div class="card" style="text-align:left"><table>${Object.entries(r?.metrics || {}).slice(0, 4).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v ?? '—')}</td></tr>`).join('')}</table></div>`}
    <div class="row"><button class="big" id="nx">下一項</button></div><p class="mute" id="auto"></p></div>`;
  if (fr) speak(lv === 0 ? '太棒了' : '做得很好，繼續加油');
  let left = 6; const tm = setInterval(() => { left--; const a = $('#auto'); if (a) a.textContent = `${left} 秒後自動進入下一項`; if (left <= 0) { clearInterval(tm); advance(); } }, 1000);
  $('#nx').onclick = () => { clearInterval(tm); advance(); };
}

// ================= 全部完成 =================
async function finish() {
  S.sess.endedAt = Date.now(); await save();
  const sess = S.sess, fr = friendly();
  const rows = TEST_IDS.concat(['attA']).map(id => { const it = sess.items[id]; const name = id === 'attA' ? '作業中專注（干擾測試）' : TESTS[id].name; return `<tr><td>${esc(name)}</td><td>${it?.status === 'done' ? LV(it.aiLevel) : `<span class="lv lvx">${it ? '跳過' : '未做'}</span>`}</td></tr>`; }).join('');
  app.innerHTML = `<div class="wrap"><h1>${fr ? '全部完成，辛苦了！' : '檢測完成'}</h1>
    ${fr ? '<div class="stars">★★★</div>' : `<div class="card"><table>${rows}</table></div>`}
    <p class="mute">已自動列入初步評估。</p>
    <div class="row"><button class="ghost" id="prac">本次為練習，不列入評估</button><button id="homeBtn">回首頁</button></div>
    <p class="mute" id="auto" style="text-align:center;font-size:19px"></p></div>`;
  if (fr) speak('全部完成，辛苦了！');
  let left = 15; const tick = () => { const a = $('#auto'); if (!a) return clearInterval(tm); a.textContent = `${left} 秒後自動回首頁，給下一位使用`; if (left-- <= 0) { clearInterval(tm); home(); } };
  const tm = setInterval(tick, 1000); tick();
  $('#homeBtn').onclick = () => { clearInterval(tm); home(); };
  $('#prac').onclick = async () => { clearInterval(tm); if (await askPwd('標記為練習（不列入評估）')) { sess.practice = true; await DB.put('sessions', sess); toast('已標記為練習'); } home(); };
}

// ================= 就服員檢視 =================
async function review(personId = null) {
  Stage.hide(); document.body.classList.remove('friendly');
  const all = (await DB.all('sessions')).sort((a, b) => b.startedAt - a.startedAt);
  const persons = [...new Map(all.map(s => [s.personId, s.personName + (s.age ? `（${s.age}歲）` : '')])).entries()];
  const list = personId ? all.filter(s => s.personId === personId) : all;
  app.innerHTML = `<div class="wrap"><div class="top"><h1>檢測結果</h1><button class="plain" id="back">回首頁</button></div>
    <select id="pf"><option value="">全部受測者</option>${persons.map(([id, n]) => `<option value="${esc(id)}" ${id === personId ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
    ${list.length ? list.map(s => { const done = Object.values(s.items).filter(i => i.status === 'done').length; return `<button class="card" style="width:100%;text-align:left;background:#fff;color:var(--ink);font-weight:400" data-id="${esc(s.id)}"><b style="font-size:19px">${esc(s.personName)}${s.age ? `（${s.age}歲）` : ''}</b>　${s.version === 'friendly' ? '友善版' : '一般版'}${s.practice ? '　<span class="lv lvx">練習</span>' : ''}<br><span class="mute">${fmtDate(s.startedAt)}・完成 ${done} 項・${s.reviewed ? '就服員已確認' : '待確認'}</span></button>`; }).join('') : '<div class="card mute">尚無資料</div>'}</div>`;
  $('#back').onclick = home;
  $('#pf').onchange = e => review(e.target.value || null);
  app.querySelectorAll('[data-id]').forEach(b => b.onclick = () => sessionView(b.dataset.id));
}

async function sessionView(sid) {
  const s = await DB.get('sessions', sid); if (!s) return review();
  const ids = TEST_IDS.concat(['attA']).filter(id => s.items[id]);
  app.innerHTML = `<div class="wrap"><div class="top"><h1>${esc(s.personName)}${s.age ? `（${s.age}歲）` : ''}</h1><button class="plain" id="back">返回列表</button></div>
    <div class="mute">${fmtDate(s.startedAt)}・${s.version === 'friendly' ? '友善版' : '一般版'}・場地 ${esc(s.siteName)}${s.practice ? '・練習' : ''}</div>
    <div class="card"><b>測前</b>：痠痛 ${esc(s.pre?.pain?.join('、') || '無')}；精神 ${esc(s.pre?.mood || '—')}　<b>測後疲勞</b>：${s.post?.fatigue ?? '—'} / 10</div>
    <div class="card"><h3 style="margin-top:0">總覽</h3><table>${ids.map(id => { const it = s.items[id]; const nm = id === 'attA' ? '作業中專注' : TESTS[id].name; const lv = it.staffLevel ?? it.aiLevel; return `<tr><td><a href="#" data-go="${id}">${esc(nm)}</a></td><td>${it.status === 'done' ? LV(lv) + (it.staffLevel != null && it.staffLevel !== it.aiLevel ? ' <span class="mute">(已修改)</span>' : '') : `<span class="lv lvx">${esc(it.reason || '跳過')}</span>`}</td></tr>`; }).join('')}</table></div>
    <div id="items"></div>
    <div class="card"><h3 style="margin-top:0">就服員總評</h3><textarea id="sumNote" rows="3" placeholder="整體觀察、優先訓練項目">${esc(s.staffNote || '')}</textarea>
      <div class="row" style="margin-top:8px"><button id="saveSum">儲存並標記已確認</button></div></div>
    <div class="row"><button class="ghost" id="exp">匯出報告</button><button class="danger" id="del">刪除這次檢測</button></div></div>`;
  $('#back').onclick = () => review();
  const box = $('#items');
  for (const id of ids) box.appendChild(await itemCard(s, id));
  app.querySelectorAll('[data-go]').forEach(a => a.onclick = e => { e.preventDefault(); $('#it-' + a.dataset.go)?.scrollIntoView({ behavior: 'smooth' }); });
  $('#saveSum').onclick = async () => { if (!(await askPwd('修改評估資料'))) return; s.staffNote = $('#sumNote').value; s.reviewed = Date.now(); await DB.put('sessions', s); toast('已儲存'); };
  $('#exp').onclick = () => exportReport(s);
  $('#del').onclick = async () => { if (!(await askPwd('刪除檢測資料'))) return; if (!(await confirmBox('確定刪除這次檢測的所有影片與資料？無法復原。', '刪除'))) return; for (const k of await DB.keys('blobs')) if (String(k).includes(`:${sid}:`)) await DB.del('blobs', k); await DB.del('sessions', sid); review(); };
}

async function itemCard(s, id) {
  const it = s.items[id], el = document.createElement('div'); el.className = 'card'; el.id = 'it-' + id;
  const nm = id === 'attA' ? '作業中專注（干擾測試）' : TESTS[id].name;
  const clip = it.clip ? await DB.get('blobs', `clip:${s.id}:${id}`) : null;
  const evs = [...(it.events || []), ...(it.attA?.events || [])].sort((a, b) => a.t - b.t);
  el.innerHTML = `<div class="top"><h3 style="margin:0">${esc(nm)}</h3>${it.status === 'done' ? LV(it.aiLevel) : `<span class="lv lvx">${esc(it.reason || '跳過')}</span>`}</div>
    ${clip ? `<div style="position:relative"><video class="demo" playsinline controls preload="metadata"></video><canvas style="position:absolute;inset:0;width:100%;height:100%;pointer-events:none"></canvas></div><label class="mute"><input type="checkbox" class="skel" style="width:auto"> 顯示骨架（就服員檢視用）</label>` : ''}
    ${it.notes?.length ? `<p>${it.notes.map(n => '・' + esc(n)).join('<br>')}</p>` : ''}
    ${it.metrics ? `<table>${Object.entries(it.metrics).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v ?? '—')}</td></tr>`).join('')}</table>` : ''}
    ${it.attA ? `<p class="mute">作業中干擾：${Object.entries(it.attA.metrics).map(([k, v]) => `${esc(k)} ${esc(v)}`).join('、')}</p>` : ''}
    ${it.cover ? coverSvg(it.cover) : ''}
    ${evs.length ? `<h3>事件（點一下跳到影片）</h3><div class="events">${evs.map(e => `<button data-t="${e.t}" class="${e.type === 'warn' || e.type === 'bend' || e.type === 'hand' || e.type === 'half' ? 'warn' : ''}">${Math.floor(e.t / 60)}:${String(Math.floor(e.t % 60)).padStart(2, '0')}　${esc(e.label)}</button>`).join('')}</div>` : ''}
    ${it.status === 'done' ? `<div class="row" style="margin-top:10px"><select class="slv"><option value="">就服員確認等級…</option>${A.LEVELS.map((l, i) => `<option value="${i}" ${it.staffLevel === i ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    <textarea class="snote" rows="2" placeholder="就服員備註" style="margin-top:8px">${esc(it.staffNote || '')}</textarea><div class="row" style="margin-top:8px"><button class="ghost sv">儲存此項</button></div>` : ''}`;
  if (clip) {
    const v = el.querySelector('video'), cv = el.querySelector('canvas'), cx = cv.getContext('2d');
    v.src = URL.createObjectURL(clip);
    const data = await DB.get('blobs', `data:${s.id}:${id}`);
    const fr = (data?.frames || []).map(A.expandFrame);
    const draw = () => {
      cv.width = v.clientWidth * devicePixelRatio; cv.height = v.clientHeight * devicePixelRatio; cx.clearRect(0, 0, cv.width, cv.height);
      if (!el.querySelector('.skel').checked || !fr.length) return;
      // 影片在框內 contain 顯示，換算實際畫面區域
      const vw = v.videoWidth || it.W, vh = v.videoHeight || it.H, ar = vw / vh, bw = cv.width, bh = cv.height;
      let w = bw, h = bw / ar; if (h > bh) { h = bh; w = bh * ar; } const ox = (bw - w) / 2, oy = (bh - h) / 2;
      let best = null, bd = 0.2; for (const f of fr) { const d = Math.abs(f.t - v.currentTime); if (d < bd) { bd = d; best = f; } }
      if (!best) return;
      cx.save(); cx.translate(ox, oy); drawOverlayRaw(cx, w, h, best.lm); cx.restore();
    };
    let raf; const loop = () => { draw(); if (!v.paused) raf = requestAnimationFrame(loop); };
    v.onplay = () => { cancelAnimationFrame(raf); loop(); }; v.onseeked = draw; v.onloadeddata = draw; el.querySelector('.skel').onchange = draw;
    el.querySelectorAll('[data-t]').forEach(b => b.onclick = () => { v.currentTime = Math.max(0, +b.dataset.t - 1); v.scrollIntoView({ behavior: 'smooth', block: 'center' }); });
  }
  const sv = el.querySelector('.sv');
  if (sv) sv.onclick = async () => {
    if (!(await askPwd('修改評估資料'))) return;
    const val = el.querySelector('.slv').value; it.staffLevel = val === '' ? null : +val; it.staffNote = el.querySelector('.snote').value;
    await DB.put('sessions', s); toast('已儲存');
  };
  return el;
}
function drawOverlayRaw(ctx, cw, ch, lm) {
  ctx.strokeStyle = '#3ee0a8'; ctx.lineWidth = 3 * devicePixelRatio; ctx.lineCap = 'round';
  for (const [a, b] of BONES) { if (!lm[a] || !lm[b]) continue; ctx.beginPath(); ctx.moveTo(lm[a].x * cw, lm[a].y * ch); ctx.lineTo(lm[b].x * cw, lm[b].y * ch); ctx.stroke(); }
}
function coverSvg(c) {
  const v = c.counts || c.cov, cells = [];
  for (let j = 0; j < c.gh; j++) for (let i = 0; i < c.gw; i++) { const n = v[j * c.gw + i]; cells.push(`<rect x="${i}" y="${j}" width="1.02" height="1.02" fill="${!n ? '#c4462f' : n === 1 ? '#a8dcc0' : n === 2 ? '#3fcf7f' : '#1e9e5a'}"/>`); }
  return `<h3>軌跡圖</h3><svg viewBox="0 0 ${c.gw} ${c.gh}" style="width:100%;border-radius:8px">${cells.join('')}</svg><p class="mute">紅＝沒經過　淺綠＝1 次　綠＝2 次　深綠＝3 次以上</p>`;
}

async function exportReport(s) {
  const lines = [`竹夢園 入場AI檢測報告`, `受測者：${s.personName}`, `年齡：${s.age ?? '—'}`, `日期：${fmtDate(s.startedAt)}`, `版本：${s.version === 'friendly' ? '友善版' : '一般版'}　場地：${s.siteName}${s.practice ? '（練習）' : ''}`,
    `測前痠痛：${s.pre?.pain?.join('、') || '無'}；精神：${s.pre?.mood || '—'}；測後疲勞：${s.post?.fatigue ?? '—'}/10`, ''];
  for (const id of TEST_IDS.concat(['attA'])) {
    const it = s.items[id]; if (!it) continue;
    const nm = id === 'attA' ? '作業中專注' : TESTS[id].name;
    lines.push(`【${nm}】${it.status === 'done' ? `AI：${A.LEVELS[it.aiLevel] ?? '未評'}${it.staffLevel != null ? `／就服員：${A.LEVELS[it.staffLevel]}` : ''}` : `未完成（${it.reason || '跳過'}）`}`);
    for (const [k, v] of Object.entries(it.metrics || {})) lines.push(`  ${k}：${v ?? '—'}`);
    for (const n of it.notes || []) lines.push(`  ・${n}`);
    if (it.staffNote) lines.push(`  就服員備註：${it.staffNote}`);
  }
  if (s.staffNote) lines.push('', `就服員總評：${s.staffNote}`);
  const text = lines.join('\n');
  const file = new File([text], `${s.personName}_${fmtDate(s.startedAt).slice(0, 10).replace(/\//g, '')}_入場AI檢測.txt`, { type: 'text/plain' });
  const clips = [];
  for (const id of TEST_IDS) if (s.items[id]?.clip) { const b = await DB.get('blobs', `clip:${s.id}:${id}`); if (b) clips.push(new File([b], `${s.personName}_${TESTS[id].name}.${b.type.includes('webm') ? 'webm' : 'mp4'}`, { type: b.type })); }
  const pick = await choose('匯出', ['分享報告文字', '分享報告＋全部影片', '複製報告文字']);
  try {
    if (pick === '分享報告文字') await navigator.share({ files: [file], title: '入場AI檢測報告' });
    else if (pick === '分享報告＋全部影片') await navigator.share({ files: [file, ...clips], title: '入場AI檢測報告' });
    else if (pick === '複製報告文字') { await navigator.clipboard.writeText(text); toast('已複製'); }
  } catch (e) { if (e.name !== 'AbortError') { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); } }
}

// ================= 後台 =================
async function admin() {
  Stage.hide(); document.body.classList.remove('friendly');
  const sites = await getSites(), site = await currentSite();
  const persons = await DB.all('persons');
  let est = ''; try { const e = await navigator.storage.estimate(); est = `已用 ${(e.usage / 1e9).toFixed(2)} GB／可用約 ${(e.quota / 1e9).toFixed(1)} GB`; } catch { }
  const model = await DB.get('blobs', 'model:pose_lite');
  app.innerHTML = `<div class="wrap"><div class="top"><h1>後台</h1><button class="plain" id="back">回首頁</button></div>
    <div class="card"><h2 style="margin-top:0">友善版受測者（${persons.length} 人）</h2><p class="mute">檢測時輸入姓名會自動建立，這裡可補照片或修改。</p><div class="row"><button id="pAdd">新增受測者</button><button class="ghost" id="pList">管理名單</button></div></div>
    <div class="card"><h2 style="margin-top:0">場地</h2><p>目前：${site ? esc(site.name) + `（${site.zone ? `${site.zone.wCm}×${site.zone.hCm} 公分` : '未設地面範圍'}，色標 ${Object.keys(site.colors || {}).length}/5）` : '未設定'}</p>
      ${sites.length > 1 ? `<select id="siteSel">${sites.map(x => `<option value="${esc(x.id)}" ${x.id === site?.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>` : ''}
      <div class="row" style="margin-top:8px"><button id="cal">${site ? '重新校正此場地' : '新增場地並校正'}</button>${site ? '<button class="ghost" id="calNew">新增其他場地</button>' : ''}</div></div>
    <div class="card"><h2 style="margin-top:0">示範影片</h2><div class="row"><button id="demo">拍攝示範影片</button></div></div>
    <div class="card"><h2 style="margin-top:0">參數設定</h2><div class="row"><button class="ghost" id="cfg">檢測時間與判定門檻</button></div></div>
    <div class="card"><h2 style="margin-top:0">系統</h2><p class="mute">姿勢模型：${model ? '已下載，可離線使用' : '尚未下載（第一次檢測時會自動下載）'}<br>${esc(est)}</p>
      <div class="row"><button class="ghost" id="pwd">變更管理密碼</button><button class="ghost" id="dl">預先下載姿勢模型</button><button class="ghost" id="test">鏡頭與效能測試</button></div></div></div>`;
  $('#back').onclick = home;
  $('#pAdd').onclick = () => personEdit(null);
  $('#pList').onclick = personList;
  $('#siteSel') && ($('#siteSel').onchange = async e => { await setKv('siteId', e.target.value); admin(); });
  $('#cal').onclick = () => calibrate(site);
  $('#calNew') && ($('#calNew').onclick = () => calibrate(null));
  $('#demo').onclick = demoMenu;
  $('#cfg').onclick = settingsView;
  $('#pwd').onclick = async () => {
    const m = modal(`<h2>變更管理密碼</h2><input id="np1" class="pin" type="password" inputmode="numeric" placeholder="新密碼"><input id="np2" class="pin" type="password" inputmode="numeric" placeholder="再輸入一次" style="margin-top:8px"><p id="npE" style="color:var(--poor)"></p><div class="row"><button class="ghost" id="npN">取消</button><button id="npY">儲存</button></div>`);
    m.querySelector('#npN').onclick = () => m.remove();
    m.querySelector('#npY').onclick = async () => { const a = m.querySelector('#np1').value, b = m.querySelector('#np2').value; if (a.length < 4) return m.querySelector('#npE').textContent = '至少 4 碼'; if (a !== b) return m.querySelector('#npE').textContent = '兩次不同'; await setKv('pwd', a); m.remove(); toast('已變更'); };
  };
  $('#dl').onclick = async () => { const m = modal('<p id="dlm">準備中…</p>'); try { await Pose.init(t => m.querySelector('#dlm').textContent = t); m.remove(); toast('模型就緒'); admin(); } catch (e) { m.remove(); toast('失敗：' + e.message, 3500); } };
  $('#test').onclick = camTest;
}

async function personList() {
  const persons = (await DB.all('persons')).sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'));
  app.innerHTML = `<div class="wrap"><div class="top"><h1>受測者名單</h1><button class="plain" id="back">返回後台</button></div>
    ${persons.map(p => `<button class="card" style="width:100%;text-align:left;background:#fff;color:var(--ink);font-weight:400" data-id="${esc(p.id)}"><b>${esc(p.name)}</b>　<span class="mute">預設${p.version === 'friendly' ? '友善版' : '一般版'}${p.baseline ? '・基準示範者' : ''}</span></button>`).join('') || '<p class="mute">尚無</p>'}
    <button id="add">新增受測者</button></div>`;
  $('#back').onclick = admin; $('#add').onclick = () => personEdit(null);
  app.querySelectorAll('[data-id]').forEach(b => b.onclick = () => personEdit(persons.find(p => p.id === b.dataset.id)));
}
async function personEdit(p) {
  p = p ? { ...p } : { id: uid(), name: '', version: 'general', baseline: false, photo: null };
  app.innerHTML = `<div class="wrap"><div class="top"><h1>${p.name ? '編輯受測者' : '新增受測者'}</h1><button class="plain" id="back">返回</button></div>
    <div class="card"><label>姓名<input id="nm" value="${esc(p.name)}"></label>
    <label style="display:block;margin-top:10px">預設版本<select id="vr"><option value="general">一般版</option><option value="friendly" ${p.version === 'friendly' ? 'selected' : ''}>友善版</option></select></label>
    <label style="display:block;margin-top:10px"><input type="checkbox" id="bl" style="width:auto" ${p.baseline ? 'checked' : ''}> 基準示範者（熟練同仁，數據作為一般作業員基準）</label>
    <div style="margin-top:10px">照片<div class="row"><img id="ph" src="${p.photo || ''}" style="width:110px;height:110px;object-fit:cover;border-radius:10px;background:var(--accent2);flex:none">
      <label class="ghost" style="display:grid;place-items:center;background:var(--accent2);color:var(--accent);border-radius:var(--r);min-height:48px;font-weight:600">拍照／選照片<input id="pf" type="file" accept="image/*" capture="user" style="display:none"></label></div></div></div>
    <div class="row"><button id="sv">儲存</button>${(await DB.get('persons', p.id)) ? '<button class="danger" id="dl">刪除</button>' : ''}</div></div>`;
  $('#back').onclick = personList;
  $('#pf').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    const img = await createImageBitmap(f); const c = document.createElement('canvas'), s = Math.min(img.width, img.height); c.width = c.height = 240;
    c.getContext('2d').drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, 240, 240); p.photo = c.toDataURL('image/jpeg', 0.8); $('#ph').src = p.photo;
  };
  $('#sv').onclick = async () => { p.name = $('#nm').value.trim(); if (!p.name) return toast('請輸入姓名'); p.version = $('#vr').value; p.baseline = $('#bl').checked; await DB.put('persons', p); toast('已儲存'); personList(); };
  $('#dl') && ($('#dl').onclick = async () => { if (await confirmBox(`刪除「${p.name}」？（過去的檢測紀錄會保留）`, '刪除')) { await DB.del('persons', p.id); personList(); } });
}

const LABELS = {
  liftHoldSec: '提重站立秒數', armsHoldSec: '手臂貼耳維持秒數', squatTarget: '蹲起目標次數', sweepPoseSec: '掃把＋畚箕姿勢秒數', sweepTwoSec: '雙手掃把秒數', mopHandsSec: '拖地雙手動作秒數', washMaxSec: '清洗脫水最長秒數', squatMaxSec: '蹲起最長秒數', debrisMaxSec: '掃地範圍最長秒數', mopPathMaxSec: '拖地範圍最長秒數', attBSec: '專注小測驗秒數', attBIntervalGeneral: '專注測驗出圖間隔(一般版,秒)', attBIntervalFriendly: '專注測驗出圖間隔(友善版,秒)', interruptMinSec: '干擾最早出現(秒)', interruptMaxSec: '干擾最晚出現(秒)',
  washBandCm: '拖把柄兩色標距離(公分)', washVerticalDeg: '好神拖垂直容許角度(度)', mopHeadCm: '好神拖拖把寬度(公分)', broomWidthCm: '掃把頭寬度(公分)', repeatGood: '重複率「很棒」門檻(0~1)', repeatPoor: '重複率「需要支持」門檻(0~1)', coverGood: '覆蓋率「很棒」門檻(0~1)', idleEndSec: '停止作業後自動結束(秒)', coachGapSec: '語音指導最短間隔(秒)',
};
async function settingsView() {
  const keys = Object.keys(A.DEFAULTS);
  const main = keys.filter(k => LABELS[k]), adv = keys.filter(k => !LABELS[k]);
  const field = k => `<label style="display:block;margin:8px 0">${esc(LABELS[k] || k)}<span class="mute">（預設 ${A.DEFAULTS[k]}）</span><input data-k="${k}" type="number" step="any" inputmode="decimal" value="${CFG[k]}"></label>`;
  app.innerHTML = `<div class="wrap"><div class="top"><h1>參數設定</h1><button class="plain" id="back">返回後台</button></div>
    <div class="card">${main.map(field).join('')}</div><details class="card"><summary>進階判定門檻</summary>${adv.map(field).join('')}</details>
    <div class="row"><button id="sv">儲存</button><button class="ghost" id="rs">全部恢復預設</button></div></div>`;
  $('#back').onclick = admin;
  $('#sv').onclick = async () => { const o = {}; for (const i of app.querySelectorAll('[data-k]')) { const v = parseFloat(i.value); if (!Number.isFinite(v) || v < 0) return toast(`「${LABELS[i.dataset.k] || i.dataset.k}」數值不正確`); o[i.dataset.k] = v; } if (o.interruptMinSec > o.interruptMaxSec) return toast('干擾最早時間不可大於最晚時間'); await setKv('settings', o); await loadCfg(); toast('已儲存'); admin(); };
  $('#rs').onclick = async () => { if (await confirmBox('全部恢復預設值？')) { await setKv('settings', {}); await loadCfg(); settingsView(); } };
}

// ---------- 場地校正 ----------
async function calibrate(site) {
  site = site ? JSON.parse(JSON.stringify(site)) : { id: uid(), name: '', zone: null, colors: {} };
  const name = site.name || await new Promise(res => { const m = modal(`<h2>場地名稱</h2><input id="sn" placeholder="例如：健身房"><div class="row" style="margin-top:10px"><button class="ghost" id="snN">取消</button><button id="snY">下一步</button></div>`); m.querySelector('#snN').onclick = () => { m.remove(); res(null); }; m.querySelector('#snY').onclick = () => { const v = m.querySelector('#sn').value.trim(); if (v) { m.remove(); res(v); } }; });
  if (!name) return admin();
  site.name = name;
  Stage.show('場地校正：' + name);
  try { await Cam.start(); await Pose.init(Stage.msg); } catch (e) { Stage.hide(); toast('無法啟動：' + e.message, 3500); return admin(); }
  let mode = 'view', taps = [], unTap = null, colorKey = null;
  const sizes = { w: site.zone?.wCm || 200, h: site.zone?.hCm || 150 };
  const menu = () => {
    Stage.msg(mode === 'view' ? '請先關閉「人物置中」（控制中心）。檢查全身入鏡、光線、地面範圍與色標框' : '');
    Stage.buttons([
      ['設定地面四角', () => startCorners()],
      ['設定水桶位置', () => { mode = 'bucket'; Stage.msg('把好神拖水桶放在要擺的位置，點一下水桶中央'); }],
      ['色標取樣', async () => { const k = await choose('要取樣哪一個？請先把物品放在畫面中', Object.entries(MARK).map(([k, v]) => v)); if (!k) return; colorKey = Object.keys(MARK).find(x => MARK[x] === k); mode = 'color'; Stage.msg(`點一下畫面上的「${k}」`); }],
      ['儲存', async () => { const sites = await getSites(); const i = sites.findIndex(x => x.id === site.id); if (i >= 0) sites[i] = site; else sites.push(site); await setKv('sites', sites); await setKv('siteId', site.id); Stage.hide(); unTap?.(); toast('場地已儲存'); admin(); }],
      ['取消', () => { Stage.hide(); unTap?.(); admin(); }, 'danger'],
    ]);
  };
  const startCorners = async () => {
    const m = modal(`<h2>地面範圍實際大小</h2><div class="row"><label>寬(公分)<input id="zw" type="number" value="${sizes.w}"></label><label>長(公分)<input id="zh" type="number" value="${sizes.h}"></label></div><p class="mute">接著依序點畫面上膠帶框的四個角：左上 → 右上 → 右下 → 左下</p><div class="row"><button id="zok">開始點選</button></div>`);
    await new Promise(r => m.querySelector('#zok').onclick = r);
    sizes.w = +m.querySelector('#zw').value || 200; sizes.h = +m.querySelector('#zh').value || 150; m.remove();
    taps = []; mode = 'corners'; Stage.msg('點第 1 個角：畫面上的左上');
  };
  unTap = frameTap(p => {
    if (mode === 'corners') {
      taps.push(p);
      if (taps.length < 4) Stage.msg(`點第 ${taps.length + 1} 個角：${['左上', '右上', '右下', '左下'][taps.length]}`);
      else { site.zone = { corners: taps.slice(), wCm: sizes.w, hCm: sizes.h }; taps = []; mode = 'view'; Stage.msg('地面範圍已設定'); }
    } else if (mode === 'bucket') {
      site.bucketBox = { x0: Math.max(0, p.x - 0.09), x1: Math.min(1, p.x + 0.09), y0: Math.max(0, p.y - 0.11), y1: Math.min(1, p.y + 0.11) }; mode = 'view'; Stage.msg('水桶位置已設定（請記得替「好神拖水桶」取色）');
    } else if (mode === 'color') {
      const g = grabSmall(); const c = A.sampleColor(g.data, g.w, g.h, Math.round(p.x * g.w), Math.round(p.y * g.h), 3);
      if (c.s < 0.25) { Stage.msg('這個位置顏色太淡，請用鮮豔色標再試一次'); return; }
      site.colors[colorKey] = c; mode = 'view'; Stage.msg(`已取樣「${MARK[colorKey]}」`);
    }
  });
  menu();
  Stage.startLoop((now, lm) => {
    const g = grabSmall();
    const marks = Object.entries(site.colors).map(([k, c]) => ({ p: A.trackColor(g.data, g.w, g.h, c), color: MCOLOR[k] }));
    const f = lm ? { lm: lm.map(p => ({ x: p.x, y: p.y, v: p.visibility ?? 1 })) } : null;
    const ok = f && A.bodyVisible(f);
    drawOverlay(octx, ov.width, ov.height, lm, { zone: site.zone, taps, marks, ok, boxes: site.bucketBox ? [site.bucketBox] : [] });
    Stage.info(lm ? (ok ? '全身入鏡 ✓' : '全身未完整入鏡') : '未偵測到人');
  });
}

// ---------- 示範影片 ----------
async function demoMenu() {
  const rows = []; for (const id of TEST_IDS) rows.push([id, !!(await DB.get('blobs', 'demo:' + id))]);
  app.innerHTML = `<div class="wrap"><div class="top"><h1>拍攝示範影片</h1><button class="plain" id="back">返回後台</button></div>
    <p class="mute">請熟練同仁在檢測區實際做一次。友善版會自動放慢 0.6 倍並逐步語音說明。</p>
    ${rows.map(([id, has]) => `<div class="card row"><div><b>${esc(TESTS[id].name)}</b><br><span class="mute">${has ? '已有示範影片' : '尚未拍攝'}</span></div>
      <button data-rec="${id}">${has ? '重拍' : '開始拍攝'}</button>${has ? `<button class="ghost" data-play="${id}">預覽</button>` : ''}<label class="ghost" style="display:grid;place-items:center;background:var(--accent2);color:var(--accent);border-radius:var(--r);min-height:48px;font-weight:600;padding:0 12px">匯入影片<input type="file" accept="video/*" data-imp="${id}" style="display:none"></label></div>`).join('')}</div>`;
  $('#back').onclick = admin;
  app.querySelectorAll('[data-rec]').forEach(b => b.onclick = () => demoRecord(b.dataset.rec));
  app.querySelectorAll('[data-play]').forEach(b => b.onclick = async () => { const blob = await DB.get('blobs', 'demo:' + b.dataset.play); const m = modal(`<video class="demo" controls playsinline autoplay></video><div class="row" style="margin-top:8px"><button class="danger" id="dd">刪除</button><button id="dc">關閉</button></div>`); m.querySelector('video').src = URL.createObjectURL(blob); m.querySelector('#dc').onclick = () => m.remove(); m.querySelector('#dd').onclick = async () => { await DB.del('blobs', 'demo:' + b.dataset.play); m.remove(); demoMenu(); }; });
  app.querySelectorAll('[data-imp]').forEach(i => i.onchange = async e => { const f = e.target.files[0]; if (!f) return; await DB.put('blobs', f, 'demo:' + i.dataset.imp); toast('已匯入'); demoMenu(); });
}
async function demoRecord(id) {
  Stage.show('示範：' + TESTS[id].name); $('#frame').classList.remove('nomirror');
  try { await Cam.start(); } catch (e) { Stage.hide(); toast('無法啟動鏡頭：' + e.message, 3500); return demoMenu(); }
  octx.clearRect(0, 0, ov.width, ov.height);
  let rec = null, t0 = 0, timer = null;
  const idle = () => { Stage.msg('準備好後按「開始拍攝」'); Stage.buttons([['開始拍攝', start], ['取消', () => { Stage.hide(); demoMenu(); }, 'danger']]); };
  const start = async () => {
    for (let c = 3; c > 0; c--) { $('#count').textContent = c; beep(660); await sleep(900); } $('#count').textContent = ''; beep(1100, 0.3);
    rec = new Rec(Cam.stream); rec.start(); t0 = performance.now(); Stage.msg('');
    timer = setInterval(() => Stage.info(`● 錄影中 ${Math.floor((performance.now() - t0) / 1000)} 秒`), 500);
    Stage.buttons([['停止', stop]]);
  };
  const stop = async () => {
    clearInterval(timer); const blob = await rec.stop(); Stage.hide();
    const m = modal(`<h2>預覽示範影片</h2><video class="demo" controls playsinline autoplay></video><div class="row" style="margin-top:8px"><button class="ghost" id="rt">重拍</button><button id="ok">設為正式示範影片</button></div>`);
    m.querySelector('video').src = URL.createObjectURL(blob);
    m.querySelector('#rt').onclick = () => { m.remove(); demoRecord(id); };
    m.querySelector('#ok').onclick = async () => { await DB.put('blobs', blob, 'demo:' + id); m.remove(); toast('已儲存'); demoMenu(); };
  };
  idle();
}

// ---------- 鏡頭與效能測試 ----------
async function camTest() {
  Stage.show('鏡頭與效能測試');
  try { await Cam.start(); await Pose.init(Stage.msg); } catch (e) { Stage.hide(); toast('無法啟動：' + e.message, 3500); return admin(); }
  Stage.msg('');
  Stage.buttons([['結束', () => { Stage.hide(); admin(); }]]);
  Stage.startLoop((now, lm, wl) => {
    drawOverlay(octx, ov.width, ov.height, lm, {});
    if (lm && wl) { const f = { lm: lm.map(p => ({ x: p.x, y: p.y, v: p.visibility })), w: wl }; Stage.info(`${Cam.W}×${Cam.H}　膝 ${Math.round(A.kneeAngle(f))}°　軀幹 ${Math.round(A.trunkFlex(f))}°　${A.bodyVisible(f) ? '全身 ✓' : '未全身'}`); }
    else Stage.info(`${Cam.W}×${Cam.H}　未偵測到人`);
  });
}

// ================= 啟動 =================
(async () => {
  try {
    await DB.open(); await loadCfg();
    try { await navigator.storage?.persist?.(); } catch { }
    if (!(await kv('pwd', null))) await setKv('pwd', '000000');
    home();
  } catch (e) { app.innerHTML = `<div class="wrap"><h1>無法啟動</h1><p>${esc(e.message)}</p></div>`; }
})();
window.__app = { A, DB, TESTS, home, review, admin };
