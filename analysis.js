// 竹夢園 產能初評系統 — 分析核心（純函式，可在瀏覽器與 Node 執行）
// 座標慣例：lm[i] = {x,y,v} 影像正規化座標(0~1)；w[i] = {x,y,z} 世界座標(公尺, y 向下, 原點在髖中心)
// frame = { t: 秒, lm: [...33], w: [...33] }；clip.W/H = 影像寬高(像素)

export const IDX = { nose: 0, lEar: 7, rEar: 8, lSh: 11, rSh: 12, lEl: 13, rEl: 14, lWr: 15, rWr: 16, lHip: 23, rHip: 24, lKn: 25, rKn: 26, lAn: 27, rAn: 28 };
export const KEEP = [0, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];

export const LEVELS = ['很棒', '加油', '需要支持'];

// 所有門檻初始值（健身房試測後校準；後台可改）
export const DEFAULTS = {
  liftHoldSec: 20,
  armsHoldSec: 30,
  sweepPoseSec: 30,
  sweepTwoSec: 30,
  mopHandsSec: 30,
  washMaxSec: 60,
  squatTarget: 8,
  squatMaxSec: 90,
  debrisMaxSec: 180,
  mopPathMaxSec: 180,
  attBSec: 180,
  attBIntervalGeneral: 1.5,
  attBIntervalFriendly: 2.5,
  attBTargetRatio: 0.2,
  interruptMinSec: 20,
  interruptMaxSec: 40,
  // 蹲起
  squatStandKnee: 155,
  squatDescendKnee: 140,
  squatFullKnee: 100,
  bendTrunk: 60,
  bendKnee: 130,
  squatCvGood: 0.2,
  // 提重
  liftStoopTrunk: 60,
  liftStoopKnee: 150,
  liftSquatKnee: 120,
  liftSwayGoodCm: 3,
  liftTiltGoodDeg: 5,
  // 手臂貼耳
  armFlexMin: 160,
  armElbowMin: 150,
  // 掃地
  dustpanFloorRatio: 0.08,
  twoHandConsistGood: 0.8,
  twoHandConsistPoor: 0.5,
  debrisThresh: 170,
  debrisMinAreaCm2: 0.3,
  debrisBigAreaCm2: 8,
  debrisEdgeCm: 20,
  debrisMarginCm: 30,
  debrisResidGood: 0.05,
  debrisResidPoor: 0.25,
  // 好神拖
  washBandCm: 60,
  washVerticalDeg: 10,
  washMinPressCm: 8,
  washFastCmS: 200,
  washSlowCmS: 40,
  mopHeadCm: 30,
  mopSpacingGoodCm: 25,
  mopMinStrokeCm: 40,
  mopDiagRatio: 0.35,
  mopCoverGood: 0.9,
  mopCoverPoor: 0.7,
  // 專注
  attBOmitGood: 0.1,
  attBCommitGood: 0.1,
  attBPoor: 0.3,
  attAResumeGood: 5,
  attAResumePoor: 15,
  // v2 軌跡覆蓋
  broomWidthCm: 25,
  revisitSec: 0.8,
  repeatGood: 0.4,
  repeatPoor: 0.15,
  coverGood: 0.9,
  coverPoor: 0.7,
  idleEndSec: 6,
  coachGapSec: 5,
};

// ---------- 基礎數學 ----------
const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: (a.z || 0) - (b.z || 0) });
const dot = (a, b) => a.x * b.x + a.y * b.y + (a.z || 0) * (b.z || 0);
const len = a => Math.sqrt(dot(a, a));
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: ((a.z || 0) + (b.z || 0)) / 2 });
const deg = r => r * 180 / Math.PI;
export function angleAt(a, b, c) {
  const u = sub(a, b), v = sub(c, b);
  const d = len(u) * len(v);
  if (!d) return NaN;
  return deg(Math.acos(Math.max(-1, Math.min(1, dot(u, v) / d))));
}
export const median = arr => { const a = arr.filter(Number.isFinite).sort((x, y) => x - y); if (!a.length) return NaN; const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };
export const mean = arr => { const a = arr.filter(Number.isFinite); return a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN; };
export const std = arr => { const a = arr.filter(Number.isFinite); if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const r1 = x => Number.isFinite(x) ? Math.round(x * 10) / 10 : null;
const r2 = x => Number.isFinite(x) ? Math.round(x * 100) / 100 : null;
const pct = x => Number.isFinite(x) ? Math.round(x * 100) : null;

// 影像像素座標
const px = (p, W, H) => ({ x: p.x * W, y: p.y * H, z: 0 });
const vis = (f, i, th = 0.5) => f.lm && f.lm[i] && (f.lm[i].v ?? 1) >= th;

// ---------- 姿勢量測 ----------
export function kneeAngle(f) {
  const w = f.w; if (!w) return NaN;
  const l = angleAt(w[IDX.lHip], w[IDX.lKn], w[IDX.lAn]);
  const r = angleAt(w[IDX.rHip], w[IDX.rKn], w[IDX.rAn]);
  return mean([l, r]);
}
export function trunkFlex(f) { // 軀幹與垂直線夾角（度）
  const w = f.w; if (!w) return NaN;
  const v = sub(mid(w[IDX.lSh], w[IDX.rSh]), mid(w[IDX.lHip], w[IDX.rHip]));
  const up = { x: 0, y: -1, z: 0 };
  return deg(Math.acos(Math.max(-1, Math.min(1, dot(v, up) / (len(v) || 1)))));
}
export function trunkSagittal(f) { // 正值=往後仰（離開鏡頭），負值=往前傾
  const w = f.w; if (!w) return NaN;
  const v = sub(mid(w[IDX.lSh], w[IDX.rSh]), mid(w[IDX.lHip], w[IDX.rHip]));
  return deg(Math.atan2(v.z, -v.y));
}
export function legLenPx(f, W, H) {
  const lm = f.lm;
  const l = len(sub(px(lm[IDX.lHip], W, H), px(lm[IDX.lAn], W, H)));
  const r = len(sub(px(lm[IDX.rHip], W, H), px(lm[IDX.rAn], W, H)));
  return mean([l, r]);
}
export function pxPerM(frames, W, H) { // 以腿長換算 像素/公尺
  const vals = [];
  for (const f of frames) {
    if (!f.w || !f.lm) continue;
    const wl = mean([len(sub(f.w[IDX.lHip], f.w[IDX.lAn])), len(sub(f.w[IDX.rHip], f.w[IDX.rAn]))]);
    const pl = legLenPx(f, W, H);
    if (wl > 0.3 && pl > 10) vals.push(pl / wl);
  }
  return median(vals);
}
export function shoulderFlex(f, side) { // 上臂與軀幹夾角，180=手臂貼耳朝上
  const w = f.w; if (!w) return NaN;
  const s = side === 'l' ? IDX.lSh : IDX.rSh, e = side === 'l' ? IDX.lEl : IDX.rEl, h = side === 'l' ? IDX.lHip : IDX.rHip;
  return angleAt(w[e], w[s], w[h]);
}
export function elbowExt(f, side) {
  const w = f.w; if (!w) return NaN;
  const s = side === 'l' ? IDX.lSh : IDX.rSh, e = side === 'l' ? IDX.lEl : IDX.rEl, wr = side === 'l' ? IDX.lWr : IDX.rWr;
  return angleAt(w[s], w[e], w[wr]);
}
export function bodyVisible(f, idxs = [11, 12, 23, 24, 25, 26, 27, 28], th = 0.5) {
  if (!f || !f.lm) return false;
  return idxs.every(i => vis(f, i, th) && f.lm[i].x > 0.01 && f.lm[i].x < 0.99 && f.lm[i].y > 0.01 && f.lm[i].y < 0.99);
}

// 壓縮／還原（只存需要的關節點）
export function compactFrame(t, lm, w) {
  const o = { t: Math.round(t * 1000) / 1000, l: [], w: [] };
  for (const i of KEEP) {
    const p = lm[i]; o.l.push(+p.x.toFixed(4), +p.y.toFixed(4), +(p.visibility ?? p.v ?? 1).toFixed(2));
    const q = w ? w[i] : null; o.w.push(q ? +q.x.toFixed(4) : 0, q ? +q.y.toFixed(4) : 0, q ? +q.z.toFixed(4) : 0);
  }
  return o;
}
export function expandFrame(c) {
  const lm = new Array(33), w = new Array(33);
  KEEP.forEach((i, k) => {
    lm[i] = { x: c.l[k * 3], y: c.l[k * 3 + 1], v: c.l[k * 3 + 2] };
    w[i] = { x: c.w[k * 3], y: c.w[k * 3 + 1], z: c.w[k * 3 + 2] };
  });
  return { t: c.t, lm, w };
}

function levelFrom(good, poor) { return good ? 0 : poor ? 2 : 1; }

// ---------- 1. 蹲下起立 ----------
export function analyzeSquat(frames, W, H, cfg = DEFAULTS) {
  const reps = [], events = [];
  let state = 'up', cur = null, bend = null, lastUpT = null;
  let stallStart = null;
  const pauses = [];
  for (let k = 0; k < frames.length; k++) {
    const f = frames[k];
    if (!f.w || !f.lm) continue;
    const knee = kneeAngle(f), trunk = trunkFlex(f);
    if (!Number.isFinite(knee)) continue;
    const hipY = mean([f.lm[IDX.lHip].y, f.lm[IDX.rHip].y]), kneeY = mean([f.lm[IDX.lKn].y, f.lm[IDX.rKn].y]);
    const hipBelow = hipY >= kneeY - 0.01;
    const leg = legLenPx(f, W, H);
    // 彎腰代替蹲下
    if (!bend && trunk >= cfg.bendTrunk && knee >= cfg.bendKnee) bend = { t0: f.t };
    if (bend && trunk < 30) { bend.t1 = f.t; events.push({ t: bend.t0, type: 'bend', label: '以彎腰代替蹲下' }); bend = null; }
    if (state === 'up') {
      if (knee < cfg.squatDescendKnee) {
        state = 'down';
        cur = { t0: lastUpT ?? f.t, minKnee: knee, full: false, hand: false, bendAtBottom: false };
        if (lastUpT != null && f.t - lastUpT > 2 && reps.length) pauses.push({ t: lastUpT, dur: f.t - lastUpT });
      } else if (knee >= cfg.squatStandKnee) lastUpT = f.t;
    }
    if (state === 'down') {
      if (knee < cur.minKnee) { cur.minKnee = knee; cur.bottomT = f.t; cur.bendAtBottom = trunk >= cfg.bendTrunk && knee >= cfg.bendKnee; }
      if (knee <= cfg.squatFullKnee || hipBelow) cur.full = true;
      // 手扶膝蓋或地面
      for (const [wr, kn] of [[IDX.lWr, IDX.lKn], [IDX.rWr, IDX.rKn], [IDX.lWr, IDX.rKn], [IDX.rWr, IDX.lKn]]) {
        if (!vis(f, wr, 0.4)) continue;
        const d = len(sub(px(f.lm[wr], W, H), px(f.lm[kn], W, H)));
        if (d < 0.15 * leg && knee < 120) cur.hand = true;
      }
      for (const wr of [IDX.lWr, IDX.rWr]) if (vis(f, wr, 0.4) && f.lm[wr].y > mean([f.lm[IDX.lAn].y, f.lm[IDX.rAn].y]) - 0.05) cur.hand = true;
      // 卡住
      const prev = frames[k - 1];
      if (prev && prev.w) {
        const dk = Math.abs(kneeAngle(prev) - knee);
        if (dk < 1.5) { stallStart ??= f.t; } else { if (stallStart != null && f.t - stallStart > 2) pauses.push({ t: stallStart, dur: f.t - stallStart }); stallStart = null; }
      }
      if (knee >= cfg.squatStandKnee) {
        state = 'up'; cur.t1 = f.t; cur.dur = cur.t1 - cur.t0; lastUpT = f.t; stallStart = null;
        const ok = cur.full && !cur.bendAtBottom;
        cur.valid = ok;
        reps.push(cur);
        events.push({ t: cur.t0, type: ok ? 'rep' : 'half', label: ok ? `第 ${reps.filter(r => r.valid).length} 次完整蹲下` : (cur.bendAtBottom ? '彎腰代償，不計次' : '未蹲到底（半蹲），不計次') });
        if (cur.hand) events.push({ t: cur.bottomT ?? cur.t0, type: 'hand', label: '手扶支撐' });
        cur = null;
      }
    }
  }
  if (bend) events.push({ t: bend.t0, type: 'bend', label: '以彎腰代替蹲下' });
  const valid = reps.filter(r => r.valid);
  const durs = valid.map(r => r.dur);
  const cv = durs.length >= 2 ? std(durs) / mean(durs) : NaN;
  const base = median(durs.slice(0, 3));
  let slowFrom = null;
  valid.forEach((r, i) => { if (slowFrom == null && i >= 3 && r.dur > base * 1.3) slowFrom = i + 1; });
  const handCount = reps.filter(r => r.hand).length;
  const bendCount = events.filter(e => e.type === 'bend').length;
  const halfCount = reps.filter(r => !r.valid).length;
  const notes = [];
  if (bendCount) notes.push(`偵測到 ${bendCount} 次以彎腰代替蹲下（撿垃圾習慣）`);
  if (slowFrom) notes.push(`第 ${slowFrom} 次開始明顯變慢`);
  const n = valid.length;
  const level = levelFrom(n >= cfg.squatTarget && handCount === 0 && bendCount === 0 && !(cv > cfg.squatCvGood), n < cfg.squatTarget / 2 || handCount >= 3);
  return {
    level, notes, events: events.sort((a, b) => a.t - b.t),
    metrics: { '完整次數': `${n} / ${cfg.squatTarget}`, '每次平均秒數': r1(mean(durs)), '節奏變異(%)': pct(cv), '手扶支撐次數': handCount, '半蹲次數': halfCount, '彎腰代償次數': bendCount, '停頓次數(>2秒)': pauses.length },
    raw: { reps, pauses, valid: n }
  };
}

// ---------- 2. 雙手提重原地站立 ----------
export function analyzeLift(frames, W, H, cfg = DEFAULTS) {
  const F = frames.filter(f => f.w && f.lm);
  const events = [], notes = [];
  if (!F.length) return { level: 2, notes: ['沒有偵測到人體'], events, metrics: {}, raw: {} };
  const ankleY = f => mean([f.lm[IDX.lAn].y, f.lm[IDX.rAn].y]);
  const wristY = f => mean([f.lm[IDX.lWr].y, f.lm[IDX.rWr].y]);
  const hipY = f => mean([f.lm[IDX.lHip].y, f.lm[IDX.rHip].y]);
  const kneeY = f => mean([f.lm[IDX.lKn].y, f.lm[IDX.rKn].y]);
  const upright = f => kneeAngle(f) >= cfg.squatStandKnee && trunkFlex(f) <= 25;
  // 找提起前最低點（手最靠近地面）
  let firstUp = -1;
  for (let i = 0; i < F.length; i++) {
    if (wristY(F[i]) > kneeY(F[i])) { // 手低於膝 → 正在拿袋子
      for (let j = i; j < F.length; j++) if (upright(F[j]) && wristY(F[j]) < kneeY(F[j]) && wristY(F[j]) > hipY(F[j]) - 0.02) { firstUp = j; break; }
      break;
    }
  }
  let pickIdx = -1, best = -1;
  const searchEnd = firstUp >= 0 ? firstUp : F.length;
  for (let i = 0; i < searchEnd; i++) { const y = wristY(F[i]); if (y > best) { best = y; pickIdx = i; } }
  let style = '未偵測到', pickKnee = NaN, pickTrunk = NaN;
  if (pickIdx >= 0 && best > kneeY(F[pickIdx])) {
    pickKnee = kneeAngle(F[pickIdx]); pickTrunk = trunkFlex(F[pickIdx]);
    style = pickKnee <= cfg.liftSquatKnee ? '蹲下提起' : (pickTrunk >= cfg.liftStoopTrunk && pickKnee >= cfg.liftStoopKnee ? '彎腰提起' : '半蹲半彎');
    events.push({ t: F[pickIdx].t, type: style === '彎腰提起' ? 'warn' : 'info', label: `提起姿勢：${style}` });
    if (style === '彎腰提起') notes.push('彎腰拱背提起，有下背受傷風險');
  }
  // 站立維持
  let held = 0, holdT0 = null, dropT = null, endT = null;
  const hold = [];
  if (firstUp >= 0) {
    holdT0 = F[firstUp].t;
    events.push({ t: holdT0, type: 'info', label: '開始站立計時' });
    for (let j = firstUp; j < F.length; j++) {
      const f = F[j];
      if (f.t - holdT0 > cfg.liftHoldSec) { endT = holdT0 + cfg.liftHoldSec; break; }
      if (wristY(f) > kneeY(f) + 0.03 || wristY(f) > ankleY(f) - 0.08) { dropT = f.t; events.push({ t: dropT, type: 'warn', label: '提前放下' }); break; }
      hold.push(f);
    }
    held = Math.min(cfg.liftHoldSec, ((dropT ?? endT ?? F[F.length - 1].t) - holdT0));
  }
  const scale = pxPerM(F, W, H) / 100; // 像素/公分
  const hx = hold.map(f => mean([f.lm[IDX.lHip].x, f.lm[IDX.rHip].x]) * W / scale);
  const sway = std(hx), swayRange = hx.length ? Math.max(...hx) - Math.min(...hx) : NaN;
  const tilt = mean(hold.map(f => { const a = px(f.lm[IDX.lSh], W, H), b = px(f.lm[IDX.rSh], W, H); return Math.abs(deg(Math.atan2(b.y - a.y, Math.abs(b.x - a.x) || 1e-6))); }));
  const lean = mean(hold.map(trunkSagittal));
  if (lean > 10) notes.push('站立時軀幹後仰代償');
  if (tilt > cfg.liftTiltGoodDeg * 2) notes.push('雙肩明顯高低不平');
  const full = held >= cfg.liftHoldSec - 0.3;
  const level = levelFrom(full && style === '蹲下提起' && sway <= cfg.liftSwayGoodCm && tilt <= cfg.liftTiltGoodDeg,
    held < cfg.liftHoldSec / 2 || (style === '彎腰提起' && sway > cfg.liftSwayGoodCm * 2));
  return {
    level, notes, events,
    metrics: { '提起姿勢': style, '提起時膝角(度)': r1(pickKnee), '提起時軀幹前傾(度)': r1(pickTrunk), '站立秒數': `${r1(held) ?? 0} / ${cfg.liftHoldSec}`, '重心晃動(公分,標準差)': r1(sway), '重心晃動範圍(公分)': r1(swayRange), '雙肩傾斜(度)': r1(tilt), '軀幹後仰(度)': r1(lean) },
    raw: { held, holdT0, dropT }
  };
}

// ---------- 3. 手臂貼緊耳朵 ----------
export function armsCorrect(f, cfg = DEFAULTS) {
  if (!f.w || !f.lm) return false;
  const lf = shoulderFlex(f, 'l'), rf = shoulderFlex(f, 'r'), le = elbowExt(f, 'l'), re = elbowExt(f, 'r');
  const above = f.lm[IDX.lWr].y < f.lm[IDX.nose].y && f.lm[IDX.rWr].y < f.lm[IDX.nose].y;
  return lf >= cfg.armFlexMin && rf >= cfg.armFlexMin && le >= cfg.armElbowMin && re >= cfg.armElbowMin && above;
}
export function analyzeArms(frames, W, H, cfg = DEFAULTS) {
  const F = frames.filter(f => f.w && f.lm);
  const events = [], notes = [];
  let start = -1, run = 0;
  for (let i = 0; i < F.length; i++) {
    if (armsCorrect(F[i], cfg)) { if (run === 0) run = F[i].t; if (F[i].t - run >= 0.5) { start = F.findIndex(f => f.t >= run); break; } } else run = 0;
  }
  if (start < 0) return { level: 2, notes: ['未能做出雙手高舉貼耳姿勢'], events, metrics: { '正確姿勢維持(%)': 0, '正確姿勢秒數': 0 }, raw: { start: null } };
  const t0 = F[start].t, t1 = t0 + cfg.armsHoldSec;
  events.push({ t: t0, type: 'info', label: '開始計時' });
  const win = F.filter(f => f.t >= t0 && f.t <= t1);
  let good = 0, drops = 0, firstDrop = null, badSince = null, wasGood = true;
  for (let i = 1; i < win.length; i++) {
    const dt = win[i].t - win[i - 1].t, ok = armsCorrect(win[i], cfg);
    if (ok) { good += dt; badSince = null; wasGood = true; }
    else {
      badSince ??= win[i].t;
      if (wasGood && win[i].t - badSince >= 0.5) { drops++; wasGood = false; firstDrop ??= badSince; events.push({ t: badSince, type: 'warn', label: '手臂放下或彎曲' }); }
    }
  }
  const lastT = win.length ? win[win.length - 1].t : t0;
  const covered = Math.min(cfg.armsHoldSec, lastT - t0);
  const ratio = good / cfg.armsHoldSec;
  const lf = mean(win.map(f => shoulderFlex(f, 'l'))), rf = mean(win.map(f => shoulderFlex(f, 'r')));
  const lean = mean(win.map(trunkSagittal));
  // 貼耳程度：手肘與耳朵水平距離 / 肩寬
  const tight = mean(win.map(f => {
    const sw = Math.abs(f.lm[IDX.lSh].x - f.lm[IDX.rSh].x) || 1e-6;
    return (Math.abs(f.lm[IDX.lEl].x - f.lm[IDX.lEar].x) + Math.abs(f.lm[IDX.rEl].x - f.lm[IDX.rEar].x)) / 2 / sw;
  }));
  if (Math.abs(lf - rf) > 10) notes.push(`左右手高度不對稱（相差 ${r1(Math.abs(lf - rf))} 度）`);
  if (lean > 10) notes.push('以身體後仰代償手臂高度');
  if (covered < cfg.armsHoldSec - 0.5) notes.push(`錄影在 ${r1(covered)} 秒結束`);
  const level = levelFrom(ratio >= 0.9, ratio < 0.5);
  return {
    level, notes, events,
    metrics: { '正確姿勢維持(%)': pct(ratio), '正確姿勢秒數': `${r1(good)} / ${cfg.armsHoldSec}`, '放下次數': drops, '第一次放下(秒)': firstDrop != null ? r1(firstDrop - t0) : '無', '左肩角度(度)': r1(lf), '右肩角度(度)': r1(rf), '貼耳程度(越小越貼)': r2(tight), '軀幹後仰(度)': r1(lean) },
    raw: { t0, ratio }
  };
}

// ---------- 單應矩陣（地面公分 ↔ 影像） ----------
function solve(A, b) { // 高斯消去
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    if (Math.abs(M[c][c]) < 1e-12) return null;
    for (let r = 0; r < n; r++) if (r !== c) { const k = M[r][c] / M[c][c]; for (let j = c; j <= n; j++) M[r][j] -= k * M[c][j]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}
export function homography(src, dst) { // src[i] → dst[i]，各 4 點
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i], { x: u, y: v } = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  const h = solve(A, b); if (!h) return null;
  return [...h, 1];
}
export function applyH(h, p) { const d = h[6] * p.x + h[7] * p.y + h[8]; return { x: (h[0] * p.x + h[1] * p.y + h[2]) / d, y: (h[3] * p.x + h[4] * p.y + h[5]) / d }; }
// zone: { corners:[{x,y}...4 影像正規化, 順序 左上 右上 右下 左下(以地面看)], wCm, hCm }
export function zoneH(zone) {
  const src = [{ x: 0, y: 0 }, { x: zone.wCm, y: 0 }, { x: zone.wCm, y: zone.hCm }, { x: 0, y: zone.hCm }];
  return { toImg: homography(src, zone.corners), toFloor: homography(zone.corners, src) };
}

// ---------- 色標追蹤 ----------
export function rgb2hsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d) { if (mx === r) h = ((g - b) / d) % 6; else if (mx === g) h = (b - r) / d + 2; else h = (r - g) / d + 4; h *= 60; if (h < 0) h += 360; }
  return { h, s: mx ? d / mx : 0, v: mx };
}
export function sampleColor(data, w, h, cx, cy, rad = 4) { // 以點擊位置取樣
  const hs = [], ss = [], vs = [];
  for (let y = Math.max(0, cy - rad); y <= Math.min(h - 1, cy + rad); y++)
    for (let x = Math.max(0, cx - rad); x <= Math.min(w - 1, cx + rad); x++) {
      const i = (y * w + x) * 4, c = rgb2hsv(data[i], data[i + 1], data[i + 2]); hs.push(c.h); ss.push(c.s); vs.push(c.v);
    }
  // 色相取圓形平均
  const sx = mean(hs.map(a => Math.cos(a * Math.PI / 180))), sy = mean(hs.map(a => Math.sin(a * Math.PI / 180)));
  let hh = deg(Math.atan2(sy, sx)); if (hh < 0) hh += 360;
  return { h: hh, s: median(ss), v: median(vs), tolH: 18, minS: Math.max(0.25, median(ss) * 0.55), minV: Math.max(0.2, median(vs) * 0.45) };
}
export function trackColor(data, w, h, c, minPx = 6, step = 1) {
  let n = 0, sx = 0, sy = 0, x0 = w, x1 = 0, y0 = h, y1 = 0;
  for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) {
    const i = (y * w + x) * 4, q = rgb2hsv(data[i], data[i + 1], data[i + 2]);
    if (q.s < c.minS || q.v < c.minV) continue;
    let dh = Math.abs(q.h - c.h); if (dh > 180) dh = 360 - dh;
    if (dh > c.tolH) continue;
    n++; sx += x; sy += y; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (n < minPx) return null;
  return { x: sx / n / w, y: sy / n / h, x0: x0 / w, x1: x1 / w, y0: y0 / h, y1: y1 / h, n };
}

// ---------- 紙屑計數（白色紙屑、黑色地板） ----------
// gray: 影像亮度 Uint8 (iw*ih)；以單應矩陣取樣成俯視格（1 格 = 1 公分）
export function warpGray(gray, iw, ih, toImg, wCm, hCm, margin) {
  const W = Math.round(wCm + 2 * margin), H = Math.round(hCm + 2 * margin), out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = applyH(toImg, { x: x - margin + 0.5, y: y - margin + 0.5 });
    const u = Math.round(p.x * iw), v = Math.round(p.y * ih);
    out[y * W + x] = (u >= 0 && v >= 0 && u < iw && v < ih) ? gray[v * iw + u] : 0;
  }
  return { img: out, W, H, margin };
}
export function blobs(img, W, H, thresh, minArea) {
  const seen = new Uint8Array(W * H), out = [], stack = [];
  for (let s = 0; s < W * H; s++) {
    if (seen[s] || img[s] < thresh) continue;
    let n = 0, sx = 0, sy = 0; stack.push(s); seen[s] = 1;
    while (stack.length) {
      const p = stack.pop(), x = p % W, y = (p / W) | 0; n++; sx += x; sy += y;
      for (const q of [p - 1, p + 1, p - W, p + W]) {
        if (q < 0 || q >= W * H) continue;
        if ((q === p - 1 && x === 0) || (q === p + 1 && x === W - 1)) continue;
        if (!seen[q] && img[q] >= thresh) { seen[q] = 1; stack.push(q); }
      }
    }
    if (n >= minArea) out.push({ x: sx / n, y: sy / n, area: n });
  }
  return out;
}
export function countDebris(warped, wCm, hCm, cfg = DEFAULTS) {
  const { img, W, H, margin } = warped;
  const bs = blobs(img, W, H, cfg.debrisThresh, cfg.debrisMinAreaCm2).filter(b => b.area <= 400); // 排除過大的亮物（鞋子、衣物）
  const res = { inside: [], outside: [] };
  for (const b of bs) {
    const x = b.x - margin, y = b.y - margin;
    const inside = x >= 0 && y >= 0 && x <= wCm && y <= hCm;
    const edge = inside && (x < cfg.debrisEdgeCm || y < cfg.debrisEdgeCm || x > wCm - cfg.debrisEdgeCm || y > hCm - cfg.debrisEdgeCm);
    const o = { x, y, area: b.area, big: b.area >= cfg.debrisBigAreaCm2, edge };
    (inside ? res.inside : res.outside).push(o);
  }
  const s = arr => ({ total: arr.length, big: arr.filter(b => b.big).length, small: arr.filter(b => !b.big).length, edge: arr.filter(b => b.edge).length });
  return { inside: s(res.inside), outside: s(res.outside), list: res };
}
export function spread(list) { // 紙屑分布範圍（公分，質心平均距離）
  if (list.length < 2) return 0;
  const cx = mean(list.map(b => b.x)), cy = mean(list.map(b => b.y));
  return mean(list.map(b => Math.hypot(b.x - cx, b.y - cy)));
}
export function analyzeDebris(before, after, spreadSeries, cfg = DEFAULTS) {
  const notes = [], events = [];
  const b = before.inside, a = after.inside;
  const cap = (x, y) => y ? Math.min(1, x / y) : NaN;
  const resid = cap(a.total, b.total);
  const residBig = cap(a.big, b.big), residSmall = cap(a.small, b.small);
  const residEdge = cap(a.edge, b.edge);
  const out = Math.max(0, after.outside.total - before.outside.total);
  // 集中效率：每秒範圍是否穩定縮小
  let dec = 0, tot = 0;
  for (let i = 1; i < spreadSeries.length; i++) { const d = spreadSeries[i].s - spreadSeries[i - 1].s; if (Math.abs(d) > 1) { tot++; if (d < 0) dec++; } }
  const conc = tot ? dec / tot : NaN;
  if (residEdge > resid + 0.15) notes.push('邊角殘留明顯多於中央，角落意識不足');
  if (out > 0) notes.push(`有 ${out} 片紙屑掃出檢測框`);
  if (conc < 0.5) notes.push('集中過程範圍忽大忽小，掃法較零散');
  const level = levelFrom(resid <= cfg.debrisResidGood && !(residEdge > 0.1) && out === 0, resid > cfg.debrisResidPoor);
  return {
    level, notes, events,
    metrics: { '掃前紙屑(大/小)': `${b.big} / ${b.small}`, '掃後殘留(大/小)': `${a.big} / ${a.small}`, '總殘留率(%)': pct(resid), '大紙片殘留率(%)': pct(residBig), '小紙屑殘留率(%)': pct(residSmall), '邊角殘留率(%)': pct(residEdge), '掃出界(片)': out, '集中效率(%)': pct(conc) },
    raw: { resid, conc }
  };
}

// ---------- 掃地：單手掃把＋畚箕姿勢 ----------
export function analyzeSweepPose(frames, W, H, dustTrack, cfg = DEFAULTS) {
  const F = frames.filter(f => f.w && f.lm);
  const notes = [], events = [];
  const trunk = F.map(trunkFlex), knee = F.map(kneeAngle);
  let seen = 0, near = 0, leftHand = 0, rightHand = 0;
  for (const f of F) {
    const d = nearestTrack(dustTrack, f.t); if (!d) continue; seen++;
    const ankle = Math.max(f.lm[IDX.lAn].y, f.lm[IDX.rAn].y), leg = legLenPx(f, W, H) / H;
    if (d.y1 >= ankle - cfg.dustpanFloorRatio * leg * 2) near++;
    const dl = Math.hypot(f.lm[IDX.lWr].x - d.x, f.lm[IDX.lWr].y - d.y), dr = Math.hypot(f.lm[IDX.rWr].x - d.x, f.lm[IDX.rWr].y - d.y);
    if (dl < dr) leftHand++; else rightHand++;
  }
  const overFlex = F.length ? F.filter((f, i) => trunk[i] > 60 && knee[i] > 150).length / F.length : NaN;
  const nearR = seen ? near / seen : NaN, seenR = F.length ? seen / F.length : 0;
  if (seenR < 0.5) notes.push('畚箕色標偵測不足，請就服員看影片確認');
  if (nearR < 0.8) notes.push('畚箕常離開地面');
  if (overFlex > 0.3) notes.push('常以彎腰代替蹲低');
  const level = seenR < 0.5 ? 1 : levelFrom(nearR >= 0.8 && overFlex <= 0.3, nearR < 0.5 || overFlex > 0.6);
  return {
    level, notes, events,
    metrics: { '畚箕偵測率(%)': pct(seenR), '畚箕貼地(%)': pct(nearR), '拿畚箕的手': leftHand + rightHand ? (leftHand >= rightHand ? '左手' : '右手') : '未偵測', '軀幹前傾平均(度)': r1(mean(trunk)), '軀幹前傾最大(度)': r1(Math.max(...trunk.filter(Number.isFinite), 0)), '過度彎腰(%)': pct(overFlex) },
    raw: { nearR, seenR }
  };
}
export function nearestTrack(track, t, tol = 0.2) {
  if (!track || !track.length) return null;
  let lo = 0, hi = track.length - 1;
  while (lo < hi) { const m = (lo + hi) >> 1; if (track[m].t < t) lo = m + 1; else hi = m; }
  let best = null, bd = tol;
  for (const k of [lo - 1, lo]) { const p = track[k]; if (p && p.p && Math.abs(p.t - t) <= bd) { bd = Math.abs(p.t - t); best = p.p; } }
  return best;
}

// 依位移方向切出來回筆畫
export function strokes(series, key, minAmp) {
  const s = series.filter(p => Number.isFinite(p[key]));
  if (s.length < 3) return [];
  // 平滑
  const sm = s.map((p, i) => ({ ...p, v: mean(s.slice(Math.max(0, i - 2), i + 3).map(q => q[key])) }));
  const out = []; let start = 0, dir = 0, ext = 0;
  for (let i = 1; i < sm.length; i++) {
    const d = sm[i].v - sm[ext].v;
    if (dir === 0) { if (Math.abs(sm[i].v - sm[start].v) >= minAmp) { dir = Math.sign(sm[i].v - sm[start].v); ext = i; } continue; }
    if (Math.sign(d) === dir || d === 0) { if ((sm[i].v - sm[ext].v) * dir > 0) ext = i; }
    if ((sm[ext].v - sm[i].v) * dir >= minAmp) { out.push({ i0: start, i1: ext, dir, pts: sm.slice(start, ext + 1) }); start = ext; ext = i; dir = -dir; }
  }
  if (dir !== 0 && Math.abs(sm[ext].v - sm[start].v) >= minAmp) out.push({ i0: start, i1: ext, dir, pts: sm.slice(start, ext + 1) });
  return out;
}

// ---------- 掃地：雙手掃把 ----------
export function analyzeSweepTwo(frames, W, H, broomTrack, cfg = DEFAULTS) {
  const F = frames.filter(f => f.w && f.lm);
  const notes = [], events = [];
  const handGap = mean(F.map(f => { const sw = Math.abs(f.lm[IDX.lSh].x - f.lm[IDX.rSh].x) || 1e-6; return Math.hypot(f.lm[IDX.lWr].x - f.lm[IDX.rWr].x, (f.lm[IDX.lWr].y - f.lm[IDX.rWr].y) * H / W) / sw; }));
  const scale = pxPerM(F, W, H) / 100;
  const pts = (broomTrack || []).filter(p => p.p).map(p => ({ t: p.t, x: p.p.x * W, y: p.p.y * H }));
  const st = strokes(pts, 'x', Math.max(8, 10 * (scale || 1)));
  const floorY = pts.length ? Math.max(...pts.map(p => p.y)) : 0;
  const leg = median(F.map(f => legLenPx(f, W, H)));
  const low = st.filter(s => mean(s.pts.map(p => p.y)) >= floorY - 0.12 * leg);
  const pos = low.filter(s => s.dir > 0).length, neg = low.length - pos;
  const consist = low.length ? Math.max(pos, neg) / low.length : NaN;
  const amp = mean(st.map(s => Math.abs(s.pts[s.pts.length - 1].x - s.pts[0].x) / (scale || 1)));
  const durs = st.map(s => s.pts[s.pts.length - 1].t - s.pts[0].t);
  const cv = durs.length > 2 ? std(durs) / mean(durs) : NaN;
  if (pts.length < F.length * 0.5) notes.push('掃把色標偵測不足，請就服員看影片確認');
  if (consist < cfg.twoHandConsistPoor) notes.push('來回亂揮，方向不一致');
  const level = pts.length < F.length * 0.5 ? 1 : levelFrom(consist >= cfg.twoHandConsistGood, consist < cfg.twoHandConsistPoor);
  return {
    level, notes, events,
    metrics: { '揮掃次數': st.length, '貼地揮掃次數': low.length, '方向一致性(%)': pct(consist), '平均揮幅(公分)': r1(amp), '節奏變異(%)': pct(cv), '雙手間距(肩寬倍數)': r2(handGap) },
    raw: { consist }
  };
}

// ---------- 好神拖：清洗脫水 ----------
export function analyzeWash(frames, W, H, topTrack, botTrack, cfg = DEFAULTS) {
  const notes = [], events = [];
  const series = [];
  for (const p of topTrack || []) {
    if (!p.p) continue;
    const b = nearestTrack(botTrack, p.t); if (!b) continue;
    const dx = (p.p.x - b.x) * W, dy = (p.p.y - b.y) * H;
    series.push({ t: p.t, y: p.p.y * H, ang: Math.abs(deg(Math.atan2(dx, -dy))), lenPx: Math.hypot(dx, dy) });
  }
  if (series.length < 5) return { level: 1, notes: ['拖把色標偵測不足，請就服員看影片確認'], events, metrics: { '下壓次數': 0 }, raw: {} };
  const pxPerCm = median(series.filter(s => s.ang < 15).map(s => s.lenPx)) / cfg.washBandCm || median(series.map(s => s.lenPx)) / cfg.washBandCm;
  const st = strokes(series, 'y', cfg.washMinPressCm * pxPerCm).filter(s => s.dir > 0); // y 變大 = 往下壓
  const presses = st.map(s => {
    const t0 = s.pts[0].t, depth = (s.pts[s.pts.length - 1].v - s.pts[0].v) / pxPerCm;
    let vmax = 0; for (let i = 1; i < s.pts.length; i++) { const dt = s.pts[i].t - s.pts[i - 1].t; if (dt > 0) vmax = Math.max(vmax, (s.pts[i].v - s.pts[i - 1].v) / pxPerCm / dt); }
    const angBefore = median(series.filter(q => q.t >= t0 - 0.3 && q.t <= t0 + 0.05).map(q => q.ang));
    const angDuring = median(series.filter(q => q.t >= t0 && q.t <= s.pts[s.pts.length - 1].t).map(q => q.ang));
    const vertical = angBefore <= cfg.washVerticalDeg;
    const speed = vmax > cfg.washFastCmS ? '過快' : vmax < cfg.washSlowCmS ? '過慢' : '適中';
    events.push({ t: t0, type: vertical ? 'info' : 'warn', label: `下壓：${vertical ? '已直立' : `未直立（${r1(angBefore)}°）`}，速度${speed}` });
    return { t0, depth, vmax, angBefore, angDuring, vertical, speed };
  });
  const vr = presses.length ? presses.filter(p => p.vertical).length / presses.length : NaN;
  const fast = presses.filter(p => p.speed === '過快').length;
  if (vr < 0.8) notes.push('拖把未與水桶垂直就下壓，容易造成脫水籃與拖把桿損壞');
  if (fast) notes.push(`有 ${fast} 次下壓過快、過猛`);
  const level = presses.length === 0 ? 2 : levelFrom(vr >= 0.8 && fast === 0, vr < 0.5);
  return {
    level, notes, events,
    metrics: { '下壓次數': presses.length, '與水桶垂直下壓(%)': pct(vr), '下壓前平均傾斜(度)': r1(mean(presses.map(p => p.angBefore))), '下壓過程平均傾斜(度)': r1(mean(presses.map(p => p.angDuring))), '平均下壓深度(公分)': r1(mean(presses.map(p => p.depth))), '平均最快速度(公分/秒)': r1(mean(presses.map(p => p.vmax))), '過快次數': fast, '過慢次數': presses.filter(p => p.speed === '過慢').length },
    raw: { presses }
  };
}

// ---------- 好神拖：拖地雙手動作 ----------
function distToSeg(p, a, b) { const vx = b.x - a.x, vy = b.y - a.y, l2 = vx * vx + vy * vy || 1e-9; let t = ((p.x - a.x) * vx + (p.y - a.y) * vy) / l2; t = Math.max(0, Math.min(1, t)); return Math.hypot(p.x - a.x - t * vx, p.y - a.y - t * vy); }
export function analyzeMopHands(frames, W, H, topTrack, headTrack, cfg = DEFAULTS) {
  const F = frames.filter(f => f.w && f.lm);
  const notes = [], events = [];
  let seen = 0, two = 0;
  for (const f of F) {
    const a = nearestTrack(topTrack, f.t), b = nearestTrack(headTrack, f.t); if (!a || !b) continue; seen++;
    const leg = legLenPx(f, W, H);
    const A = { x: a.x * W, y: a.y * H }, B = { x: b.x * W, y: b.y * H };
    const dl = distToSeg(px(f.lm[IDX.lWr], W, H), A, B), dr = distToSeg(px(f.lm[IDX.rWr], W, H), A, B);
    if (dl < 0.15 * leg && dr < 0.15 * leg) two++;
  }
  const trunk = F.map(trunkFlex), knee = F.map(kneeAngle);
  const overFlex = F.length ? F.filter((f, i) => trunk[i] > 60 && knee[i] > 150).length / F.length : NaN;
  const twoR = seen ? two / seen : NaN, seenR = F.length ? seen / F.length : 0;
  const hp = (headTrack || []).filter(p => p.p).map(p => ({ t: p.t, x: p.p.x * W }));
  const st = strokes(hp, 'x', 15);
  if (seenR < 0.5) notes.push('拖把色標偵測不足，請就服員看影片確認');
  if (twoR < 0.8) notes.push('常以單手拖地');
  if (overFlex > 0.3) notes.push('過度彎腰');
  const level = seenR < 0.5 ? 1 : levelFrom(twoR >= 0.8 && overFlex <= 0.3, twoR < 0.5);
  return {
    level, notes, events,
    metrics: { '色標偵測率(%)': pct(seenR), '雙手握柄(%)': pct(twoR), '推拉次數': st.length, '軀幹前傾平均(度)': r1(mean(trunk)), '過度彎腰(%)': pct(overFlex) },
    raw: { twoR, seenR }
  };
}

// ---------- 好神拖：拖地軌跡（閃電型） ----------
export function analyzeMopPath(path, zone, cfg = DEFAULTS) {
  const notes = [], events = [];
  const P = path.filter(p => Number.isFinite(p.x) && p.x > -20 && p.y > -20 && p.x < zone.wCm + 20 && p.y < zone.hCm + 20);
  if (P.length < 10) return { level: 2, notes: ['拖把頭軌跡不足，請就服員看影片確認'], events, metrics: {}, raw: { path: P } };
  let sx = 0, sy = 0; for (let i = 1; i < P.length; i++) { sx += Math.abs(P[i].x - P[i - 1].x); sy += Math.abs(P[i].y - P[i - 1].y); }
  const ax = sx >= sy ? 'x' : 'y', cx = ax === 'x' ? 'y' : 'x';
  const st = strokes(P, ax, cfg.mopMinStrokeCm);
  const rows = st.map((s, i) => {
    const disp = Math.abs(s.pts[s.pts.length - 1][ax] - s.pts[0][ax]);
    const cross = s.pts.map(p => p[cx]);
    const crossRange = Math.max(...cross) - Math.min(...cross);
    const diag = crossRange / (disp || 1);
    let rev = 0; const cs = strokes(s.pts, cx, 10); rev = cs.length;
    const lightning = diag > cfg.mopDiagRatio || rev >= 2;
    return { n: i + 1, t: s.pts[0].t, pos: median(cross), disp, diag, lightning };
  });
  const gaps = [];
  for (let i = 1; i < rows.length; i++) gaps.push(Math.abs(rows[i].pos - rows[i - 1].pos));
  rows.forEach(r => { if (r.lightning) events.push({ t: r.t, type: 'warn', label: `第 ${r.n} 排閃電型` }); });
  gaps.forEach((g, i) => { if (g > cfg.mopSpacingGoodCm) events.push({ t: rows[i + 1].t, type: 'warn', label: `第 ${i + 1}～${i + 2} 排間距 ${r1(g)} 公分，中間漏拖` }); });
  // 覆蓋率：5 公分格
  const cell = 5, gw = Math.ceil(zone.wCm / cell), gh = Math.ceil(zone.hCm / cell), cov = new Uint8Array(gw * gh), rad = cfg.mopHeadCm / 2;
  const mark = (x, y) => { for (let j = Math.max(0, Math.floor((y - rad) / cell)); j <= Math.min(gh - 1, Math.floor((y + rad) / cell)); j++) for (let i = Math.max(0, Math.floor((x - rad) / cell)); i <= Math.min(gw - 1, Math.floor((x + rad) / cell)); i++) if (Math.hypot((i + 0.5) * cell - x, (j + 0.5) * cell - y) <= rad) cov[j * gw + i] = 1; };
  for (let i = 0; i < P.length; i++) {
    mark(P[i].x, P[i].y);
    if (i) { const d = Math.hypot(P[i].x - P[i - 1].x, P[i].y - P[i - 1].y), n = Math.ceil(d / 3); if (d < 80) for (let k = 1; k < n; k++) mark(P[i - 1].x + (P[i].x - P[i - 1].x) * k / n, P[i - 1].y + (P[i].y - P[i - 1].y) * k / n); }
  }
  const coverage = cov.reduce((s, v) => s + v, 0) / cov.length;
  // 漏拖區塊（≥100 平方公分 = 4 格）
  const holes = blobs(cov.map(v => v ? 0 : 255), gw, gh, 128, 4).length;
  const light = rows.filter(r => r.lightning).length, lightR = rows.length ? light / rows.length : NaN;
  const avgGap = mean(gaps);
  if (light) notes.push(`${light} 排為閃電型拖法`);
  if (holes) notes.push(`有 ${holes} 塊漏拖區`);
  const level = levelFrom(coverage >= cfg.mopCoverGood && !(avgGap > cfg.mopSpacingGoodCm) && lightR <= 0.1, coverage < cfg.mopCoverPoor || lightR > 0.3);
  return {
    level, notes, events: events.sort((a, b) => a.t - b.t),
    metrics: { '排數': rows.length, '第1與第2排間距(公分)': r1(gaps[0]), '平均排距(公分)': r1(avgGap), '最大排距(公分)': gaps.length ? r1(Math.max(...gaps)) : null, '排距變異(%)': gaps.length > 1 ? pct(std(gaps) / avgGap) : null, '閃電型排數': light, '覆蓋率(%)': pct(coverage), '漏拖區塊': holes },
    raw: { rows, gaps, coverage, cov: Array.from(cov), gw, gh, cell, path: P }
  };
}

// ---------- 專注力 B ----------
export function analyzeAttB(trials, cfg = DEFAULTS) {
  const T = trials.filter(t => !t.practice);
  const tg = T.filter(t => t.target), nt = T.filter(t => !t.target);
  const omit = tg.length ? tg.filter(t => !t.tapped).length / tg.length : NaN;
  const commit = nt.length ? nt.filter(t => t.tapped).length / nt.length : NaN;
  const hits = tg.filter(t => t.tapped && Number.isFinite(t.rt));
  const half = T.length ? T[Math.floor(T.length / 2)].t : 0;
  const rt1 = mean(hits.filter(t => t.t < half).map(t => t.rt)), rt2 = mean(hits.filter(t => t.t >= half).map(t => t.rt));
  const notes = [];
  if (rt2 > rt1 * 1.2) notes.push('後半段反應明顯變慢');
  const level = levelFrom(omit <= cfg.attBOmitGood && commit <= cfg.attBCommitGood, omit > cfg.attBPoor || commit > cfg.attBPoor);
  return { level, notes, events: [], metrics: { '目標圖數': tg.length, '漏點(%)': pct(omit), '誤點(%)': pct(commit), '平均反應(秒)': r2(mean(hits.map(t => t.rt))), '前半段反應(秒)': r2(rt1), '後半段反應(秒)': r2(rt2) }, raw: { omit, commit } };
}

// ---------- 專注力 A（作業中干擾） ----------
function activitySeries(frames, W, H) {
  const out = [];
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1], b = frames[i]; if (!a.lm || !b.lm) continue;
    const dt = b.t - a.t; if (dt <= 0) continue;
    const sw = Math.abs(b.lm[IDX.lSh].x - b.lm[IDX.rSh].x) || 0.05;
    const mv = (Math.hypot(b.lm[IDX.lWr].x - a.lm[IDX.lWr].x, b.lm[IDX.lWr].y - a.lm[IDX.lWr].y) + Math.hypot(b.lm[IDX.rWr].x - a.lm[IDX.rWr].x, b.lm[IDX.rWr].y - a.lm[IDX.rWr].y)) / 2 / sw / dt;
    const sx = (b.lm[IDX.lSh].x + b.lm[IDX.rSh].x) / 2;
    const head = Math.abs(b.lm[IDX.nose].x - sx) / sw; // 轉頭時鼻子偏離肩中線
    out.push({ t: b.t, a: mv, head });
  }
  // 1 秒移動平均
  return out.map((p, i) => ({ t: p.t, head: p.head, a: mean(out.filter(q => q.t > p.t - 1 && q.t <= p.t).map(q => q.a)) }));
}
export function analyzeAttA(frames, W, H, tInt, cfg = DEFAULTS) {
  const F = frames.filter(f => f.lm);
  const notes = [], events = [];
  const act = activitySeries(F, W, H);
  if (!act.length) return { level: 1, notes: ['資料不足'], events, metrics: {}, raw: {} };
  const base = median(act.filter(p => p.t >= tInt - 10 && p.t < tInt).map(p => p.a));
  const overall = median(act.map(p => p.a));
  // 整段停頓 >5 秒
  let idle = 0, idleSince = null, headAway = 0;
  for (let i = 0; i < act.length; i++) {
    const p = act[i], dt = i ? p.t - act[i - 1].t : 0;
    if (p.head > 0.35) headAway += dt;
    if (p.a < 0.2 * overall) { idleSince ??= p.t; } else { if (idleSince != null && p.t - idleSince > 5) idle++; idleSince = null; }
  }
  let resume = NaN, resumed = false;
  if (tInt != null && Number.isFinite(base) && base > 0) {
    events.push({ t: tInt, type: 'info', label: '播放干擾聲' });
    let okSince = null, disturbed = false;
    for (const p of act.filter(q => q.t >= tInt)) {
      const working = p.a >= 0.6 * base && p.head <= 0.35;
      if (!working) disturbed = true;
      if (working) { okSince ??= p.t; if (p.t - okSince >= 1) { resume = disturbed ? okSince - tInt : 0; resumed = true; break; } } else okSince = null;
    }
    if (resumed) events.push({ t: tInt + resume, type: 'info', label: `回到工作（${r1(resume)} 秒）` });
    else { notes.push('干擾後未回到工作'); events.push({ t: tInt, type: 'warn', label: '干擾後未回到工作' }); }
  } else notes.push('干擾前未在作業，無法判斷');
  const level = !resumed ? 2 : levelFrom(resume <= cfg.attAResumeGood, resume > cfg.attAResumePoor);
  return { level, notes, events, metrics: { '回到工作(秒)': resumed ? r1(resume) : '未回到', '停頓超過5秒(次)': idle, '頭轉離作業(秒)': r1(headAway) }, raw: { resume, resumed } };
}

// ================= v2：軌跡覆蓋與重複率 =================
// 以工具寬度（掃把頭／好神拖拖把）在地面畫出的軌跡，計算每一格被經過幾次。
// 同一格在 revisitSec 秒內連續被經過只算一次（避免停在原地被重複計算）。
export class PassMap {
  constructor(wCm, hCm, widthCm, revisitSec = 0.8, cell = 5) {
    this.wCm = wCm; this.hCm = hCm; this.cell = cell; this.rad = widthCm / 2; this.revisit = revisitSec;
    this.gw = Math.ceil(wCm / cell); this.gh = Math.ceil(hCm / cell);
    this.counts = new Uint16Array(this.gw * this.gh); this.last = new Float64Array(this.gw * this.gh).fill(-1e9);
    this.prev = null; this.length = 0;
  }
  stamp(x, y, t) {
    const c = this.cell, r = this.rad;
    for (let j = Math.max(0, Math.floor((y - r) / c)); j <= Math.min(this.gh - 1, Math.floor((y + r) / c)); j++)
      for (let i = Math.max(0, Math.floor((x - r) / c)); i <= Math.min(this.gw - 1, Math.floor((x + r) / c)); i++) {
        if (Math.hypot((i + 0.5) * c - x, (j + 0.5) * c - y) > r) continue;
        const k = j * this.gw + i;
        if (t - this.last[k] > this.revisit) this.counts[k]++;
        this.last[k] = t;
      }
  }
  add(t, x, y) {
    const p = this.prev;
    if (p && t - p.t < 0.6) {
      const d = Math.hypot(x - p.x, y - p.y);
      if (d > 80) { this.prev = { t, x, y }; return; } // 跳點：視為重新開始
      const n = Math.max(1, Math.ceil(d / 2));
      for (let k = 1; k <= n; k++) this.stamp(p.x + (x - p.x) * k / n, p.y + (y - p.y) * k / n, p.t + (t - p.t) * k / n);
      this.length += d;
    } else this.stamp(x, y, t);
    this.prev = { t, x, y };
  }
  stats() {
    const n = this.counts.length; let c1 = 0, c2 = 0, sum = 0;
    for (const v of this.counts) { if (v >= 1) { c1++; sum += v; } if (v >= 2) c2++; }
    return { coverage: c1 / n, repeat: c2 / n, meanPass: c1 ? sum / c1 : 0 };
  }
}
export function contactPath(track, toFloor, zone, tol = 5) {
  const out = []; let prev = null;
  for (const q of track || []) {
    if (!q.p) continue;
    const p = applyH(toFloor, { x: q.p.x, y: q.p.y1 });
    if (!Number.isFinite(p.x) || p.x < -tol || p.y < -tol || p.x > zone.wCm + tol || p.y > zone.hCm + tol) continue;
    if (prev && q.t > prev.t && Math.hypot(p.x - prev.x, p.y - prev.y) / (q.t - prev.t) > 400) continue; // 速度不合理（偵測跳動）
    prev = { t: q.t, x: p.x, y: p.y }; out.push(prev);
  }
  return out;
}
export function analyzeCoverage(path, zone, cfg = DEFAULTS, kind = 'sweep') {
  const width = kind === 'mop' ? cfg.mopHeadCm : cfg.broomWidthCm;
  const pm = new PassMap(zone.wCm, zone.hCm, width, cfg.revisitSec);
  for (const p of path) pm.add(p.t, p.x, p.y);
  const st = pm.stats();
  const notes = [], events = [];
  const holes = blobs(Array.from(pm.counts, v => v ? 0 : 255), pm.gw, pm.gh, 128, 4).length;
  const dur = path.length ? path[path.length - 1].t - path[0].t : 0;
  const word = kind === 'mop' ? '拖' : '掃';
  if (path.length < 10) notes.push(`${kind === 'mop' ? '拖把頭' : '掃把頭'}軌跡不足，請就服員看影片確認`);
  if (holes) notes.push(`有 ${holes} 塊漏${word}區`);
  if (st.repeat < cfg.repeatPoor) notes.push(`重複${word}過的範圍偏少，清潔品質不足`);
  let light = 0, rows = [];
  if (kind === 'mop' && path.length >= 10) { const r = analyzeMopPath(path, zone, cfg); rows = r.raw.rows || []; light = rows.filter(x => x.lightning).length; if (light) notes.push(`${light} 排為閃電型拖法`); rows.forEach(x => { if (x.lightning) events.push({ t: x.t, type: 'warn', label: `第 ${x.n} 排閃電型` }); }); }
  const level = path.length < 10 ? 2 : levelFrom(st.repeat >= cfg.repeatGood && st.coverage >= cfg.coverGood, st.repeat < cfg.repeatPoor || st.coverage < cfg.coverPoor);
  const metrics = { [`重複${word}過範圍(%)`]: pct(st.repeat), '覆蓋率(%)': pct(st.coverage), '平均經過次數': r1(st.meanPass), [`漏${word}區塊`]: holes, '軌跡總長(公尺)': r1(pm.length / 100), '作業時間(秒)': r1(dur) };
  if (kind === 'mop') metrics['閃電型排數'] = light;
  return { level, notes, events, metrics, raw: { counts: Array.from(pm.counts), gw: pm.gw, gh: pm.gh, cell: pm.cell, ...st } };
}
export function toolAngle(top, bot, W, H) { // 拖把柄與垂直線夾角（度）
  if (!top || !bot) return NaN;
  const dx = (top.x - bot.x) * W, dy = (top.y - bot.y) * H;
  return Math.abs(Math.atan2(dx, -dy) * 180 / Math.PI);
}
