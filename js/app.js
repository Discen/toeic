/* ===== TOEIC Quest 主逻辑 ===== */
const KEY = "toeic_quest_v1";
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.prototype.slice.call(r.querySelectorAll(s));
const pad = n => String(n).padStart(2, "0");
const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const rand = arr => arr[Math.floor(Math.random() * arr.length)];
const shuffle = arr => arr.map(v => [Math.random(), v]).sort((a, b) => a[0] - b[0]).map(v => v[1]);
// 兼容老浏览器：不依赖 structuredClone
const clone = obj => JSON.parse(JSON.stringify(obj));

const DEFAULT_STATE = {
  xp: 0, answered: 0, correct: 0, bestCombo: 0,
  days: {}, learned: {},
  wrong: [], mod: {}, mockBest: 0, mockCount: 0, mockHistory: [],
  starred: [], wrongSolved: [], dayAns: {},
  settings: { rate: 1, autoplay: true, sfx: true, contentUrl: "" },
  seenListen: [], seenRead: [], seenP1: [], seenP6: [],
  quizPool: []
};

let stateKey = KEY;
let state = clone(DEFAULT_STATE);
function normalizeState(raw) {
  const s = Object.assign(clone(DEFAULT_STATE), raw || {});
  s.settings = Object.assign({}, DEFAULT_STATE.settings, s.settings || {});
  s.wrong = Array.isArray(s.wrong) ? s.wrong : [];
  s.mod = s.mod || {};
  s.starred = Array.isArray(s.starred) ? s.starred : [];
  s.wrongSolved = Array.isArray(s.wrongSolved) ? s.wrongSolved : [];
  s.mockHistory = Array.isArray(s.mockHistory) ? s.mockHistory : [];
  s.dayAns = s.dayAns || {};
  s.seenListen = Array.isArray(s.seenListen) ? s.seenListen : [];
  s.seenRead = Array.isArray(s.seenRead) ? s.seenRead : [];
  s.seenP1 = Array.isArray(s.seenP1) ? s.seenP1 : [];
  s.seenP6 = Array.isArray(s.seenP6) ? s.seenP6 : [];
  return s;
}
function load() {
  try {
    const raw = localStorage.getItem(stateKey);
    if (!raw) return clone(DEFAULT_STATE);
    return normalizeState(JSON.parse(raw));
  } catch (e) { return clone(DEFAULT_STATE); }
}
let syncTimer = null;
function save() {
  try { localStorage.setItem(stateKey, JSON.stringify(state)); } catch (e) {}
  scheduleSync();
}

/* ---------- 云端同步 ---------- */
function canCloudSync() {
  return typeof Auth !== "undefined" && Auth.cloud && !Auth.isGuest();
}
function scheduleSync() {
  if (!canCloudSync()) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(pushProgress, 1200);
}
async function pushProgress() {
  if (!canCloudSync()) return false;
  try {
    const r = await fetch("/api/progress", {
      method: "PUT", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data: state })
    });
    const j = await r.json();
    return !!j.ok;
  } catch (e) { return false; }
}
async function pullProgress() {
  if (!canCloudSync()) return null;
  try {
    const r = await fetch("/api/progress", { credentials: "same-origin" });
    const j = await r.json();
    return j.ok ? j.data : null;
  } catch (e) { return null; }
}

/* ---------- 等级 ---------- */
const TITLES = ["新手", "实习生", "助理", "专员", "主管", "经理", "总监", "专家", "大师", "传奇"];
const PER_LEVEL = 200;
function levelInfo() {
  const lv = Math.floor(state.xp / PER_LEVEL) + 1;
  return { lv, cur: state.xp % PER_LEVEL, need: PER_LEVEL, title: TITLES[Math.min(lv - 1, TITLES.length - 1)] };
}
function refreshChips() {
  $("#chipXp").textContent = "⚡ " + state.xp;
  $("#chipStreak").textContent = "🔥 " + streakDays();
  $("#btnSound").textContent = state.settings.sfx ? "🔊" : "🔇";
}
function streakDays() {
  let n = 0, d = new Date();
  while (true) {
    const k = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    if ((state.days[k] || 0) > 0) { n++; d.setDate(d.getDate() - 1); }
    else if (n === 0 && k === todayKey()) { d.setDate(d.getDate() - 1); }
    else break;
    if (n > 3650) break;
  }
  return n;
}

/* ---------- 音效 ---------- */
let audioCtx = null;
function beep(freq, dur = .12, type = "sine", vol = .06) {
  if (!state.settings.sfx) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(vol, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(.0001, audioCtx.currentTime + dur);
    o.connect(g); g.connect(audioCtx.destination);
    o.start(); o.stop(audioCtx.currentTime + dur);
  } catch (e) {}
}
const sfxOk = () => { beep(660, .1, "triangle"); setTimeout(() => beep(990, .14, "triangle"), 90); };
const sfxNo = () => { beep(180, .2, "sawtooth", .05); };
const sfxTap = () => beep(440, .05, "sine", .03);

/* ---------- 语音朗读 ---------- */
const TTS = {
  voices: [],
  init() {
    if (!("speechSynthesis" in window)) return;
    const grab = () => { this.voices = speechSynthesis.getVoices() || []; };
    grab();
    speechSynthesis.onvoiceschanged = grab;
  },
  pick() {
    if (!this.voices.length) this.voices = speechSynthesis.getVoices() || [];
    const en = this.voices.filter(v => /^en/i.test(v.lang));
    return en.find(v => /Google US English|Samantha|Alex/i.test(v.name))
        || en.find(v => /en-US/i.test(v.lang)) || en[0] || null;
  },
  speak(text, rate = state.settings.rate, onend) {
    if (!("speechSynthesis" in window)) { toast("当前浏览器不支持朗读，请用 Chrome/Safari"); return; }
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "en-US"; u.rate = rate; u.pitch = 1;
    const v = this.pick(); if (v) u.voice = v;
    u.onend = () => onend && onend();
    u.onerror = () => onend && onend();
    speechSynthesis.speak(u);
  },
  stop() { if ("speechSynthesis" in window) speechSynthesis.cancel(); }
};

/* ---------- 音频播放（优先预生成 MP3，任何浏览器都能播） ---------- */
const Player = {
  el: null,
  ensure() {
    if (!this.el) {
      this.el = new Audio();
      this.el.preload = "auto";
    }
    return this.el;
  },
  /* src: mp3 路径；opts.text 用于逐级降级：本地 MP3 → 在线语音 → 系统语音合成 */
  play(src, opts, cb) {
    opts = opts || {};
    const done = cb || function () {};
    const el = this.ensure();
    const text = opts.text || "";
    let triedOnline = false;
    const speakFallback = () => {
      if (text && "speechSynthesis" in window) TTS.speak(text, opts.rate || 1, done);
      else done();
    };
    try { el.pause(); } catch (e) {}
    el.onplay = null; el.onended = null; el.onerror = null;
    el.src = src;
    el.playbackRate = opts.rate || 1;
    el.onended = () => done();
    el.onerror = () => {
      if (!triedOnline && text) {
        triedOnline = true;
        el.src = this.onlineUrl(text, opts.rate);
        const p2 = el.play();
        if (p2 && p2.catch) p2.catch(speakFallback);
        el.onerror = speakFallback;
        return;
      }
      speakFallback();
    };
    const p = el.play();
    if (p && p.catch) p.catch(() => {
      // 自动播放被拦截：标记为待点击，不报错
      done();
    });
  },
  onlineUrl(text, rate) {
    return "https://fanyi.baidu.com/gettts?lan=en&spd=" + (rate && rate < 1 ? 2 : 3) +
      "&source=web&text=" + encodeURIComponent(text);
  },
  speak(text, rate, cb) {
    this.play(this.onlineUrl(text, rate), { text: text, rate: rate }, cb);
  },
  stop() {
    if (this.el) { try { this.el.pause(); } catch (e) {} }
    TTS.stop();
  }
};

function speakWord(word, id) {
  if (!id) {
    const hit = VOCAB.filter(v => v.w.toLowerCase() === String(word).toLowerCase())[0];
    if (hit) id = hit.id;
  }
  // 前 60 词有本地 MP3；其余词走在线词典发音，失败再退回系统语音
  const local = id && id <= 60;
  const src = local
    ? `audio/w${pad(id)}.mp3`
    : `https://dict.youdao.com/dictvoice?le=eng&type=2&audio=${encodeURIComponent(word)}`;
  Player.play(src, { text: word });
}

/* ---------- 题库管理（更新题库无需重新发布） ---------- */
function mergeCustom(incoming) {
  const cur = Content.load();
  ["vocab", "listening", "reading", "grammar"].forEach(k => {
    const seen = {};
    cur[k].forEach(x => { seen[Content.normKey(k, x)] = 1; });
    incoming[k].forEach(x => {
      const key = Content.normKey(k, x);
      if (!key || seen[key]) return;
      seen[key] = 1;
      cur[k].push(x);
    });
  });
  return cur;
}

function applyAndRefresh(msg) {
  Content.cache = Content.load();
  const r = Content.apply();
  applyEdits();
  refreshChips();
  if (currentTab === "home" || currentTab === "vocab" || currentTab === "me") renderTab(currentTab);
  if (msg) toast(msg + "（+" + r.addedV + " 词 / +" + r.addedL + " 听力 / +" + r.addedG + " 语法 / +" + r.addedR + " 篇）");
}

function renderTab(name) {
  const routes = { home: renderHome, library: renderLibrary, listen: renderListen, read: renderRead, vocab: renderVocab, me: renderMe, wrong: renderWrong, stats: renderStats, mock: renderMock, ach: renderAch, account: renderAccount };
  (routes[name] || renderHome)();
}

/* ---------- 逐条编辑题库 ---------- */
const EDIT_KEY = "toeic_edits_v1";
const EDIT_KINDS = [
  ["listening", "听力"], ["part1", "Part 1 图片"],
  ["reading", "阅读"], ["part6", "Part 6 篇章"],
  ["grammar", "语法"], ["vocab", "词汇"]
];
function loadEdits() {
  try { return Object.assign({ upd: {}, add: {}, del: {} }, JSON.parse(localStorage.getItem(EDIT_KEY) || "{}")); }
  catch (e) { return { upd: {}, add: {}, del: {} }; }
}
function saveEdits(e) { try { localStorage.setItem(EDIT_KEY, JSON.stringify(e)); } catch (err) { toast("保存失败，存储空间可能不足"); } }
function arrOf(kind) {
  if (kind === "vocab") return VOCAB;
  if (kind === "listening") return LISTENING;
  if (kind === "reading") return READING;
  if (kind === "grammar") return GRAMMAR;
  if (kind === "part1") return typeof PART1 !== "undefined" ? PART1 : [];
  return typeof PART6 !== "undefined" ? PART6 : [];
}
function applyEdits() {
  const e = loadEdits();
  const upd = e.upd || {}, add = e.add || {}, del = e.del || {};
  const merge = (arr, kind) => {
    let out = arr.filter(x => (del[kind] || []).indexOf(x.id) < 0);
    out = out.map(x => (upd[kind] && upd[kind][x.id]) ? Object.assign({}, x, upd[kind][x.id]) : x);
    (add[kind] || []).forEach(x => { if (!out.some(y => y.id === x.id)) out.push(x); });
    return out;
  };
  VOCAB = merge(VOCAB, "vocab");
  LISTENING = merge(LISTENING, "listening");
  READING = merge(READING, "reading");
  GRAMMAR = merge(GRAMMAR, "grammar");
  if (typeof PART1 !== "undefined") PART1 = merge(PART1, "part1");
  if (typeof PART6 !== "undefined") PART6 = merge(PART6, "part6");
}
function newItem(kind) {
  const tag = Date.now().toString(36);
  if (kind === "vocab") return { id: "XW" + tag, w: "", ipa: "", pos: "n.", cn: "", ex: "", exCn: "", cat: "通用" };
  if (kind === "grammar") return { id: "XG" + tag, q: "", options: ["", "", "", ""], answer: 0, point: "", tip: "", words: [] };
  if (kind === "listening") return { id: "XL" + tag, part: "Part 2", level: 1, q: "选择最合适的应答", script: "", options: ["", "", "", ""], answer: 0, tip: "", words: [] };
  if (kind === "part1") return { id: "XP" + tag, part: "Part 1", scene: "office", level: 1, q: "看图，选出最符合图片的描述", options: ["", "", "", ""], answer: 0, tip: "", words: [] };
  if (kind === "part6") return {
    id: "X6" + tag, type: "内部通知", level: 1,
    passage: "在此粘贴短文，用 ___1___ ___2___ ___3___ ___4___ 标出四个空。",
    questions: [1, 2, 3, 4].map(n => ({ blank: n, options: ["", "", "", ""], answer: 0, tip: "", words: [] }))
  };
  return {
    id: "XR" + tag, type: "邮件", level: 1, passage: "",
    questions: [0, 1, 2].map(() => ({ q: "", options: ["", "", "", ""], answer: 0, tip: "", words: [] }))
  };
}
function itemPreview(kind, it) {
  if (kind === "vocab") return it.w + " " + (it.cn || "");
  if (kind === "grammar") return it.q || "(空题干)";
  if (kind === "listening") return it.script || "(空原文)";
  if (kind === "part1") return "场景 " + it.scene + " · " + (it.options && it.options[it.answer] || "");
  return (it.type || "") + " · " + String(it.passage || "").replace(/\s+/g, " ").slice(0, 40);
}
function ensureSheet() {
  let sheet = $("#sheet");
  if (!sheet) {
    sheet = document.createElement("div");
    sheet.id = "sheet"; sheet.className = "sheet";
    document.body.appendChild(sheet);
    sheet.addEventListener("click", e => { if (e.target === sheet) sheet.classList.remove("show"); });
  }
  return sheet;
}
function editorBack() {
  const sheet = ensureSheet();
  sheet.classList.remove("show");
  setTimeout(() => { contentSheet(); }, 60);
}
function openEditorList(kind) {
  const sheet = ensureSheet();
  const label = (EDIT_KINDS.filter(k => k[0] === kind)[0] || [kind, kind])[1];
  const arr = arrOf(kind);
  sheet.innerHTML = `
    <div class="box">
      <button class="close" id="edClose">×</button>
      <h3>编辑题库 · ${label}（${arr.length}）</h3>
      <div class="row" style="gap:8px;margin-bottom:10px">
        <button class="btn sm grow" id="edNew">＋ 新增一条</button>
        <button class="btn ghost sm" id="edBack">返回</button>
      </div>
      <input class="searchbar" id="edSearch" placeholder="搜索关键词">
      <div id="edList" style="margin-top:10px"></div>
    </div>`;
  requestAnimationFrame(() => sheet.classList.add("show"));
  $("#edClose").addEventListener("click", () => sheet.classList.remove("show"));
  $("#edBack").addEventListener("click", editorBack);
  $("#edNew").addEventListener("click", () => openItemForm(kind, newItem(kind), true));

  const renderList = () => {
    const kw = ($("#edSearch").value || "").trim().toLowerCase();
    const rows = arrOf(kind).filter(it => !kw || (itemPreview(kind, it) || "").toLowerCase().indexOf(kw) >= 0).slice(0, 60);
    const box = $("#edList");
    box.innerHTML = rows.length ? rows.map(it => `
      <div class="acc-row">
        <div class="grow" style="min-width:0">
          <div class="small" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(itemPreview(kind, it))}</div>
          <div class="small dim">${esc(it.id)}</div>
        </div>
        <button class="btn ghost sm" data-ed="${esc(it.id)}">编辑</button>
        <button class="btn ghost sm" data-eddel="${esc(it.id)}" style="color:var(--rose)">删</button>
      </div>`).join("") : `<p class="small dim">没有匹配的题目</p>`;
    $$("#edList [data-ed]").forEach(b => b.addEventListener("click", () => {
      const it = arrOf(kind).filter(x => x.id === b.dataset.ed)[0];
      if (it) openItemForm(kind, it, false);
    }));
    $$("#edList [data-eddel]").forEach(b => b.addEventListener("click", () => {
      if (!confirm("删除这条题目？删除后不会出现在练习里。")) return;
      const e = loadEdits();
      const id = b.dataset.eddel;
      const idx = (e.add[kind] || []).findIndex(x => x.id === id);
      if (idx >= 0) e.add[kind].splice(idx, 1);
      else { e.del[kind] = e.del[kind] || []; if (e.del[kind].indexOf(id) < 0) e.del[kind].push(id); }
      if (e.upd[kind]) delete e.upd[kind][id];
      saveEdits(e);
      refreshContent();
      toast("已删除");
      openEditorList(kind);
    }));
  };
  $("#edSearch").addEventListener("input", renderList);
  renderList();
}

function optInputs(prefix, options) {
  return (options || ["", "", "", ""]).map((o, i) =>
    `<input class="searchbar" data-opt="${prefix}${i}" value="${esc(o)}" placeholder="选项 ${"ABCD"[i]}">`).join("");
}
function ansSelect(prefix, answer) {
  return `<div class="small dim" style="margin:8px 0 4px">正确选项</div>
    <select class="searchbar" data-ans="${prefix}">${[0, 1, 2, 3].map(i => `<option value="${i}" ${Number(answer) === i ? "selected" : ""}>${"ABCD"[i]}</option>`).join("")}</select>`;
}

function openItemForm(kind, item, isNew) {
  const sheet = ensureSheet();
  const label = (EDIT_KINDS.filter(k => k[0] === kind)[0] || [kind, kind])[1];
  const it = clone(item);
  const L = (t) => `<div class="small dim" style="margin:12px 0 4px">${t}</div>`;
  const input = (id, val, ph) => `<input class="searchbar" id="${id}" value="${esc(val || "")}" placeholder="${ph || ""}">`;
  const area = (id, val, ph, h) => `<textarea id="${id}" placeholder="${ph || ""}" style="width:100%;min-height:${h || 90}px;background:#0d1424;border:1px solid var(--line);border-radius:12px;color:#dfe7fb;padding:10px;font-size:13px">${esc(val || "")}</textarea>`;
  let body = "";

  if (kind === "vocab") {
    body = L("单词") + input("edW", it.w) + L("音标") + input("edIpa", it.ipa, "/ˈwɜːrd/") +
      L("词性") + input("edPos", it.pos, "n. / v. / adj.") + L("中文释义") + input("edCn", it.cn) +
      L("例句") + area("edEx", it.ex, "", 70) + L("例句翻译") + input("edExCn", it.exCn);
  } else if (kind === "grammar") {
    body = L("题干（用 ___ 表示空格）") + area("edQ", it.q) + L("四个选项") + optInputs("g", it.options) +
      ansSelect("g", it.answer) + L("考点（可选）") + input("edPoint", it.point) + L("解析") + area("edTip", it.tip, "", 80);
  } else if (kind === "listening") {
    body = L("题型") + `<select class="searchbar" id="edPart">${["Part 2", "Part 3", "Part 4"].map(p => `<option ${it.part === p ? "selected" : ""}>${p}</option>`).join("")}</select>` +
      L("题目（显示用）") + input("edQ", it.q) + L("听力原文（用于语音朗读）") + area("edScript", it.script) +
      L("四个选项") + optInputs("l", it.options) + ansSelect("l", it.answer) + L("解析") + area("edTip", it.tip, "", 80);
  } else if (kind === "part1") {
    const scenes = [["office", "办公室"], ["cafe", "咖啡店"], ["street", "街道"], ["warehouse", "仓库"], ["meeting", "会议室"], ["airport", "机场"], ["shop", "商店"], ["park", "公园"]];
    body = L("场景图") + `<select class="searchbar" id="edScene">${scenes.map(([v, n]) => `<option value="${v}" ${it.scene === v ? "selected" : ""}>${n}</option>`).join("")}</select>` +
      L("四个描述句") + optInputs("p", it.options) + ansSelect("p", it.answer) + L("解析") + area("edTip", it.tip, "", 80);
  } else if (kind === "reading") {
    body = L("篇章类型") + input("edType", it.type) + L("正文") + area("edPassage", it.passage, "", 150);
    it.questions.forEach((q, i) => {
      body += `<div class="card" style="margin-top:12px"><div class="small dim">第 ${i + 1} 题</div>` +
        L("问题") + input("edRq" + i, q.q) + L("选项") + optInputs("r" + i, q.options) + ansSelect("r" + i, q.answer) +
        L("解析") + area("edRt" + i, q.tip, "", 64) + `</div>`;
    });
  } else {
    body = L("篇章类型") + input("edType", it.type) + L("正文（用 ___1___ 到 ___4___ 标出四个空）") + area("edPassage", it.passage, "", 170);
    it.questions.forEach((q, i) => {
      body += `<div class="card" style="margin-top:12px"><div class="small dim">第 ${q.blank} 空</div>` +
        L("选项") + optInputs("b" + i, q.options) + ansSelect("b" + i, q.answer) + L("解析") + area("edBt" + i, q.tip, "", 64) + `</div>`;
    });
  }

  sheet.innerHTML = `
    <div class="box">
      <button class="close" id="edCancel">×</button>
      <h3>${isNew ? "新增" : "编辑"}${label} · ${esc(it.id)}</h3>
      ${body}
      <div style="height:16px"></div>
      <div class="row" style="gap:8px">
        <button class="btn grow" id="edSave">保存</button>
        <button class="btn ghost" id="edBack2">取消</button>
      </div>
    </div>`;
  requestAnimationFrame(() => sheet.classList.add("show"));
  const back = () => openEditorList(kind);
  $("#edCancel").addEventListener("click", back);
  $("#edBack2").addEventListener("click", back);

  $("#edSave").addEventListener("click", () => {
    const val = id => { const el = $("#" + id); return el ? el.value.trim() : ""; };
    const optsOf = prefix => [0, 1, 2, 3].map(i => {
      const el = $(`[data-opt="${prefix}${i}"]`);
      return el ? el.value.trim() : "";
    });
    const ansOf = prefix => {
      const el = $(`[data-ans="${prefix}"]`);
      return el ? Number(el.value) : 0;
    };
    let out = clone(it);

    if (kind === "vocab") {
      out.w = val("edW");
      if (!out.w) return toast("单词不能为空");
      Object.assign(out, { ipa: val("edIpa"), pos: val("edPos"), cn: val("edCn"), ex: val("edEx"), exCn: val("edExCn") });
    } else if (kind === "grammar") {
      out.q = val("edQ");
      if (!out.q) return toast("题干不能为空");
      Object.assign(out, { options: optsOf("g"), answer: ansOf("g"), point: val("edPoint"), tip: val("edTip") });
    } else if (kind === "listening") {
      out.part = $("#edPart").value; out.q = val("edQ"); out.script = val("edScript");
      if (!out.script) return toast("听力原文不能为空");
      Object.assign(out, { options: optsOf("l"), answer: ansOf("l"), tip: val("edTip") });
    } else if (kind === "part1") {
      out.scene = $("#edScene").value;
      if (!out.q) out.q = "看图，选出最符合图片的描述";
      Object.assign(out, { options: optsOf("p"), answer: ansOf("p"), tip: val("edTip") });
    } else if (kind === "reading") {
      out.type = val("edType") || "自定义";
      out.passage = val("edPassage");
      if (!out.passage) return toast("正文不能为空");
      out.questions = out.questions.map((q, i) => Object.assign({}, q, {
        q: val("edRq" + i), options: optsOf("r" + i), answer: ansOf("r" + i), tip: val("edRt" + i)
      }));
    } else {
      out.type = val("edType") || "自定义";
      out.passage = val("edPassage");
      if (!out.passage) return toast("正文不能为空");
      out.questions = out.questions.map((q, i) => Object.assign({}, q, {
        options: optsOf("b" + i), answer: ansOf("b" + i), tip: val("edBt" + i)
      }));
    }

    const e = loadEdits();
    const inAdd = (e.add[kind] || []).findIndex(x => x.id === out.id);
    if (inAdd >= 0) e.add[kind][inAdd] = out;
    else if (isNew) { e.add[kind] = e.add[kind] || []; e.add[kind].push(out); }
    else { e.upd[kind] = e.upd[kind] || {}; e.upd[kind][out.id] = out; }
    saveEdits(e);
    refreshContent();
    toast("已保存");
    openEditorList(kind);
  });
}

function refreshContent() {
  Content.apply();
  applyEdits();
  refreshChips();
}

function contentSheet() {
  let sheet = $("#sheet");
  if (!sheet) {
    sheet = document.createElement("div");
    sheet.id = "sheet";
    sheet.className = "sheet";
    document.body.appendChild(sheet);
    sheet.addEventListener("click", e => { if (e.target === sheet) sheet.classList.remove("show"); });
  }
  const c = Content.counts();
  sheet.innerHTML = `
    <div class="box">
      <button class="close" id="csClose">×</button>
      <h3>题库管理</h3>
      <p class="small dim" style="margin:0 0 12px">内置 ${Content.base.vocab.length} 词 / ${Content.base.listening.length} 听力 / ${Content.base.grammar.length} 语法 / ${Content.base.reading.length} 篇；自定义 ${c.v} 词 / ${c.l} 题 / ${c.g} 语法 / ${c.r} 篇。</p>

      <div class="small" style="margin-bottom:6px">⓿ 逐条编辑（改题干、选项、解析，或新增题目）</div>
      <div class="row" style="flex-wrap:wrap;gap:8px;margin-bottom:16px">
        ${EDIT_KINDS.map(([k, n]) => `<button class="btn ghost sm" data-editkind="${k}">${n} ${arrOf(k).length}</button>`).join("")}
      </div>

      <div class="small" style="margin-bottom:6px">① 自动更新地址（可选）</div>
      <input class="searchbar" id="csUrl" placeholder="https://…/toeic-content.json" value="${state.settings.contentUrl || ""}">
      <button class="btn ghost sm" id="csSync" style="margin:8px 0 16px">保存并立即同步</button>

      <div class="small" style="margin-bottom:6px">② 导入 JSON（文件或直接粘贴，支持 vocab / listening / grammar / reading 四类）</div>
      <input type="file" id="csFile" accept=".json,application/json" style="font-size:12px;margin-bottom:8px">
      <textarea id="csText" placeholder='支持 {"vocab":[...],"listening":[...],"reading":[...]} 或直接粘贴一个数组' style="width:100%;min-height:88px;background:#0d1424;border:1px solid var(--line);border-radius:12px;color:#dfe7fb;padding:10px;font-size:12px"></textarea>
      <button class="btn ghost sm" id="csImport" style="margin:8px 0 16px">导入粘贴内容</button>

      <div class="row" style="gap:8px;flex-wrap:wrap">
        <button class="btn ghost sm" id="csExport">导出当前题库</button>
        <button class="btn ghost sm" id="csClear" style="color:var(--rose)">清空自定义</button>
      </div>
      <p class="small dim" style="margin-top:12px">远程地址需允许跨域访问；同一内容重复导入会自动跳过。</p>
      <div style="height:10px"></div>
      <button class="btn" id="csOk">完成</button>
    </div>`;
  requestAnimationFrame(() => sheet.classList.add("show"));
  const close = () => sheet.classList.remove("show");
  $("#csClose").addEventListener("click", close);
  $("#csOk").addEventListener("click", () => { close(); renderTab(currentTab); });
  $$("[data-editkind]").forEach(b => b.addEventListener("click", () => { sfxTap(); openEditorList(b.dataset.editkind); }));

  $("#csSync").addEventListener("click", () => {
    const url = $("#csUrl").value.trim();
    state.settings.contentUrl = url; save();
    if (!url) { toast("已清空自动更新地址"); return; }
    toast("正在同步…");
    Content.pull(url).then(() => { close(); applyAndRefresh("同步完成"); })
      .catch(err => toast("同步失败：" + err.message));
  });

  const doImport = raw => {
    let json;
    try { json = JSON.parse(raw); } catch (e) { return toast("JSON 格式有误，请检查"); }
    const data = Content.normalize(json);
    const total = data.vocab.length + data.listening.length + data.reading.length + data.grammar.length;
    if (!total) return toast("没有识别到题库内容");
    const merged = mergeCustom(data);
    if (!Content.save(merged)) return toast("保存失败，可能是存储空间不足");
    close(); applyAndRefresh("导入成功");
  };

  $("#csImport").addEventListener("click", () => {
    const txt = $("#csText").value.trim();
    if (!txt) return toast("请先粘贴 JSON 内容");
    doImport(txt);
  });

  $("#csFile").addEventListener("change", e => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    const fr = new FileReader();
    fr.onload = () => doImport(String(fr.result));
    fr.onerror = () => toast("文件读取失败");
    fr.readAsText(f);
  });

  $("#csExport").addEventListener("click", () => {
    const payload = { vocab: VOCAB, listening: LISTENING, grammar: GRAMMAR, reading: READING };
    const blob = new Blob([JSON.stringify(payload, null, 1)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "toeic-content-" + todayKey() + ".json";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    toast("已导出到下载目录");
  });

  $("#csClear").addEventListener("click", () => {
    if (!confirm("清空所有自定义/远程题库？内置题库不受影响。")) return;
    Content.clear();
    close(); applyAndRefresh("已恢复内置题库");
  });
}

/* ---------- 安装到桌面（按浏览器区分步骤） ---------- */
function showSheet(title, steps, note) {
  let sheet = $("#sheet");
  if (!sheet) {
    sheet = document.createElement("div");
    sheet.id = "sheet";
    sheet.className = "sheet";
    document.body.appendChild(sheet);
    sheet.addEventListener("click", e => { if (e.target === sheet) sheet.classList.remove("show"); });
  }
  sheet.innerHTML = `
    <div class="box">
      <button class="close" id="sheetClose">×</button>
      <h3>${title}</h3>
      ${note ? `<p class="small dim" style="margin:0">${note}</p>` : ""}
      <ol>${steps.map(s => `<li>${s}</li>`).join("")}</ol>
      <div style="height:14px"></div>
      <button class="btn" id="sheetOk">知道了</button>
    </div>`;
  requestAnimationFrame(() => sheet.classList.add("show"));
  const close = () => sheet.classList.remove("show");
  $("#sheetClose").addEventListener("click", close);
  $("#sheetOk").addEventListener("click", close);
}

function installGuide() {
  const ua = (navigator.userAgent || "").toLowerCase();
  const note = "不需要应用商店，装的是网页版快捷方式，进度照样保存。";
  if (/micromessenger/.test(ua) || /qq\//.test(ua) || /weibo/.test(ua)) {
    return showSheet("在微信 / QQ 中打开", [
      "点右上角「···」",
      "选择「在浏览器打开」",
      "浏览器里点菜单，选「添加到主屏幕 / 添加到桌面」",
      "以后从桌面图标进入，可全屏并离线使用"
    ], "微信内置浏览器不能直接安装，需要先转到系统浏览器。");
  }
  if (/iphone|ipad|ipod/.test(ua)) {
    return showSheet("iPhone / iPad（Safari）", [
      "点屏幕底部的「分享」按钮 ⬆",
      "向下滑动，选择「添加到主屏幕」",
      "名称填「TOEIC闯关」，点「添加」",
      "从桌面图标打开即为全屏应用"
    ], note);
  }
  if (/huawei|harmony/.test(ua)) {
    return showSheet("华为浏览器", [
      "点右下角「菜单」（三条横线）",
      "选择「添加到桌面」",
      "确认后桌面会出现「TOEIC闯关」图标"
    ], note);
  }
  if (/ucbrowser|quark|mqqbrowser|baidubrowser|sogou/.test(ua)) {
    return showSheet("UC / QQ / 百度浏览器", [
      "点底部或右上角的「菜单」",
      "选择「添加到桌面 / 添加到主屏幕」",
      "确认后从桌面图标打开"
    ], note);
  }
  if (/edg/.test(ua)) {
    return showSheet("Edge", [
      "点右上角「···」菜单",
      "选择「应用」→「安装此站点为应用」",
      "确认安装后在桌面或开始菜单打开"
    ], note);
  }
  if (/chrome|firefox|samsungbrowser|miuibrowser|oppo|vivo|xiaomi/.test(ua)) {
    return showSheet("Chrome / Firefox 等", [
      "点右上角「⋮」菜单",
      "选择「安装应用」或「添加到主屏幕」",
      "确认后桌面会出现独立图标"
    ], note);
  }
  return showSheet("添加到桌面", [
    "打开浏览器菜单（通常是右上角「⋮」或「···」）",
    "选择「添加到主屏幕 / 添加到桌面 / 安装应用」",
    "没有该选项时，直接把这个网址加入书签也能正常使用"
  ], "所有浏览器都可以直接打开并使用，安装只是多一个桌面图标。");
}

/* ---------- 提示 ---------- */
let toastTimer = null;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg; t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 1600);
}

/* ---------- 得分 ---------- */
function addXp(base, combo = 0) {
  const mult = Math.min(2, 1 + combo * 0.1);
  const gain = Math.round(base * mult);
  state.xp += gain;
  const k = todayKey();
  state.days[k] = (state.days[k] || 0) + gain;
  save(); refreshChips();
  return gain;
}
function recordAnswer(ok, combo, mod) {
  state.answered++;
  if (ok) state.correct++;
  if (combo > state.bestCombo) state.bestCombo = combo;
  const key = mod || "other";
  if (!state.mod) state.mod = {};
  const m = state.mod[key] || (state.mod[key] = { a: 0, c: 0 });
  m.a++; if (ok) m.c++;
  const dk = todayKey();
  state.dayAns[dk] = (state.dayAns[dk] || 0) + 1;
  save();
}

/* ---------- 错题本 ---------- */
const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const KIND_NAME = { listen: "听力", read: "阅读", grammar: "语法", vocab: "词汇" };

function addWrong(item) {
  if (!state.wrong) state.wrong = [];
  const key = item.kind + "|" + String(item.q || "").slice(0, 70);
  state.wrong = state.wrong.filter(w => w.key !== key);
  state.wrong.unshift(Object.assign({ key: key, at: Date.now() }, item));
  if (state.wrong.length > 200) state.wrong.length = 200;
  save();
}
function removeWrong(key) {
  state.wrong = (state.wrong || []).filter(w => w.key !== key);
  save(); renderWrong();
}

let wrongKind = "all", wrongStatus = "open";

function isSolved(w) { return (state.wrongSolved || []).indexOf(w.key) >= 0; }
function toggleSolved(key, on) {
  const arr = state.wrongSolved || [];
  const i = arr.indexOf(key);
  if (on && i < 0) arr.push(key);
  if (!on && i >= 0) arr.splice(i, 1);
  state.wrongSolved = arr;
  save(); renderWrong();
}

function retryWrong(key) {
  const w = (state.wrong || []).filter(x => x.key === key)[0];
  if (!w) return;
  let sheet = $("#sheet");
  if (!sheet) {
    sheet = document.createElement("div");
    sheet.id = "sheet"; sheet.className = "sheet";
    document.body.appendChild(sheet);
    sheet.addEventListener("click", e => { if (e.target === sheet) sheet.classList.remove("show"); });
  }
  const letters = ["A", "B", "C", "D"];
  sheet.innerHTML = `
    <div class="box">
      <button class="close" id="rwClose">×</button>
      <h3>错题重练</h3>
      ${w.text ? `<div class="small dim" style="max-height:120px;overflow:auto;white-space:pre-wrap;margin-bottom:10px">${esc(w.text)}</div>` : ""}
      <div class="qtext" style="margin:8px 0 12px">${esc(w.q)}</div>
      <div class="opts" id="rwOpts">
        ${(w.options || []).map((o, i) => `<button class="opt" data-i="${i}"><span class="k">${letters[i]}</span><span>${esc(o)}</span></button>`).join("")}
      </div>
      <div id="rwFb"></div>
      <div style="height:12px"></div>
      <button class="btn" id="rwDone">完成</button>
    </div>`;
  requestAnimationFrame(() => sheet.classList.add("show"));
  $("#rwClose").addEventListener("click", () => sheet.classList.remove("show"));
  $("#rwDone").addEventListener("click", () => sheet.classList.remove("show"));
  $$("#rwOpts .opt").forEach(b => b.addEventListener("click", () => {
    const pick = Number(b.dataset.i);
    const ok = pick === w.answer;
    $$("#rwOpts .opt").forEach((x, i) => {
      x.classList.add("dimmed");
      if (i === w.answer) x.classList.add("correct");
      if (i === pick && !ok) x.classList.add("wrong");
    });
    if (ok) toggleSolved(w.key, true);
    $("#rwFb").innerHTML = `<div class="feedback ${ok ? "ok" : "no"}" style="margin-top:12px">
      <b>${ok ? "✅ 正确，已标记掌握" : "❌ 正确答案：" + esc((w.options || [])[w.answer] || "")}</b><br>${esc(w.tip || "")}</div>`;
  }));
}

function renderWrong() {
  const all = state.wrong || [];
  const openCount = all.filter(w => !isSolved(w)).length;
  let list = all.filter(w => wrongKind === "all" || w.kind === wrongKind);
  if (wrongStatus === "open") list = list.filter(w => !isSolved(w));
  if (wrongStatus === "done") list = list.filter(w => isSolved(w));
  const kinds = [["all", "全部"], ["listen", "听力"], ["read", "阅读"], ["grammar", "语法"], ["vocab", "词汇"]];
  const stats = [["open", "未解决"], ["done", "已解决"], ["all", "全部"]];
  $("#view").innerHTML = `
    <div class="quizhead">
      <span class="tag">错题本</span>
      <span class="small dim">${openCount} 题待解决 / 共 ${all.length} 题</span>
    </div>
    <div class="row" style="flex-wrap:wrap;gap:6px;margin-bottom:8px">
      ${kinds.map(([k, label]) => `<button class="chip" data-wk="${k}" style="${wrongKind === k ? "background:var(--brand);border-color:var(--brand)" : ""}">${label}</button>`).join("")}
    </div>
    <div class="row" style="flex-wrap:wrap;gap:6px;margin-bottom:12px">
      ${stats.map(([k, label]) => `<button class="chip" data-ws="${k}" style="${wrongStatus === k ? "background:var(--mint);color:#04231a" : ""}">${label}</button>`).join("")}
    </div>
    ${list.length ? list.map(w => `
      <div class="card">
        <div class="row between">
          <span class="chip" style="font-size:11px">${KIND_NAME[w.kind] || w.kind}</span>
          <span class="small dim">${isSolved(w) ? "✅ 已掌握" : new Date(w.at).toLocaleDateString()}</span>
        </div>
        <div class="qtext" style="margin:10px 0 8px">${esc(w.q)}</div>
        ${w.text ? `<div class="small dim" style="margin-bottom:8px;max-height:76px;overflow:auto;white-space:pre-wrap">${esc(w.text)}</div>` : ""}
        <div class="small" style="color:var(--mint)">✅ ${esc((w.options && w.options[w.answer]) || "")}</div>
        ${w.tip ? `<div class="small dim" style="margin-top:6px;line-height:1.6">${esc(w.tip)}</div>` : ""}
        <div class="row" style="gap:8px;margin-top:10px">
          <button class="btn ghost sm" data-retry="${esc(w.key)}">重练此题</button>
          <button class="btn ghost sm" data-solve="${esc(w.key)}" data-on="${isSolved(w) ? "0" : "1"}">${isSolved(w) ? "标记未掌握" : "标记已掌握"}</button>
        </div>
      </div>`).join("") : `
      <div class="card" style="text-align:center;padding:28px 18px">
        <div style="font-size:34px">📕</div>
        <p class="small dim" style="margin:10px 0 0">${all.length ? "当前筛选下没有错题" : "还没有错题。答错的听力、阅读、语法和词汇题会自动收进这里。"}</p>
      </div>`}
  `;
  $$("[data-wk]").forEach(b => b.addEventListener("click", () => { sfxTap(); wrongKind = b.dataset.wk; renderWrong(); }));
  $$("[data-ws]").forEach(b => b.addEventListener("click", () => { sfxTap(); wrongStatus = b.dataset.ws; renderWrong(); }));
  $$("[data-retry]").forEach(b => b.addEventListener("click", () => retryWrong(b.dataset.retry)));
  $$("[data-solve]").forEach(b => b.addEventListener("click", () => { sfxTap(); toggleSolved(b.dataset.solve, b.dataset.on === "1"); }));
}

function renderStats() {
  const m = state.mod || {};
  const rows = [["listen", "听力"], ["read", "阅读"], ["grammar", "语法"], ["vocab", "词汇"], ["mock", "模考"]];
  const acc = state.answered ? Math.round(state.correct / state.answered * 100) : 0;
  const activeDays = Object.keys(state.days || {}).length;
  $("#view").innerHTML = `
    <div class="quizhead"><span class="tag">学习统计</span><span class="small dim">共 ${state.answered} 题</span></div>
    <div class="row" style="margin-bottom:10px">
      <button class="btn ghost sm" id="statsWrong">📕 错题本（${pendingWrong()} 题待解决）</button>
    </div>
    <div class="stat-grid">
      <div class="stat"><div class="n">${acc}%</div><div class="l">总正确率</div></div>
      <div class="stat"><div class="n">${state.bestCombo}</div><div class="l">最高连击</div></div>
      <div class="stat"><div class="n">${activeDays}</div><div class="l">学习天数</div></div>
      <div class="stat"><div class="n">${(state.wrong || []).length}</div><div class="l">待复习错题</div></div>
    </div>
    <div class="card">
      <h2>分项正确率</h2>
      ${rows.map(([k, label]) => {
        const d = m[k] || { a: 0, c: 0 };
        const p = d.a ? Math.round(d.c / d.a * 100) : 0;
        return `<div style="margin-bottom:14px">
          <div class="row between small" style="margin-bottom:6px"><span>${label}</span><span class="dim">${d.c}/${d.a} 题 · ${p}%</span></div>
          <div class="bar"><i style="width:${p}%"></i></div>
        </div>`;
      }).join("")}
    </div>
    <div class="card">
      <h2>最近 28 天</h2>
      <div class="heat">${heatCells()}</div>
    </div>
    <div class="card">
      <h2>排行榜</h2>
      <div id="lbList"><p class="small dim" style="margin:0">加载中…</p></div>
    </div>
  `;
  loadLeaderboard();
  const swBtn = $("#statsWrong");
  if (swBtn) swBtn.addEventListener("click", () => switchTab("wrong"));
}

function loadLeaderboard() {
  const el0 = $("#lbList");
  if (!Auth.cloud) {
    if (el0) el0.innerHTML = `<p class="small dim" style="margin:0">排行榜需要连接云端数据库后可用</p>`;
    return;
  }
  fetch("/api/leaderboard", { credentials: "same-origin" })
    .then(r => r.json())
    .then(j => {
      const el = $("#lbList");
      if (!el) return;
      if (!j.ok || !j.list) throw new Error("bad");
      if (!j.list.length) { el.innerHTML = `<p class="small dim" style="margin:0">还没有排名数据</p>`; return; }
      const me = Auth.current();
      el.innerHTML = j.list.map((x, i) => `<div class="row between" style="padding:7px 0;border-bottom:1px solid var(--line)">
        <span class="small">${i + 1}. ${esc(x.name)}${me && me.name === x.name ? "（我）" : ""}</span>
        <span class="small dim">${x.xp} XP</span>
      </div>`).join("");
    })
    .catch(() => {
      const el = $("#lbList");
      if (el) el.innerHTML = `<p class="small dim" style="margin:0">排行榜暂不可用（需联网）</p>`;
    });
}


/* ---------- 路由 ---------- */
const TABS = ["home", "listen", "read", "vocab", "me"];
let currentTab = "home";
function switchTab(name) {
  Player.stop();
  currentTab = name;
  const TAB_OF = { home: "home", library: "library", listen: "library", read: "library", vocab: "library", mock: "mock", stats: "stats", wrong: "stats", ach: "me", account: "me", me: "me" };
  const activeTab = TAB_OF[name] || "home";
  $$(".tab").forEach(b => b.classList.toggle("active", b.dataset.tab === activeTab));
  const view = $("#view");
  view.scrollTop = 0;
  view.classList.remove("pop"); void view.offsetWidth; view.classList.add("pop");
  const routes = { home: renderHome, library: renderLibrary, listen: renderListen, read: renderRead, vocab: renderVocab, me: renderMe, wrong: renderWrong, stats: renderStats, mock: renderMock, ach: renderAch, account: renderAccount };
  (routes[name] || renderHome)();
  refreshChips();
}
$$(".tab").forEach(b => b.addEventListener("click", () => { sfxTap(); switchTab(b.dataset.tab); }));
$("#btnSound").addEventListener("click", () => {
  state.settings.sfx = !state.settings.sfx; save(); refreshChips();
  if (state.settings.sfx) sfxTap(); else Player.stop();
});

/* ---------- 题库聚合页 ---------- */
function modAcc(k) {
  const d = (state.mod || {})[k];
  return d && d.a ? Math.round(d.c / d.a * 100) : null;
}

function renderLibrary() {
  const readQ = READING.reduce((n, p) => n + p.questions.length, 0);
  const p6Q = (typeof PART6 !== "undefined" ? PART6 : []).reduce((n, p) => n + p.questions.length, 0);
  const total = LISTENING.length + (typeof PART1 !== "undefined" ? PART1.length : 0) +
    GRAMMAR.length + readQ + p6Q + VOCAB.length;
  const items = [
    { t: "听力 Part 1 · 图片描述", s: (typeof PART1 !== "undefined" ? PART1.length : 0) + " 题 · 看场景图选描述", acc: modAcc("listen"), run: () => { listenMode = "part1"; switchTab("listen"); } },
    { t: "听力 Part 2-4", s: LISTENING.length + " 题 · 应答 / 对话 / 独白", acc: modAcc("listen"), run: () => { listenMode = "audio"; switchTab("listen"); } },
    { t: "阅读篇章", s: READING.length + " 篇 · 邮件 / 通知 / 广告", acc: modAcc("read"), run: () => { readMode = "passage"; switchTab("read"); } },
    { t: "Part 6 · 篇章填空", s: (typeof PART6 !== "undefined" ? PART6.length : 0) + " 篇 × 4 空", acc: modAcc("read"), run: () => { readMode = "part6"; switchTab("read"); } },
    { t: "语法填空 Part 5", s: GRAMMAR.length + " 题 · 词性 / 时态 / 从句", acc: modAcc("grammar"), run: () => { readMode = "grammar"; switchTab("read"); } },
    { t: "词汇闪卡", s: VOCAB.length + " 词 · 间隔复习", acc: modAcc("vocab"), run: () => { vocabMode = "flash"; switchTab("vocab"); } },
    { t: "词汇测验", s: "四选一 · 检验掌握度", acc: modAcc("vocab"), run: () => { vocabMode = "quiz"; switchTab("vocab"); } },
    { t: "错题本", s: pendingWrong() + " 题待解决 · 共 " + (state.wrong || []).length + " 题", acc: null, run: () => switchTab("wrong") }
  ];

  $("#view").innerHTML = `
    <div class="quizhead">
      <span class="tag">题库</span>
      <span class="small dim">共 ${total} 个练习单元</span>
    </div>
    ${items.map((x, i) => `
      <button class="libcard" data-lib="${i}">
        <span class="grow">
          <span style="display:block;font-weight:800;font-size:15px">${x.t}</span>
          <span class="small dim" style="display:block;margin-top:4px">${x.s}</span>
        </span>
        ${x.acc != null ? `<span class="small" style="color:var(--mint);font-weight:800">${x.acc}%</span>` : ""}
        <span class="dim" style="font-size:18px">›</span>
      </button>`).join("")}
    <div class="card" style="margin-top:6px">
      <p class="small dim" style="margin:0;line-height:1.7">百分比是该题型的累计正确率。想调整题目内容或补充新题，可到「我的 → 题库管理」逐条编辑。</p>
    </div>
  `;
  $$("[data-lib]").forEach(b => b.addEventListener("click", () => {
    sfxTap();
    const it = items[Number(b.dataset.lib)];
    if (it && it.run) it.run();
  }));
}

/* ---------- 首页 ---------- */
function todayAnswered() { return state.dayAns[todayKey()] || 0; }
function pendingWrong() {
  const solved = state.wrongSolved || [];
  return (state.wrong || []).filter(w => solved.indexOf(w.key) < 0).length;
}
function weekAnswered() {
  let n = 0;
  for (let i = 6; i >= 0; i--) {
    const d = new Date(); d.setDate(d.getDate() - i);
    const k = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    n += state.dayAns[k] || 0;
  }
  return n;
}
function trendBars() {
  const vals = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(); d.setDate(d.getDate() - i);
    const k = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    vals.push({ k: k, n: state.dayAns[k] || 0, label: ["日", "一", "二", "三", "四", "五", "六"][d.getDay()] });
  }
  const max = Math.max(1, ...vals.map(v => v.n));
  return vals.map(v => `<div class="col">
    <div class="bx" style="height:${Math.max(4, Math.round(v.n / max * 56))}px;opacity:${v.n ? 1 : .28}"></div>
    <div class="lb">${v.label}</div>
  </div>`).join("");
}

function renderHome() {
  const li = levelInfo();
  const today = state.days[todayKey()] || 0;
  const goal = 120;
  const pct = Math.min(100, Math.round(today / goal * 100));
  const acc = state.answered ? Math.round(state.correct / state.answered * 100) : 0;
  const learned = Object.values(state.learned).filter(v => v.box >= 3).length;
  $("#view").innerHTML = `
    <section class="hero">
      <div class="lv">LV.${li.lv} · ${li.title}</div>
      <div class="big">${state.xp} XP</div>
      <div class="small dim">今日 ${today} / ${goal} XP ${pct >= 100 ? "· 目标达成 🎉" : ""}</div>
      <div class="bar"><i style="width:${pct}%"></i></div>
    </section>

    <div class="stat-grid">
      <div class="stat"><div class="n">${todayAnswered()}</div><div class="l">今日答题</div></div>
      <div class="stat"><div class="n">${pendingWrong()}</div><div class="l">待解决错题</div></div>
      <div class="stat"><div class="n">${streakDays()}</div><div class="l">连续打卡</div></div>
      <div class="stat"><div class="n">${state.xp}</div><div class="l">累计积分</div></div>
    </div>

    <div class="card">
      <div class="row between" style="margin-bottom:10px">
        <h2 style="margin:0">近 7 天答题</h2>
        <span class="small dim">共 ${weekAnswered()} 题</span>
      </div>
      <div class="trend">${trendBars()}</div>
    </div>

    <div class="mode-grid">
      <button class="mode listen" data-go="listen">
        <span class="em">🎧</span>
        <span>
          <span class="t">听力闯关</span><br>
          <span class="s">${LISTENING.length} 题 · 含 Part 1 图片 ${typeof PART1 !== "undefined" ? PART1.length : 0} 题</span>
        </span>
      </button>
      <button class="mode read" data-go="read">
        <span class="em">📖</span>
        <span>
          <span class="t">阅读闯关</span><br>
          <span class="s">${READING.length} 篇 + Part 6 篇章填空 ${typeof PART6 !== "undefined" ? PART6.length : 0} 篇</span>
        </span>
      </button>
      <button class="mode vocab" data-go="vocab">
        <span class="em">🗂️</span>
        <span>
          <span class="t">词汇闪卡</span><br>
          <span class="s">${VOCAB.length} 个高频词 · 间隔复习</span>
        </span>
      </button>
      <button class="mode read" data-go="grammar">
        <span class="em">✏️</span>
        <span>
          <span class="t">语法填空</span><br>
          <span class="s">Part 5 · ${GRAMMAR.length} 题 词性与时态</span>
        </span>
      </button>
      <button class="mode listen" data-go="mock">
        <span class="em">📝</span>
        <span>
          <span class="t">模拟测验</span><br>
          <span class="s">24 题全真模考 · 交卷给分</span>
        </span>
      </button>
      <button class="mode vocab" data-go="vocabQuiz">
        <span class="em">🎯</span>
        <span>
          <span class="t">词汇测验</span><br>
          <span class="s">四选一 · 检验掌握度</span>
        </span>
      </button>
    </div>

    <div class="card">
      <div class="row between" style="margin-bottom:10px">
        <h2 style="margin:0">学习概览</h2>
        <span class="small dim">共答题 ${state.answered} 道</span>
      </div>
      <div class="row" style="gap:18px">
        <div class="grow"><div class="big" style="font-size:22px;font-weight:900">${acc}%</div><div class="small dim">正确率</div></div>
        <div class="grow"><div class="big" style="font-size:22px;font-weight:900">${learned}</div><div class="small dim">已掌握词</div></div>
        <div class="grow"><div class="big" style="font-size:22px;font-weight:900">${state.bestCombo}</div><div class="small dim">最高连击</div></div>
      </div>
    </div>

    <div class="card">
      <div class="row between" style="margin-bottom:8px">
        <h2 style="margin:0">装到手机桌面</h2>
        <span class="small dim">安卓 / 苹果通用</span>
      </div>
      <p class="small dim" style="margin-bottom:10px">添加后可全屏运行、离线刷题；微信里打开也能用，只是要先转到系统浏览器。</p>
      <button class="btn ghost sm" id="installBtn">查看当前浏览器的安装步骤</button>
    </div>

    <div class="card">
      <h2>怎么玩</h2>
      <p class="small dim">· 听力题点圆形按钮朗读，可反复听或切换慢速；<br>
      · 答错也会给出解析和原文，点击生词可跟读；<br>
      · 连击越高经验加成越多，每日 120 XP 保持 🔥 不断。</p>
    </div>
  `;
  $$("[data-go]").forEach(b => b.addEventListener("click", () => {
    sfxTap();
    const t = b.dataset.go;
    if (t === "vocabQuiz") { vocabMode = "quiz"; switchTab("vocab"); }
    else if (t === "grammar") { readMode = "grammar"; switchTab("read"); }
    else if (t === "mock") switchTab("mock");
    else switchTab(t);
  }));
  const ib = $("#installBtn");
  if (ib) ib.addEventListener("click", installGuide);
}

/* ---------- 听力闯关 ---------- */
let listenState = { item: null, answered: false, combo: 0, spoken: false };
let listenMode = "audio";   // audio = Part 2/3/4；part1 = 图片描述

function listenSegHtml() {
  return `<div class="seg" style="margin:2px 0 12px">
    <button data-lm="audio" class="${listenMode === "audio" ? "on" : ""}">听力 Part 2-4 ${LISTENING.length}</button>
    <button data-lm="part1" class="${listenMode === "part1" ? "on" : ""}">Part 1 图片 ${typeof PART1 !== "undefined" ? PART1.length : 0}</button>
  </div>`;
}
function bindListenSeg() {
  $$("[data-lm]").forEach(b => b.addEventListener("click", () => {
    sfxTap(); listenMode = b.dataset.lm; Player.stop(); renderListen();
  }));
}

function pickListening() {
  let pool = LISTENING.filter(x => !state.seenListen.includes(x.id));
  if (!pool.length) { state.seenListen = []; pool = LISTENING.slice(); }
  const item = rand(pool);
  state.seenListen.push(item.id);
  if (state.seenListen.length > 6) state.seenListen.shift();
  save();
  return item;
}

function renderListen() {
  if (listenMode === "part1") return renderPart1();
  if (listenState.item && listenState.answered) {
    listenState = { item: pickListening(), answered: false, combo: listenState.combo || 0, spoken: false };
  }
  if (!listenState.item) listenState = { item: pickListening(), answered: false, combo: listenState.combo || 0, spoken: false };
  const it = listenState.item;
  const idx = LISTENING.findIndex(x => x.id === it.id) + 1;
  const letters = ["A", "B", "C", "D"];
  const isP2 = it.part === "Part 2";

  $("#view").innerHTML = `
    ${listenSegHtml()}
    <div class="quizhead">
      <span class="tag">${it.part} · 第 ${idx}/${LISTENING.length} 题</span>
      <span class="combo" id="comboTxt">${listenState.combo > 1 ? "🔥 连击 " + listenState.combo : ""}</span>
    </div>

    <div class="audio-box">
      <button class="playbtn" id="playBtn">▶</button>
      <div class="small dim" id="playHint">点击播放，可反复收听</div>
      <div class="row" style="gap:8px;margin-top:4px">
        <button class="btn ghost sm" id="slowBtn">🐢 慢速</button>
        <button class="btn ghost sm" id="stopBtn">⏹ 停止</button>
      </div>
    </div>

    <div class="qtext">${isP2 ? "听音频，选出最合适的应答" : it.q}</div>
    ${isP2 ? `<p class="small dim" style="margin-bottom:10px">题目已在音频中朗读，选项为应答句。</p>` : ""}

    <div class="opts" id="opts">
      ${it.options.map((o, i) => `<button class="opt" data-i="${i}"><span class="k">${letters[i]}</span><span>${o}</span></button>`).join("")}
    </div>
    <div id="fb"></div>
    <div style="height:14px"></div>
    <button class="btn" id="nextBtn" style="display:none">下一题 →</button>
  `;

  const audioSrc = it.audio || ("audio/" + it.id + ".mp3");
  $("#view").scrollTop = 0;
  bindListenSeg();
  const play = (rate) => {
    const btn = $("#playBtn"), hint = $("#playHint");
    btn.classList.add("playing"); hint.textContent = "播放中…";
    Player.play(audioSrc, { rate: rate, text: it.script }, () => {
      btn.classList.remove("playing");
      hint.textContent = listenState.answered ? "可再次收听核对" : "没听清？再点一次";
      listenState.spoken = true;
    });
  };

  $("#playBtn").addEventListener("click", () => { if (state.settings.sfx) sfxTap(); play(state.settings.rate); });
  $("#slowBtn").addEventListener("click", () => play(0.72));
  $("#stopBtn").addEventListener("click", () => { Player.stop(); $("#playBtn").classList.remove("playing"); $("#playHint").textContent = "已停止"; });

  if (state.settings.autoplay) setTimeout(() => play(state.settings.rate), 260);

  $$("#opts .opt").forEach(btn => btn.addEventListener("click", () => {
    if (listenState.answered) return;
    answerListening(Number(btn.dataset.i));
  }));
  $("#nextBtn").addEventListener("click", () => {
    sfxTap(); Player.stop();
    listenState = { item: pickListening(), answered: false, combo: listenState.combo, spoken: false };
    renderListen();
  });
}

function answerListening(choice) {
  const it = listenState.item;
  const ok = choice === it.answer;
  listenState.answered = true;
  const combo = ok ? listenState.combo + 1 : 0;
  listenState.combo = combo;
  recordAnswer(ok, combo, "listen");

  const letters = ["A", "B", "C", "D"];
  $$("#opts .opt").forEach((b, i) => {
    b.classList.add("dimmed");
    if (i === it.answer) b.classList.add("correct");
    if (i === choice && !ok) b.classList.add("wrong");
  });
  const ct = $("#comboTxt");
  if (combo > 1) ct.textContent = "🔥 连击 " + combo;

  const gain = addXp(ok ? 12 : 3, combo);
  ok ? sfxOk() : sfxNo();
  if (!ok) addWrong({ kind: "listen", q: it.q, text: it.script, options: it.options, answer: it.answer, tip: it.tip });

  $("#fb").innerHTML = `
    <div class="feedback ${ok ? "ok" : "no"}">
      <b>${ok ? "✅ 正确 +" + gain + " XP" : "❌ 正确答案是 " + letters[it.answer] + " +" + gain + " XP"}</b><br>
      ${it.tip}
      <div style="margin-top:10px;font-size:12px;color:var(--dim)">原文</div>
      <div style="font-size:12.5px;line-height:1.65;white-space:pre-wrap">${it.script.replace(/\n/g, "<br>")}</div>
      ${it.words && it.words.length ? `<div class="row" style="flex-wrap:wrap;gap:6px;margin-top:10px">
        ${it.words.map((w, i) => `<button class="chip" data-w="${i}" style="font-size:11px">🔈 ${w.w}</button>`).join("")}
      </div>` : ""}
    </div>`;
  $$("#fb [data-w]").forEach(b => b.addEventListener("click", () => {
    const w = it.words[Number(b.dataset.w)];
    speakWord(w.w);
    toast(w.w + " " + w.m);
  }));

  const nb = $("#nextBtn");
  nb.style.display = "block";
  nb.textContent = combo > 1 ? `连击 ${combo} · 继续 →` : "下一题 →";
  nb.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

/* ---------- 听力 Part 1：图片描述 ---------- */
let p1State = { item: null, answered: false, combo: 0 };

function pickPart1() {
  let pool = PART1.filter(x => !state.seenP1.includes(x.id));
  if (!pool.length) { state.seenP1 = []; pool = PART1.slice(); }
  const it = rand(pool);
  state.seenP1.push(it.id);
  if (state.seenP1.length > 4) state.seenP1.shift();
  save();
  return it;
}

/* 内置矢量场景图：不依赖任何外部图片 */
function p1Scene(kind) {
  const S = (inner) => `<svg viewBox="0 0 400 240" preserveAspectRatio="xMidYMid slice" role="img" aria-label="场景图">
    <rect width="400" height="240" fill="#131b30"/>${inner}</svg>`;
  const man = (x, y, c) => `<circle cx="${x}" cy="${y}" r="11" fill="${c}"/>
    <path d="M${x - 13} ${y + 46} q0 -28 13 -28 q13 0 13 28 z" fill="${c}"/>`;
  const woman = (x, y, c) => `<circle cx="${x}" cy="${y}" r="10" fill="${c}"/>
    <path d="M${x - 12} ${y + 44} q0 -26 12 -26 q12 0 12 26 z" fill="${c}"/>
    <path d="M${x - 10} ${y + 12} l10 10 l10 -10 z" fill="${c}" opacity=".7"/>`;

  if (kind === "office") return S(`
    <rect x="0" y="176" width="400" height="64" fill="#1a2440"/>
    <rect x="40" y="118" width="200" height="10" rx="4" fill="#5b77b8"/>
    <rect x="60" y="128" width="12" height="52" fill="#3d5290"/>
    <rect x="210" y="128" width="12" height="52" fill="#3d5290"/>
    <rect x="96" y="70" width="88" height="52" rx="6" fill="#26345c" stroke="#4d68ad" stroke-width="3"/>
    <rect x="104" y="78" width="72" height="36" rx="3" fill="#3f5f9e" opacity=".8"/>
    <rect x="132" y="122" width="16" height="10" fill="#4d68ad"/>
    ${man(268, 96, "#e8b46a")}
    <rect x="238" y="140" width="60" height="8" rx="4" fill="#5b77b8"/>
    <path d="M330 176 q0 -44 18 -44 q18 0 18 44 z" fill="#2f6a4e"/>
    <rect x="340" y="166" width="16" height="14" fill="#8a5a3c"/>
    <circle cx="52" cy="150" r="10" fill="#2f6a4e"/>
    <rect x="48" y="160" width="8" height="18" fill="#8a5a3c"/>`);

  if (kind === "cafe") return S(`
    <rect x="0" y="170" width="400" height="70" fill="#1a2440"/>
    <rect x="30" y="120" width="230" height="52" rx="6" fill="#5a3f2e"/>
    <rect x="22" y="112" width="246" height="12" rx="5" fill="#7b563c"/>
    <rect x="70" y="66" width="66" height="46" rx="5" fill="#2b3861"/>
    <rect x="78" y="86" width="50" height="18" rx="3" fill="#8fb0ff" opacity=".75"/>
    <rect x="168" y="94" width="26" height="18" rx="3" fill="#e8e2d8"/>
    <rect x="178" y="88" width="6" height="26" fill="#cfc7b8"/>
    ${woman(300, 74, "#f0c07a")}
    <rect x="284" y="150" width="34" height="8" rx="4" fill="#8a8f9c"/>
    <rect x="284" y="158" width="8" height="20" fill="#5f6573"/>
    <rect x="310" y="158" width="8" height="20" fill="#5f6573"/>
    <circle cx="118" cy="150" r="7" fill="#c98f5a"/>
    <rect x="112" y="157" width="12" height="8" rx="2" fill="#c98f5a"/>`);

  if (kind === "street") return S(`
    <rect x="0" y="0" width="400" height="130" fill="#16203a"/>
    <rect x="0" y="130" width="400" height="50" fill="#232c46"/>
    <rect x="0" y="180" width="400" height="60" fill="#2c3550"/>
    <rect x="20" y="186" width="60" height="6" rx="3" fill="#6b7796"/>
    <rect x="110" y="186" width="60" height="6" rx="3" fill="#6b7796"/>
    <rect x="200" y="186" width="60" height="6" rx="3" fill="#6b7796"/>
    <rect x="60" y="66" width="230" height="74" rx="12" fill="#3f6fa8"/>
    <rect x="72" y="78" width="46" height="34" rx="4" fill="#a9cdf0" opacity=".85"/>
    <rect x="126" y="78" width="46" height="34" rx="4" fill="#a9cdf0" opacity=".85"/>
    <rect x="180" y="78" width="46" height="34" rx="4" fill="#a9cdf0" opacity=".85"/>
    <rect x="234" y="78" width="42" height="52" rx="4" fill="#a9cdf0" opacity=".7"/>
    <circle cx="108" cy="144" r="13" fill="#1b2236"/><circle cx="108" cy="144" r="5" fill="#8a93a8"/>
    <circle cx="246" cy="144" r="13" fill="#1b2236"/><circle cx="246" cy="144" r="5" fill="#8a93a8"/>
    <rect x="312" y="60" width="8" height="96" fill="#5b6480"/>
    <rect x="300" y="46" width="52" height="26" rx="5" fill="#8fb0ff" opacity=".8"/>
    <rect x="288" y="120" width="76" height="8" rx="4" fill="#2f3a5c"/>`);

  if (kind === "warehouse") return S(`
    <rect x="0" y="0" width="400" height="240" fill="#141d33"/>
    <rect x="0" y="196" width="400" height="44" fill="#1c2742"/>
    <rect x="40" y="56" width="300" height="8" fill="#5b77b8"/>
    <rect x="40" y="112" width="300" height="8" fill="#5b77b8"/>
    <rect x="40" y="164" width="300" height="8" fill="#5b77b8"/>
    <rect x="40" y="56" width="10" height="146" fill="#44568a"/>
    <rect x="330" y="56" width="10" height="146" fill="#44568a"/>
    <rect x="62" y="80" width="54" height="32" rx="3" fill="#b98a5a"/>
    <rect x="122" y="80" width="54" height="32" rx="3" fill="#c99b68"/>
    <rect x="182" y="80" width="54" height="32" rx="3" fill="#b98a5a"/>
    <rect x="62" y="132" width="54" height="32" rx="3" fill="#c99b68"/>
    <rect x="122" y="132" width="54" height="32" rx="3" fill="#b98a5a"/>
    <rect x="242" y="96" width="54" height="68" rx="3" fill="#c99b68"/>
    <rect x="62" y="172" width="54" height="24" rx="3" fill="#8d6a45"/>
    <path d="M300 196 l30 0 l-6 -22 l-18 0 z" fill="#4d68ad"/>`);

  if (kind === "meeting") return S(`
    <rect x="0" y="0" width="400" height="240" fill="#131b30"/>
    <rect x="0" y="188" width="400" height="52" fill="#1a2440"/>
    <rect x="26" y="40" width="140" height="86" rx="6" fill="#e8edf7" opacity=".9"/>
    <rect x="34" y="48" width="124" height="70" rx="3" fill="#8fb0ff" opacity=".55"/>
    <ellipse cx="204" cy="156" rx="150" ry="34" fill="#4a5f96"/>
    <ellipse cx="204" cy="150" rx="150" ry="32" fill="#5b74b0"/>
    ${man(96, 96, "#e8b46a")}
    ${woman(160, 88, "#f0c07a")}
    ${man(250, 88, "#d8a15f")}
    ${woman(316, 96, "#efb877")}
    <rect x="300" y="30" width="6" height="6" fill="#8a93a8"/>`);

  if (kind === "airport") return S(`
    <rect x="0" y="0" width="400" height="240" fill="#101a2e"/>
    <rect x="0" y="0" width="400" height="132" fill="#1b2b4a"/>
    <path d="M0 96 h400 v36 h-400 z" fill="#24365c"/>
    <path d="M60 74 l120 0 l26 -14 l6 14 l-40 26 l-112 0 z" fill="#8fa3c4" opacity=".85"/>
    <rect x="0" y="132" width="400" height="108" fill="#243050"/>
    <rect x="0" y="186" width="400" height="54" fill="#2b3760"/>
    <rect x="40" y="196" width="80" height="6" rx="3" fill="#5d6a8e"/>
    <rect x="160" y="196" width="80" height="6" rx="3" fill="#5d6a8e"/>
    ${man(210, 96, "#e8b46a")}
    <rect x="238" y="132" width="46" height="30" rx="5" fill="#b8815a"/>
    <circle cx="248" cy="164" r="5" fill="#2a2f3d"/><circle cx="274" cy="164" r="5" fill="#2a2f3d"/>
    <rect x="256" y="124" width="6" height="10" fill="#8a93a8"/>`);

  if (kind === "shop") return S(`
    <rect x="0" y="0" width="400" height="240" fill="#141c31"/>
    <rect x="0" y="170" width="400" height="70" fill="#1c2742"/>
    <rect x="216" y="96" width="150" height="74" rx="6" fill="#4a5f96"/>
    <rect x="208" y="88" width="166" height="12" rx="5" fill="#6b83bd"/>
    <rect x="236" y="60" width="36" height="26" rx="3" fill="#8fb0ff" opacity=".7"/>
    <rect x="280" y="60" width="36" height="26" rx="3" fill="#8fb0ff" opacity=".7"/>
    <rect x="324" y="60" width="24" height="26" rx="3" fill="#8fb0ff" opacity=".7"/>
    <rect x="24" y="52" width="140" height="8" fill="#5b77b8"/>
    <rect x="24" y="98" width="140" height="8" fill="#5b77b8"/>
    <rect x="36" y="66" width="22" height="30" rx="3" fill="#b98a5a"/>
    <rect x="64" y="66" width="22" height="30" rx="3" fill="#c99b68"/>
    <rect x="36" y="112" width="22" height="30" rx="3" fill="#c99b68"/>
    ${woman(300, 40, "#f0c07a")}
    ${man(120, 96, "#e8b46a")}
    <rect x="150" y="140" width="26" height="18" rx="3" fill="#e8e2d8"/>`);

  return S(`
    <rect x="0" y="0" width="400" height="240" fill="#122238"/>
    <rect x="0" y="150" width="400" height="90" fill="#1c3048"/>
    <path d="M0 200 q120 -40 200 -20 q90 22 200 -10 v70 h-400 z" fill="#2f4a63"/>
    <path d="M0 214 q130 -26 210 -10 q80 14 190 -8 v44 h-400 z" fill="#4a6480"/>
    <rect x="300" y="120" width="8" height="70" fill="#6b5236"/>
    <circle cx="304" cy="96" r="34" fill="#2f6a4e"/>
    <circle cx="272" cy="112" r="24" fill="#357a58"/>
    <rect x="52" y="150" width="86" height="8" rx="4" fill="#8a5a3c"/>
    <rect x="58" y="158" width="8" height="20" fill="#6b452c"/>
    <rect x="124" y="158" width="8" height="20" fill="#6b452c"/>
    ${man(196, 116, "#e8b46a")}
    ${woman(232, 118, "#f0c07a")}`);
}

function renderPart1() {
  if (typeof PART1 === "undefined" || !PART1.length) {
    $("#view").innerHTML = listenSegHtml() + `<p class="small dim">Part 1 题库还是空的。</p>`;
    bindListenSeg();
    return;
  }
  if (p1State.answered) p1State = { item: pickPart1(), answered: false, combo: p1State.combo || 0 };
  if (!p1State.item) p1State = { item: pickPart1(), answered: false, combo: 0 };
  const it = p1State.item;
  const idx = PART1.findIndex(x => x.id === it.id) + 1;
  const letters = ["A", "B", "C", "D"];

  $("#view").innerHTML = `
    ${listenSegHtml()}
    <div class="quizhead">
      <span class="tag gold">Part 1 图片描述 · 第 ${idx}/${PART1.length} 题</span>
      <span class="combo" id="comboTxt">${p1State.combo > 1 ? "🔥 连击 " + p1State.combo : ""}</span>
    </div>

    <div class="p1fig">${p1Scene(it.scene)}</div>

    <div class="audio-box">
      <button class="playbtn" id="playBtn">▶</button>
      <div class="small dim" id="playHint">点击朗读四个描述句</div>
    </div>

    <div class="qtext">${it.q || "看图，选出最符合图片的描述"}</div>

    <div class="opts" id="opts">
      ${it.options.map((o, i) => `<button class="opt" data-i="${i}"><span class="k">${letters[i]}</span><span>${o}</span></button>`).join("")}
    </div>
    <div id="fb"></div>
    <div style="height:14px"></div>
    <button class="btn" id="nextBtn" style="display:none">下一题 →</button>
  `;
  $("#view").scrollTop = 0;
  bindListenSeg();

  const speakAll = () => {
    const text = it.options.map((o, i) => letters[i] + ". " + o).join(" ");
    const hint = $("#playHint");
    if (hint) hint.textContent = "播放中…";
    Player.play("audio/" + it.id + ".mp3", { text: text, rate: state.settings.rate },
      () => { if (hint) hint.textContent = "可再点一次重听"; });
  };
  $("#playBtn").addEventListener("click", () => { if (state.settings.sfx) sfxTap(); speakAll(); });
  if (state.settings.autoplay) setTimeout(speakAll, 300);

  $$("#opts .opt").forEach(btn => btn.addEventListener("click", () => answerPart1(Number(btn.dataset.i))));
  $("#nextBtn").addEventListener("click", () => {
    sfxTap(); Player.stop();
    p1State = { item: pickPart1(), answered: false, combo: p1State.combo };
    renderPart1();
  });
}

function answerPart1(choice) {
  if (p1State.answered) return;
  const it = p1State.item;
  const ok = choice === it.answer;
  p1State.answered = true;
  const combo = ok ? p1State.combo + 1 : 0;
  p1State.combo = combo;
  recordAnswer(ok, combo, "listen");

  const letters = ["A", "B", "C", "D"];
  $$("#opts .opt").forEach((b, i) => {
    b.classList.add("dimmed");
    if (i === it.answer) b.classList.add("correct");
    if (i === choice && !ok) b.classList.add("wrong");
  });
  const ct = $("#comboTxt");
  if (ct && combo > 1) ct.textContent = "🔥 连击 " + combo;

  const gain = addXp(ok ? 12 : 3, combo);
  ok ? sfxOk() : sfxNo();
  if (!ok) addWrong({ kind: "listen", q: "Part 1 图片描述（" + it.scene + "）", options: it.options, answer: it.answer, tip: it.tip });

  $("#fb").innerHTML = `
    <div class="feedback ${ok ? "ok" : "no"}">
      <b>${ok ? "✅ 正确 +" + gain + " XP" : "❌ 正确答案是 " + letters[it.answer] + " +" + gain + " XP"}</b><br>
      ${it.tip || ""}
      ${it.words && it.words.length ? `<div class="row" style="flex-wrap:wrap;gap:6px;margin-top:10px">
        ${it.words.map((w, i) => `<button class="chip" data-pw="${i}" style="font-size:11px">🔈 ${w.w}</button>`).join("")}
      </div>` : ""}
    </div>`;
  $$("#fb [data-pw]").forEach(b => b.addEventListener("click", () => {
    const w = it.words[Number(b.dataset.pw)];
    speakWord(w.w); toast(w.w + " " + w.m);
  }));
  const nb = $("#nextBtn");
  nb.style.display = "block";
  nb.textContent = combo > 1 ? `连击 ${combo} · 继续 →` : "下一题 →";
  nb.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

/* ---------- 阅读闯关 ---------- */
let readState = { item: null, qi: 0, combo: 0, answered: false, right: 0 };
let readMode = "passage";
let gState = { item: null, answered: false, combo: 0 };

function readSegHtml() {
  return `<div class="seg" style="margin:2px 0 12px">
    <button data-rm="passage" class="${readMode === "passage" ? "on" : ""}">篇章阅读</button>
    <button data-rm="grammar" class="${readMode === "grammar" ? "on" : ""}">语法填空 ${GRAMMAR.length}</button>
    <button data-rm="part6" class="${readMode === "part6" ? "on" : ""}">Part 6 ${typeof PART6 !== "undefined" ? PART6.length : 0}</button>
  </div>`;
}
function bindReadSeg() {
  $$("[data-rm]").forEach(b => b.addEventListener("click", () => {
    sfxTap(); readMode = b.dataset.rm; renderRead();
  }));
}

function pickGrammar() {
  if (!GRAMMAR.length) return null;
  let it = rand(GRAMMAR), guard = 0;
  while (gState.item && it.id === gState.item.id && GRAMMAR.length > 1 && guard++ < 20) it = rand(GRAMMAR);
  return it;
}

function renderGrammar() {
  if (!GRAMMAR.length) {
    $("#view").innerHTML = readSegHtml() + `<p class="small dim">语法题库还是空的，可在「我的 → 题库管理」导入。</p>`;
    bindReadSeg();
    return;
  }
  if (!gState.item || !GRAMMAR.some(x => x.id === gState.item.id)) gState.item = pickGrammar();
  const it = gState.item;
  const idx = GRAMMAR.findIndex(x => x.id === it.id) + 1;
  const letters = ["A", "B", "C", "D"];
  $("#view").innerHTML = `
    ${readSegHtml()}
    <div class="quizhead">
      <span class="tag">Part 5 语法 · 第 ${idx}/${GRAMMAR.length} 题</span>
      <span class="combo" id="comboTxt">${gState.combo > 1 ? "🔥 连击 " + gState.combo : ""}</span>
    </div>
    <div class="card" style="margin-bottom:12px">
      <div class="qtext" style="margin:0">${it.q.replace(/_{3,}/g, '<b style="color:var(--brand)">___</b>')}</div>
      ${it.point ? `<div class="small dim" style="margin-top:8px">考点：${it.point}</div>` : ""}
    </div>
    <div class="opts" id="opts">
      ${it.options.map((o, i) => `<button class="opt" data-i="${i}"><span class="k">${letters[i]}</span><span>${o}</span></button>`).join("")}
    </div>
    <div id="fb"></div>
    <div style="height:14px"></div>
    <button class="btn" id="nextBtn" style="display:none">下一题 →</button>
  `;
  $("#view").scrollTop = 0;
  bindReadSeg();
  $$("#opts .opt").forEach(b => b.addEventListener("click", () => answerGrammar(Number(b.dataset.i))));
  $("#nextBtn").addEventListener("click", () => {
    sfxTap();
    gState = { item: pickGrammar(), answered: false, combo: gState.combo };
    renderGrammar();
  });
}

function answerGrammar(choice) {
  const it = gState.item;
  if (!it) return;
  const ok = choice === it.answer;
  gState.answered = true;
  const combo = ok ? gState.combo + 1 : 0;
  gState.combo = combo;
  recordAnswer(ok, combo, "grammar");
  if (!ok) addWrong({ kind: "grammar", q: it.q, options: it.options, answer: it.answer, tip: it.tip + (it.point ? "（考点：" + it.point + "）" : "") });

  const letters = ["A", "B", "C", "D"];
  $$("#opts .opt").forEach((b, i) => {
    b.classList.add("dimmed");
    if (i === it.answer) b.classList.add("correct");
    if (i === choice && !ok) b.classList.add("wrong");
  });
  const ct = $("#comboTxt");
  if (ct && combo > 1) ct.textContent = "🔥 连击 " + combo;

  const gain = addXp(ok ? 10 : 3, combo);
  ok ? sfxOk() : sfxNo();
  $("#fb").innerHTML = `
    <div class="feedback ${ok ? "ok" : "no"}">
      <b>${ok ? "✅ 正确 +" + gain + " XP" : "❌ 正确答案是 " + letters[it.answer] + " +" + gain + " XP"}</b><br>
      ${it.tip}
      ${it.words && it.words.length ? `<div class="row" style="flex-wrap:wrap;gap:6px;margin-top:10px">
        ${it.words.map((w, i) => `<button class="chip" data-gw="${i}" style="font-size:11px">🔈 ${w.w}</button>`).join("")}
      </div>` : ""}
    </div>`;
  $$("#fb [data-gw]").forEach(b => b.addEventListener("click", () => {
    const w = it.words[Number(b.dataset.gw)];
    speakWord(w.w); toast(w.w + " " + w.m);
  }));
  const nb = $("#nextBtn");
  nb.style.display = "block";
  nb.textContent = combo > 1 ? `连击 ${combo} · 继续 →` : "下一题 →";
  nb.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

/* ---------- 阅读 Part 6：篇章填空 ---------- */
let p6State = { item: null, qi: 0, answered: false, combo: 0, picks: {} };

function pickPart6() {
  let pool = PART6.filter(x => !state.seenP6.includes(x.id));
  if (!pool.length) { state.seenP6 = []; pool = PART6.slice(); }
  const it = rand(pool);
  state.seenP6.push(it.id);
  if (state.seenP6.length > 2) state.seenP6.shift();
  save();
  return it;
}

function p6PassageHtml(it, cur) {
  const picks = p6State.picks || {};
  return String(it.passage).replace(/___(\d)___/g, (m, n) => {
    const num = Number(n);
    const picked = picks[num];
    if (picked != null) return `<span class="blank filled">${esc(picked)}</span>`;
    return `<span class="blank ${num === cur ? "cur" : ""}">(${num})</span>`;
  }).replace(/\n/g, "<br>");
}

function renderPart6() {
  if (typeof PART6 === "undefined" || !PART6.length) {
    $("#view").innerHTML = readSegHtml() + `<p class="small dim">Part 6 题库还是空的。</p>`;
    bindReadSeg();
    return;
  }
  if (!p6State.item || !PART6.some(x => x.id === p6State.item.id)) {
    p6State = { item: pickPart6(), qi: 0, answered: false, combo: 0, picks: {} };
  }
  const it = p6State.item;
  const q = it.questions[p6State.qi];
  const idx = PART6.findIndex(x => x.id === it.id) + 1;
  const letters = ["A", "B", "C", "D"];
  if (!q) { p6State = { item: pickPart6(), qi: 0, answered: false, combo: p6State.combo, picks: {} }; return renderPart6(); }

  $("#view").innerHTML = `
    ${readSegHtml()}
    <div class="quizhead">
      <span class="tag gold">${it.type} · 第 ${idx}/${PART6.length} 篇 · 第 ${p6State.qi + 1}/${it.questions.length} 空</span>
      <span class="combo">${p6State.combo > 1 ? "🔥 连击 " + p6State.combo : ""}</span>
    </div>

    <div class="passage">${p6PassageHtml(it, q.blank)}</div>

    <div class="qtext">第 ${q.blank} 空 — 选择最合适的选项</div>
    <div class="opts" id="opts">
      ${q.options.map((o, i) => `<button class="opt" data-i="${i}"><span class="k">${letters[i]}</span><span>${o}</span></button>`).join("")}
    </div>
    <div id="fb"></div>
    <div style="height:14px"></div>
    <button class="btn" id="nextBtn" style="display:none">下一空 →</button>
  `;
  $("#view").scrollTop = 0;
  bindReadSeg();
  $$("#opts .opt").forEach(b => b.addEventListener("click", () => answerPart6(Number(b.dataset.i))));
  $("#nextBtn").addEventListener("click", () => {
    sfxTap();
    if (p6State.qi >= p6State.item.questions.length - 1) {
      p6State = { item: pickPart6(), qi: 0, answered: false, combo: p6State.combo, picks: {} };
    } else {
      p6State.qi++; p6State.answered = false;
    }
    renderPart6();
  });
}

function answerPart6(choice) {
  if (p6State.answered) return;
  const it = p6State.item, q = it.questions[p6State.qi];
  const ok = choice === q.answer;
  p6State.answered = true;
  p6State.picks[q.blank] = q.options[choice];
  const combo = ok ? p6State.combo + 1 : 0;
  p6State.combo = combo;
  recordAnswer(ok, combo, "read");
  if (!ok) addWrong({ kind: "read", q: "Part 6 第 " + q.blank + " 空：" + it.type, text: it.passage, options: q.options, answer: q.answer, tip: q.tip });

  const letters = ["A", "B", "C", "D"];
  $$("#opts .opt").forEach((b, i) => {
    b.classList.add("dimmed");
    if (i === q.answer) b.classList.add("correct");
    if (i === choice && !ok) b.classList.add("wrong");
  });
  const gain = addXp(ok ? 10 : 3, combo);
  ok ? sfxOk() : sfxNo();

  const pEl = $(".passage");
  if (pEl) pEl.innerHTML = p6PassageHtml(it, -1);

  $("#fb").innerHTML = `
    <div class="feedback ${ok ? "ok" : "no"}">
      <b>${ok ? "✅ 正确 +" + gain + " XP" : "❌ 正确答案是 " + letters[q.answer] + "：" + esc(q.options[q.answer]) + " +" + gain + " XP"}</b><br>
      ${q.tip || ""}
      ${q.words && q.words.length ? `<div class="row" style="flex-wrap:wrap;gap:6px;margin-top:10px">
        ${q.words.map((w, i) => `<button class="chip" data-p6w="${i}" style="font-size:11px">🔈 ${w.w}</button>`).join("")}
      </div>` : ""}
    </div>`;
  $$("#fb [data-p6w]").forEach(b => b.addEventListener("click", () => {
    const w = q.words[Number(b.dataset.p6w)];
    speakWord(w.w); toast(w.w + " " + w.m);
  }));
  const nb = $("#nextBtn");
  nb.style.display = "block";
  const last = p6State.qi >= it.questions.length - 1;
  nb.textContent = last ? "换一篇 →" : "下一空 →";
  nb.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function pickReading() {
  let pool = READING.filter(x => !state.seenRead.includes(x.id));
  if (!pool.length) { state.seenRead = []; pool = READING.slice(); }
  const item = rand(pool);
  state.seenRead.push(item.id);
  if (state.seenRead.length > 4) state.seenRead.shift();
  save();
  return item;
}

function renderRead() {
  if (readMode === "grammar") return renderGrammar();
  if (readMode === "part6") return renderPart6();
  if (readState.item && readState.answered) {
    if (readState.qi >= readState.item.questions.length - 1) {
      readState = { item: pickReading(), qi: 0, combo: readState.combo || 0, answered: false, right: 0 };
    } else {
      readState.qi++; readState.answered = false;
    }
  }
  if (!readState.item) readState = { item: pickReading(), qi: 0, combo: readState.combo || 0, answered: false, right: 0 };
  const it = readState.item;
  const q = it.questions[readState.qi];
  const letters = ["A", "B", "C", "D"];

  $("#view").innerHTML = `
    ${readSegHtml()}
    <div class="quizhead">
      <span class="tag gold">${it.type} · 第 ${readState.qi + 1}/${it.questions.length} 题</span>
      <span class="combo">${readState.combo > 1 ? "🔥 连击 " + readState.combo : ""}</span>
    </div>

    <div class="passage">
      <div class="ph">READING · ${it.id}</div>${it.passage}
    </div>

    <div class="qtext">${q.q}</div>
    <div class="opts" id="opts">
      ${q.options.map((o, i) => `<button class="opt" data-i="${i}"><span class="k">${letters[i]}</span><span>${o}</span></button>`).join("")}
    </div>
    <div id="fb"></div>
    <div style="height:14px"></div>
    <button class="btn" id="nextBtn" style="display:none">下一题 →</button>
  `;
  $("#view").scrollTop = 0;
  bindReadSeg();

  $$("#opts .opt").forEach(btn => btn.addEventListener("click", () => answerRead(Number(btn.dataset.i))));
  $("#nextBtn").addEventListener("click", () => {
    sfxTap();
    const it2 = readState.item;
    if (readState.qi >= it2.questions.length - 1) {
      readState = { item: pickReading(), qi: 0, combo: readState.combo, answered: false, right: 0 };
    } else {
      readState.qi++; readState.answered = false;
    }
    renderRead();
  });
}

function answerRead(choice) {
  if (readState.answered) return;
  const it = readState.item, q = it.questions[readState.qi];
  const ok = choice === q.answer;
  readState.answered = true;
  const combo = ok ? readState.combo + 1 : 0;
  readState.combo = combo;
  if (ok) readState.right++;
  recordAnswer(ok, combo, "read");
  if (!ok) addWrong({ kind: "read", q: q.q, text: it.passage, options: q.options, answer: q.answer, tip: q.tip });

  const letters = ["A", "B", "C", "D"];
  $$("#opts .opt").forEach((b, i) => {
    b.classList.add("dimmed");
    if (i === q.answer) b.classList.add("correct");
    if (i === choice && !ok) b.classList.add("wrong");
  });
  const gain = addXp(ok ? 10 : 3, combo);
  ok ? sfxOk() : sfxNo();

  $("#fb").innerHTML = `
    <div class="feedback ${ok ? "ok" : "no"}">
      <b>${ok ? "✅ 正确 +" + gain + " XP" : "❌ 正确答案是 " + letters[q.answer] + " +" + gain + " XP"}</b><br>
      ${q.tip}
      ${q.words && q.words.length ? `<div class="row" style="flex-wrap:wrap;gap:6px;margin-top:10px">
        ${q.words.map((w, i) => `<button class="chip" data-w="${i}" style="font-size:11px">🔈 ${w.w}</button>`).join("")}
      </div>` : ""}
    </div>`;
  $$("#fb [data-w]").forEach(b => b.addEventListener("click", () => {
    const w = q.words[Number(b.dataset.w)];
    speakWord(w.w); toast(w.w + " " + w.m);
  }));

  const last = readState.qi >= it.questions.length - 1;
  const nb = $("#nextBtn");
  nb.style.display = "block";
  nb.textContent = last ? `完成本篇（答对 ${readState.right}/3）→ 换一篇` : "下一题 →";
  nb.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

/* ---------- 词汇库 ---------- */
let vocabMode = "flash";
let vocabQuery = "";
let vocabCat = "全部";
let flash = { word: null, flipped: false };
let vquiz = { word: null, options: [], answer: 0, picked: -1 };
let reviewStar = false;

function isStar(id) { return (state.starred || []).indexOf(id) >= 0; }
function toggleStar(id) {
  const arr = state.starred || [];
  const i = arr.indexOf(id);
  if (i >= 0) arr.splice(i, 1); else arr.push(id);
  state.starred = arr;
  save();
  return i < 0;
}

function getWord() {
  if (reviewStar) {
    const starred = VOCAB.filter(v => isStar(v.id));
    if (starred.length) return rand(starred);
    reviewStar = false;
  }
  const pool = VOCAB.filter(v => !state.learned[v.id] || state.learned[v.id].box < 3);
  const src = pool.length ? pool : VOCAB;
  let w = rand(src);
  let guard = 0;
  while (flash.word && w.id === flash.word.id && src.length > 1 && guard++ < 20) w = rand(src);
  return w;
}
function markWord(id, ok) {
  const cur = state.learned[id] || { box: 0, seen: 0, ok: 0 };
  cur.seen = (cur.seen || 0) + 1;
  if (ok) { cur.box = Math.min(5, (cur.box || 0) + 1); cur.ok = (cur.ok || 0) + 1; }
  else cur.box = Math.max(1, (cur.box || 0) - 1);
  cur.due = Date.now() + [0, 1, 2, 4, 7, 15][cur.box] * 86400000;
  state.learned[id] = cur;
  save();
}

function renderVocab() {
  $("#view").innerHTML = `
    <div class="seg">
      <button data-m="flash" class="${vocabMode === "flash" ? "on" : ""}">闪卡</button>
      <button data-m="list" class="${vocabMode === "list" ? "on" : ""}">词库</button>
      <button data-m="quiz" class="${vocabMode === "quiz" ? "on" : ""}">测验</button>
      <button data-m="star" class="${vocabMode === "star" ? "on" : ""}">生词本 ${state.starred.length || 0}</button>
    </div>
    <div id="vocabBody"></div>
  `;
  $$(".seg button").forEach(b => b.addEventListener("click", () => {
    sfxTap(); vocabMode = b.dataset.m; renderVocab();
  }));
  if (vocabMode === "flash") renderFlash();
  else if (vocabMode === "list") renderWordList();
  else if (vocabMode === "star") renderStarred();
  else renderVocabQuiz();
}

function renderFlash() {
  if (!flash.word) flash = { word: getWord(), flipped: false };
  const w = flash.word;
  const mastered = state.learned[w.id] && state.learned[w.id].box;
  const hit = w.ex.match(new RegExp(w.w, "i"));
  const exHtml = w.ex.replace(new RegExp("\\b(" + (hit ? hit[0] : w.w) + ")\\b", "i"), "<i>$1</i>");

  $("#vocabBody").innerHTML = `
    <div class="flash" id="flashCard">
      <div class="word">${w.w}</div>
      <div class="ipa">${w.ipa} · ${w.pos}</div>
      ${flash.flipped
        ? `<div class="ans">${w.cn}</div>
           <div class="ex">${exHtml}<br><span style="color:var(--dim)">${w.exCn}</span></div>`
        : `<div class="hidden-ans">轻点卡片查看释义</div>`}
      <div class="hint">${mastered ? "熟练度 " + "★".repeat(mastered) + "☆".repeat(5 - mastered) : "尚未学习"} · ${w.cat}</div>
    </div>
    <div class="row" style="gap:10px;margin-bottom:10px">
      <button class="btn ghost" id="sayBtn">🔈 发音</button>
      <button class="btn ghost" id="starBtn">${isStar(w.id) ? "★ 已收藏" : "☆ 收藏"}</button>
      <button class="btn ghost" id="nextWord">↻ 换一个</button>
    </div>
    <div class="row" style="gap:10px">
      <button class="btn ghost" id="noBtn">😵 不认识</button>
      <button class="btn mint" id="yesBtn">😎 认识</button>
    </div>
    <p class="small dim" style="margin-top:14px;text-align:center">连续答对 3 次即算“已掌握”，首页可查看进度</p>
  `;
  $("#flashCard").addEventListener("click", () => {
    if (!flash.flipped) {
      flash.flipped = true; renderFlash();
      speakWord(w.w, w.id);
    }
  });
  $("#sayBtn").addEventListener("click", () => speakWord(w.w, w.id));
  $("#starBtn").addEventListener("click", () => {
    const added = toggleStar(w.id);
    toast(added ? "已加入生词本" : "已移出生词本");
    renderVocab();
  });
  $("#nextWord").addEventListener("click", () => { flash = { word: getWord(), flipped: false }; renderFlash(); });
  $("#yesBtn").addEventListener("click", () => {
    markWord(w.id, true);
    const gain = addXp(6, 0);
    sfxOk(); toast("已记录 ✓ +" + gain + " XP");
    flash = { word: getWord(), flipped: false }; renderFlash();
  });
  $("#noBtn").addEventListener("click", () => {
    markWord(w.id, false);
    const gain = addXp(2, 0);
    toast("没关系，多复习几次");
    flash = { word: getWord(), flipped: false }; renderFlash();
  });
}

function renderStarred() {
  const list = VOCAB.filter(v => isStar(v.id));
  $("#vocabBody").innerHTML = `
    <div class="card">
      <div class="row between">
        <div><h2 style="margin:0">生词本</h2><div class="small dim" style="margin-top:4px">${list.length} 个收藏词</div></div>
        <button class="btn ghost sm" id="reviewStar">开始复习</button>
      </div>
    </div>
    ${list.length ? `<div class="vlist">${list.map(v => `<div class="vrow" data-id="${v.id}">
      <div class="grow"><div class="w">${v.w} <span class="small dim">${v.pos}</span></div><div class="m">${v.cn}</div></div>
      <span class="small" data-star="${v.id}" style="cursor:pointer;font-size:16px">★</span>
    </div>`).join("")}</div>` : `<div class="card" style="text-align:center;padding:26px 16px">
      <div style="font-size:30px">☆</div>
      <p class="small dim" style="margin:8px 0 0">生词本还是空的。在闪卡或词库点星标，把记不住的词收进来。</p>
    </div>`}
  `;
  const rb = $("#reviewStar");
  if (rb) rb.addEventListener("click", () => {
    if (!list.length) return toast("先收藏几个词");
    reviewStar = true; vocabMode = "flash"; flash = { word: null, flipped: false };
    renderVocab();
  });
  $$("[data-star]").forEach(el => el.addEventListener("click", e => {
    e.stopPropagation();
    toggleStar(Number(el.dataset.star)); renderStarred();
  }));
  $$(".vrow").forEach(r => r.addEventListener("click", () => {
    const v = VOCAB.filter(x => x.id === Number(r.dataset.id))[0];
    if (v) speakWord(v.w, v.id);
  }));
}

let vocabPage = 1;
const PAGE_SIZE = 40;
let searchTimer = null;

function renderWordList() {
  const cats = ["全部", "办公", "沟通", "财务", "人力", "差旅", "通用"];
  const q = vocabQuery.trim().toLowerCase();
  const list = VOCAB.filter(v =>
    (vocabCat === "全部" || v.cat === vocabCat) &&
    (!q || v.w.toLowerCase().includes(q) || v.cn.includes(q))
  );
  const shown = list.slice(0, vocabPage * PAGE_SIZE);
  $("#vocabBody").innerHTML = `
    <input class="searchbar" id="vsearch" placeholder="搜索 ${VOCAB.length} 个单词或中文释义…" value="${vocabQuery}">
    <div class="row" style="flex-wrap:wrap;gap:6px;margin-bottom:12px">
      ${cats.map(c => `<button class="chip" data-c="${c}" style="${vocabCat === c ? "background:var(--brand);border-color:var(--brand)" : ""}">${c}</button>`).join("")}
    </div>
    <div class="small dim" style="margin-bottom:8px">共 ${list.length} 词 · 已显示 ${shown.length} · 点击朗读</div>
    <div class="vlist">
      ${shown.map(v => {
        const b = (state.learned[v.id] && state.learned[v.id].box) || 0;
        return `<div class="vrow" data-id="${v.id}">
          <div class="grow">
            <div class="w">${v.w} <span class="small dim">${v.pos}</span></div>
            <div class="m">${v.cn}</div>
          </div>
          <span class="small" data-star="${v.id}" style="cursor:pointer;font-size:15px;margin-right:6px">${isStar(v.id) ? "★" : "☆"}</span>
          ${b >= 3 ? `<span class="done">已掌握 ★${b}</span>` : `<span class="small dim">${b ? "★" + b : "未学"}</span>`}
        </div>`;
      }).join("") || `<p class="dim small">没有找到匹配的词</p>`}
    </div>
    ${shown.length < list.length ? `<button class="btn ghost" id="moreBtn" style="margin-top:12px">加载更多（还剩 ${list.length - shown.length} 词）</button>` : ""}
  `;
  $("#vsearch").addEventListener("input", e => {
    vocabQuery = e.target.value;
    const pos = e.target.selectionStart;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      vocabPage = 1;
      renderWordList();
      const el = $("#vsearch"); el.focus(); el.setSelectionRange(pos, pos);
    }, 220);
  });
  $$("[data-c]").forEach(b => b.addEventListener("click", () => { vocabCat = b.dataset.c; vocabPage = 1; renderWordList(); }));
  const mb = $("#moreBtn");
  if (mb) mb.addEventListener("click", () => { vocabPage++; renderWordList(); });
  $$("[data-star]").forEach(el => el.addEventListener("click", e => {
    e.stopPropagation();
    const added = toggleStar(Number(el.dataset.star));
    toast(added ? "已加入生词本" : "已移出生词本");
    renderWordList();
  }));
  $$(".vrow").forEach(r => r.addEventListener("click", () => {
    const v = VOCAB.find(x => x.id === Number(r.dataset.id));
    if (v) speakWord(v.w, v.id);
    toast(v.w + " " + v.cn);
  }));
}

function renderVocabQuiz() {
  if (!vquiz.word) newVocabQuiz();
  const v = vquiz.word;
  const letters = ["A", "B", "C", "D"];
  const answered = vquiz.picked >= 0;
  $("#vocabBody").innerHTML = `
    <div class="card solid" style="text-align:center;padding:24px 16px">
      <div class="small dim">选出正确的中文释义</div>
      <div style="font-size:30px;font-weight:900;margin:8px 0">${v.w}</div>
      <div class="small dim">${v.ipa} · ${v.pos}</div>
      <button class="btn ghost sm" id="qSay" style="margin-top:12px">🔈 朗读</button>
    </div>
    <div class="opts" id="qopts">
      ${vquiz.options.map((o, i) => `<button class="opt" data-i="${i}"><span class="k">${letters[i]}</span><span>${o}</span></button>`).join("")}
    </div>
    <div id="qfb"></div>
    <div style="height:12px"></div>
    <button class="btn" id="qnext" style="display:${answered ? "block" : "none"}">下一个 →</button>
  `;
  $("#qSay").addEventListener("click", () => speakWord(v.w, v.id));
  if (answered) {
    $$("#qopts .opt").forEach((b, i) => {
      b.classList.add("dimmed");
      if (i === vquiz.answer) b.classList.add("correct");
      if (i === vquiz.picked && i !== vquiz.answer) b.classList.add("wrong");
    });
  } else {
    $$("#qopts .opt").forEach(b => b.addEventListener("click", () => {
      vquiz.picked = Number(b.dataset.i);
      const ok = vquiz.picked === vquiz.answer;
      markWord(v.id, ok);
      recordAnswer(ok, 0, "vocab");
      if (!ok) addWrong({ kind: "vocab", q: v.w, options: vquiz.options, answer: vquiz.answer, tip: v.cn + " · " + v.ex + " " + v.exCn });
      const gain = addXp(ok ? 8 : 2, 0);
      ok ? sfxOk() : sfxNo();
      renderVocabQuiz();
      $("#qfb").innerHTML = `<div class="feedback ${ok ? "ok" : "no"}" style="margin-top:12px">
        <b>${ok ? "✅ 正确 +" + gain + " XP" : "❌ 正确释义：" + v.cn}</b><br>${v.ex}<br><span style="color:var(--dim)">${v.exCn}</span></div>`;
    }));
  }
  $("#qnext").addEventListener("click", () => { newVocabQuiz(); renderVocabQuiz(); });
}

function newVocabQuiz() {
  const v = rand(VOCAB);
  const others = shuffle(VOCAB.filter(x => x.id !== v.id)).slice(0, 3).map(x => x.cn);
  const options = shuffle([v.cn, ...others]);
  vquiz = { word: v, options, answer: options.indexOf(v.cn), picked: -1 };
}

/* ---------- 我的 ---------- */
function heatCells() {
  const out = [];
  for (let i = 27; i >= 0; i--) {
    const d = new Date(); d.setDate(d.getDate() - i);
    const k = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const xp = state.days[k] || 0;
    const v = xp === 0 ? 0 : xp < 60 ? 1 : xp < 120 ? 2 : 3;
    out.push(`<i data-v="${v}" title="${k} · ${xp}XP"></i>`);
  }
  return out.join("");
}

function renderMe() {
  const li = levelInfo();
  const acc = state.answered ? Math.round(state.correct / state.answered * 100) : 0;
  const learned = Object.values(state.learned).filter(v => v.box >= 3).length;
  const cells = [];
  $("#view").innerHTML = `
    <div class="card" style="text-align:center">
      <div class="tag mint">LV.${li.lv} · ${li.title}</div>
      <div style="font-size:34px;font-weight:900;margin:10px 0 0">${state.xp} XP</div>
      <div class="small dim">距离 LV.${li.lv + 1} 还差 ${li.need - li.cur} XP</div>
      <div class="bar"><i style="width:${Math.round(li.cur / li.need * 100)}%"></i></div>
    </div>

    <div class="stat-grid">
      <div class="stat"><div class="n">${state.answered}</div><div class="l">累计答题</div></div>
      <div class="stat"><div class="n">${acc}%</div><div class="l">正确率</div></div>
      <div class="stat"><div class="n">${learned}/${VOCAB.length}</div><div class="l">已掌握词汇</div></div>
      <div class="stat"><div class="n">${streakDays()} 天</div><div class="l">连续学习</div></div>
    </div>

    <div class="card">
      <div class="row between"><h2 style="margin:0">最近 28 天</h2><span class="small dim">颜色越深 XP 越多</span></div>
      <div class="heat">${heatCells()}</div>
    </div>

    <div class="card">
      <h2>设置</h2>
      <div class="row between" style="margin-bottom:14px">
        <span class="small">朗读语速</span>
        <div class="row" style="gap:6px">
          ${[0.7, 0.85, 1, 1.15].map(r => `<button class="chip" data-rate="${r}" style="${state.settings.rate === r ? "background:var(--brand);border-color:var(--brand)" : ""}">${r}x</button>`).join("")}
        </div>
      </div>
      <div class="row between" style="margin-bottom:14px">
        <span class="small">进入听力题自动播放</span>
        <button class="chip" id="autoBtn" style="${state.settings.autoplay ? "background:var(--mint);color:#04231a" : ""}">${state.settings.autoplay ? "开" : "关"}</button>
      </div>
      <div class="row between">
        <span class="small">音效</span>
        <button class="chip" id="sfxBtn" style="${state.settings.sfx ? "background:var(--mint);color:#04231a" : ""}">${state.settings.sfx ? "开" : "关"}</button>
      </div>
    </div>

    <div class="card">
      <h2>更多功能</h2>
      <div class="row" style="flex-wrap:wrap;gap:8px">
        <button class="btn ghost sm" id="goAch">🏆 成就中心</button>
        <button class="btn ghost sm" id="goWrong">📕 错题本</button>
        <button class="btn ghost sm" id="goAccount">👤 账号与用户</button>
        <button class="btn ghost sm" id="goWordMgr">🔤 词汇管理</button>
      </div>
    </div>

    <div class="card">
      <div class="row between" style="margin-bottom:8px">
        <h2 style="margin:0">题库管理</h2>
        <span class="small dim">导入即生效</span>
      </div>
      <p class="small dim" style="margin-bottom:10px">加题不用重新发布版本：这里导入 JSON，或填一个远程 JSON 地址，每次打开自动更新。</p>
      <button class="btn ghost sm" id="contentBtn">打开题库管理</button>
    </div>

    <div class="card">
      <h2>关于题库</h2>
      <p class="small dim">听力 ${LISTENING.length} 题 · Part 1 图片 ${typeof PART1 !== "undefined" ? PART1.length : 0} 题 · 阅读 ${READING.length} 篇 · Part 6 ${typeof PART6 !== "undefined" ? PART6.length : 0} 篇 · 语法 ${GRAMMAR.length} 题 · 词汇 ${VOCAB.length} 词。<br>
      账号进度已保存到云端数据库。</p>
      <div class="row" style="gap:8px;flex-wrap:wrap;margin-top:8px">
        <button class="btn ghost sm" id="updateBtn">检查更新</button>
        <button class="btn ghost sm" id="resetBtn" style="color:var(--rose)">重置学习进度</button>
      </div>
    </div>
  `;
  $$("[data-rate]").forEach(b => b.addEventListener("click", () => {
    state.settings.rate = Number(b.dataset.rate); save(); renderMe();
  }));
  $("#autoBtn").addEventListener("click", () => {
    state.settings.autoplay = !state.settings.autoplay; save(); renderMe();
  });
  $("#sfxBtn").addEventListener("click", () => {
    state.settings.sfx = !state.settings.sfx; save(); refreshChips(); renderMe();
  });
  $("#contentBtn").addEventListener("click", contentSheet);
  $("#goAch").addEventListener("click", () => switchTab("ach"));
  $("#goWrong").addEventListener("click", () => switchTab("wrong"));
  $("#goAccount").addEventListener("click", () => switchTab("account"));
  $("#goWordMgr").addEventListener("click", () => { vocabMode = "list"; switchTab("vocab"); });
  $("#updateBtn").addEventListener("click", function () {
    toast("正在拉取最新版本…");
    var done = function () { sessionStorage.removeItem("sw_reloaded"); location.reload(); };
    if ("serviceWorker" in navigator && navigator.serviceWorker.getRegistrations) {
      navigator.serviceWorker.getRegistrations().then(function (regs) {
        return Promise.all(regs.map(function (r) { return r.unregister(); }));
      }).then(function () {
        return "caches" in window ? caches.keys().then(function (ks) {
          return Promise.all(ks.map(function (k) { return caches.delete(k); }));
        }) : null;
      }).then(done).catch(done);
    } else {
      done();
    }
  });
  $("#resetBtn").addEventListener("click", () => {
    if (confirm("确定清空所有 XP、连击与词汇进度？")) {
      state = clone(DEFAULT_STATE); save(); refreshChips(); switchTab("home");
    }
  });
}

/* ---------- 模拟测验 ---------- */
let mockState = null;

function buildMockItems() {
  const list = [];
  shuffle(LISTENING.slice()).slice(0, 5).forEach(it => list.push({ kind: "listen", it: it }));
  shuffle(READING.slice()).slice(0, 3).forEach(p => {
    p.questions.forEach((q, qi) => list.push({ kind: "read", it: p, qi: qi }));
  });
  shuffle(GRAMMAR.slice()).slice(0, 10).forEach(it => list.push({ kind: "grammar", it: it }));
  return list;
}

function startMock() {
  mockState = {
    items: buildMockItems(), i: 0, picked: [],
    startedAt: Date.now(), deadline: Date.now() + 45 * 60000, done: false
  };
  renderMock();
}

function fmtLeft(ms) {
  const t = Math.max(0, Math.floor(ms / 1000));
  return pad(Math.floor(t / 60)) + ":" + pad(t % 60);
}

function mockEstimate(sec) {
  const lp = sec.listen[1] ? sec.listen[0] / sec.listen[1] : 0;
  const rTotal = sec.read[1] + sec.grammar[1];
  const rRight = sec.read[0] + sec.grammar[0];
  const rp = rTotal ? rRight / rTotal : 0;
  const L = Math.round(5 + 490 * Math.pow(lp, 0.85));
  const R = Math.round(5 + 490 * Math.pow(rp, 0.85));
  return { L: L, R: R, total: Math.min(990, L + R) };
}

function finishMock() {
  const m = mockState;
  if (!m || m.done) return;
  const total = m.items.length;
  let right = 0;
  const sec = { listen: [0, 0], read: [0, 0], grammar: [0, 0] };
  m.items.forEach((x, i) => {
    const a = mockCurrentOf(x).answer;
    sec[x.kind][1]++;
    if (m.picked[i] === a) { right++; sec[x.kind][0]++; }
    else if (m.picked[i] != null) { const snap = mockWrongOf(x); if (snap) addWrong(snap); }
  });
  const mins = Math.max(1, Math.round((Date.now() - m.startedAt) / 60000));
  const est = mockEstimate(sec);
  m.result = { right: right, total: total, pct: Math.round(right / total * 100), mins: mins, sec: sec, est: est };
  state.mockBest = Math.max(state.mockBest || 0, m.result.pct);
  state.mockCount = (state.mockCount || 0) + 1;
  state.mockHistory.unshift({ at: Date.now(), total: est.total, L: est.L, R: est.R, right: right, n: total, pct: m.result.pct });
  state.mockHistory = state.mockHistory.slice(0, 5);
  state.answered += total;
  state.correct += right;
  const mm = state.mod.mock || (state.mod.mock = { a: 0, c: 0 });
  mm.a += total; mm.c += right;
  if (right > 0) addXp(right * 2, 0);
  Player.stop();
  save();
  m.done = true;
  renderMock();
}

function mockCurrent() {
  const m = mockState, cur = m.items[m.i];
  if (cur.kind === "listen") return { q: cur.it.q, options: cur.it.options, answer: cur.it.answer };
  if (cur.kind === "grammar") return { q: cur.it.q, options: cur.it.options, answer: cur.it.answer };
  const q = cur.it.questions[cur.qi];
  return { q: q.q, options: q.options, answer: q.answer };
}

function renderMock() {
  if (!mockState) {
    $("#view").innerHTML = `
      <div class="quizhead"><span class="tag gold">模拟测验</span><span class="small dim">${LISTENING.length + READING.length * 3 + GRAMMAR.length} 题库随机抽题</span></div>
      <div class="card">
        <h2>一次完整模考</h2>
        <p class="small dim" style="line-height:1.9;margin:0 0 12px">
          · 听力 5 题（可反复播放）<br>
          · 阅读 3 篇 9 题<br>
          · 语法 10 题<br>
          共 24 题，作答过程中不提示对错，交卷后统一给分。
        </p>
        ${state.mockCount ? `<p class="small dim" style="margin:0 0 12px">历史最好成绩：${state.mockBest}% · 已考 ${state.mockCount} 次</p>` : ""}
        <button class="btn" id="mockStart">开始模考</button>
      </div>`;
    $("#mockStart").addEventListener("click", () => { sfxTap(); startMock(); });
    return;
  }

  const m = mockState;
  if (m.done) {
    const r = m.result || {};
    const sec = r.sec || { listen: [0, 0], read: [0, 0], grammar: [0, 0] };
    const est = r.est || { L: 5, R: 5, total: 10 };
    const hist = state.mockHistory || [];
    $("#view").innerHTML = `
      <div class="card mock-result">
        <div class="small dim">托业估分（满分 990）</div>
        <div class="score">${est.total}</div>
        <div class="small dim" style="margin-top:6px">听力 ${est.L} · 阅读 ${est.R}</div>
        <div class="bar" style="margin-top:14px"><i style="width:${Math.round(est.total / 990 * 100)}%"></i></div>
        <div class="small dim" style="margin-top:8px">答对 ${r.right}/${r.total} 题 · 正确率 ${r.pct}% · 用时约 ${r.mins} 分钟</div>
      </div>
      <div class="card">
        <h2>分项成绩</h2>
        ${[["listen", "听力"], ["read", "阅读"], ["grammar", "语法"]].map(([k, label]) => {
          const d = sec[k];
          const p = d[1] ? Math.round(d[0] / d[1] * 100) : 0;
          return `<div style="margin-bottom:12px">
            <div class="row between small" style="margin-bottom:5px"><span>${label}</span><span class="dim">${d[0]}/${d[1]} · ${p}%</span></div>
            <div class="bar"><i style="width:${p}%"></i></div>
          </div>`;
        }).join("")}
      </div>
      <div class="card">
        <h2>模考历史</h2>
        ${hist.length ? hist.map(h => `<div class="row between" style="padding:8px 0;border-bottom:1px solid var(--line)">
          <span class="small dim">${new Date(h.at).toLocaleDateString()}</span>
          <span class="small">${h.total} 分 · 听 ${h.L} / 读 ${h.R}</span>
        </div>`).join("") : `<p class="small dim" style="margin:0">还没有记录</p>`}
      </div>
      <div class="card"><p class="small dim" style="margin:0">错题已自动收进错题本，可到「错题本」集中重练。</p></div>
      <button class="btn" id="mockAgain">再考一次</button>
      <div style="height:10px"></div>
      <button class="btn ghost" id="mockHome">返回首页</button>`;
    $("#mockAgain").addEventListener("click", () => { sfxTap(); startMock(); });
    $("#mockHome").addEventListener("click", () => { mockState = null; switchTab("home"); });
    return;
  }

  const cur = m.items[m.i];
  const q = mockCurrent();
  const picked = m.picked[m.i];
  const letters = ["A", "B", "C", "D"];
  const label = cur.kind === "listen" ? "听力" : cur.kind === "read" ? "阅读" : "语法";
  $("#view").innerHTML = `
    <div class="quizhead">
      <span class="tag gold">模拟测验 · ${label}</span>
      <span class="small dim"><span id="mockTimer">⏱ ${fmtLeft(m.deadline - Date.now())}</span> · ${m.i + 1}/${m.items.length}</span>
    </div>
    <div class="mockbar"><i style="width:${Math.round((m.i) / m.items.length * 100)}%"></i></div>
    ${cur.kind === "listen" ? `
      <div class="audio-box" style="margin-bottom:12px">
        <button class="playbtn" id="playBtn">▶</button>
        <div class="small dim" id="playHint">听音频，选出最合适的答案</div>
      </div>` : ""}
    ${cur.kind === "read" ? `<div class="mock-passage">${esc(cur.it.passage)}</div>` : ""}
    <div class="mockq">${cur.kind === "grammar" ? esc(q.q).replace(/_{3,}/g, '<b style="color:var(--brand)">___</b>') : esc(q.q)}</div>
    <div class="opts" id="opts">
      ${q.options.map((o, i) => `<button class="opt${picked === i ? " correct" : ""}${picked != null && picked !== i ? " dimmed" : ""}" data-i="${i}"><span class="k">${letters[i]}</span><span>${esc(o)}</span></button>`).join("")}
    </div>
    <div style="height:14px"></div>
    <button class="btn" id="mockNext" style="display:${picked != null ? "block" : "none"}">${m.i === m.items.length - 1 ? "交卷" : "下一题 →"}</button>
    <div style="height:10px"></div>
    <button class="btn ghost sm" id="mockQuit">退出模考</button>
  `;

  if (window.__mockTick) clearInterval(window.__mockTick);
  window.__mockTick = setInterval(() => {
    const el = document.getElementById("mockTimer");
    if (!el || !mockState || mockState.done) { clearInterval(window.__mockTick); return; }
    const left = mockState.deadline - Date.now();
    el.textContent = "⏱ " + fmtLeft(left);
    if (left <= 0) { clearInterval(window.__mockTick); finishMock(); }
  }, 1000);

  if (cur.kind === "listen") {
    $("#playBtn").addEventListener("click", () => {
      Player.play(cur.it.audio || ("audio/" + cur.it.id + ".mp3"), { rate: state.settings.rate, text: cur.it.script });
    });
  }
  $$("#opts .opt").forEach(b => b.addEventListener("click", () => {
    if (m.picked[m.i] != null) return;
    sfxTap();
    m.picked[m.i] = Number(b.dataset.i);
    renderMock();
  }));
  $("#mockNext").addEventListener("click", () => {
    sfxTap(); Player.stop();
    if (m.i >= m.items.length - 1) finishMock();
    else { m.i++; renderMock(); }
  });
  $("#mockQuit").addEventListener("click", () => {
    if (!confirm("退出模考？本次作答不记录成绩。")) return;
    mockState = null; switchTab("home");
  });
}

function mockCurrentOf(x) {
  if (x.kind === "listen" || x.kind === "grammar") return { answer: x.it.answer };
  return { answer: x.it.questions[x.qi].answer };
}

function mockWrongOf(x) {
  if (x.kind === "listen") return { kind: "listen", q: x.it.q, text: x.it.script, options: x.it.options, answer: x.it.answer, tip: x.it.tip };
  if (x.kind === "grammar") return { kind: "grammar", q: x.it.q, options: x.it.options, answer: x.it.answer, tip: x.it.tip + (x.it.point ? "（考点：" + x.it.point + "）" : "") };
  const q = x.it.questions[x.qi];
  return { kind: "read", q: q.q, text: x.it.passage, options: q.options, answer: q.answer, tip: q.tip };
}

/* ---------- 成就中心 ---------- */
function achList() {
  const learned = Object.values(state.learned).filter(v => v.box >= 3).length;
  const acc = state.answered ? state.correct / state.answered : 0;
  const st = streakDays();
  return [
    { em: "🎯", nm: "初次闯关", cur: state.answered, need: 1 },
    { em: "🔟", nm: "十题达成", cur: state.answered, need: 10 },
    { em: "💯", nm: "百题斩", cur: state.answered, need: 100 },
    { em: "🔥", nm: "连击 5", cur: state.bestCombo, need: 5 },
    { em: "⚡", nm: "连击 10", cur: state.bestCombo, need: 10 },
    { em: "📚", nm: "掌握 50 词", cur: learned, need: 50 },
    { em: "🧠", nm: "掌握 200 词", cur: learned, need: 200 },
    { em: "📅", nm: "连续 3 天", cur: st, need: 3 },
    { em: "🗓️", nm: "连续 7 天", cur: st, need: 7 },
    { em: "🎓", nm: "等级 5", cur: levelInfo().lv, need: 5 },
    { em: "🏅", nm: "正确率 80%", cur: state.answered >= 50 ? Math.round(acc * 100) : 0, need: 80 },
    { em: "📝", nm: "完成模考", cur: state.mockCount || 0, need: 1 }
  ];
}

function renderAch() {
  const list = achList();
  const got = list.filter(a => a.cur >= a.need).length;
  $("#view").innerHTML = `
    <div class="quizhead"><span class="tag gold">成就中心</span><span class="small dim">${got}/${list.length} 已点亮</span></div>
    <div class="card">
      <div class="row between"><span class="small dim">总进度</span><span class="small">${Math.round(got / list.length * 100)}%</span></div>
      <div class="bar" style="margin-top:8px"><i style="width:${Math.round(got / list.length * 100)}%"></i></div>
    </div>
    <div class="ach-grid">
      ${list.map(a => {
        const on = a.cur >= a.need;
        return `<div class="ach${on ? " on" : ""}">
          <div class="em">${a.em}</div>
          <div class="nm">${a.nm}</div>
          <div class="pg">${on ? "已达成" : Math.min(a.cur, a.need) + " / " + a.need}</div>
        </div>`;
      }).join("")}
    </div>`;
}

/* ---------- 账号与用户 ---------- */
function renderAccount() {
  const u = Auth.current() || { name: "游客", guest: true };
  const learned = Object.values(state.learned).filter(v => v.box >= 3).length;
  const srcLabel = u.guest ? "游客模式 · 数据仅存本机" : (u.local ? "本机账号 · 未连接云端" : "云端账号 · 已同步");

  $("#view").innerHTML = `
    <div class="quizhead"><span class="tag">账号与用户</span><span class="small dim">${u.guest ? "未登录" : (Auth.cloud ? "云端同步中" : "本机保存")}</span></div>
    <div class="card">
      <div class="row" style="align-items:center;gap:12px">
        <span class="u-avatar" style="width:46px;height:46px;border-radius:14px;font-size:17px">${esc(u.name || "客").slice(0, 1)}</span>
        <div class="grow">
          <div style="font-weight:800;font-size:16px">${esc(u.name || "游客")}</div>
          <div class="small dim">${srcLabel}</div>
        </div>
      </div>
      <div class="stat-grid" style="margin-top:14px">
        <div class="stat"><div class="n">${state.xp}</div><div class="l">积分</div></div>
        <div class="stat"><div class="n">${state.answered}</div><div class="l">答题</div></div>
        <div class="stat"><div class="n">${learned}</div><div class="l">掌握词</div></div>
        <div class="stat"><div class="n">${streakDays()}</div><div class="l">连续天</div></div>
      </div>
    </div>

    <div class="card">
      <h2>账号操作</h2>
      <div class="row" style="flex-wrap:wrap;gap:8px">
        ${u.guest ? `<button class="btn ghost sm" id="loginBtn2">登录 / 注册</button>`
          : (Auth.cloud ? `<button class="btn ghost sm" id="syncNow">立即同步</button>` : "")}
        <button class="btn ghost sm" id="exportAcc">导出备份</button>
        <button class="btn ghost sm" id="importAcc">导入备份</button>
      </div>
      <input type="file" id="accFile" accept=".json,application/json" style="display:none">
    </div>

    <div class="card">
      <h2>说明</h2>
      <p class="small dim" style="line-height:1.8;margin:0">${u.guest
        ? "当前是游客模式，学习进度只保存在本机浏览器，换设备不会同步。注册手机号后，进度会按账号分别保存。"
        : (u.local
          ? "当前用的是本机账号，进度只保存在这台设备的浏览器里，换设备或清理浏览器数据会丢失。建议定期用「导出备份」保存一份。"
          : "学习进度已保存到云端数据库。在其他设备上用同一个手机号登录，即可接着学。")}</p>
    </div>

    ${u.guest ? "" : `<button class="btn ghost" id="logoutBtn" style="color:var(--rose);margin-bottom:10px">退出登录</button>`}
  `;

  const refresh = () => renderAccount();
  const bind = (id, ev, fn) => { const el = $("#" + id); if (el) el.addEventListener(ev, fn); };

  bind("loginBtn2", "click", () => { Auth.setGuest(); showLogin(async () => enterApp()); });
  bind("logoutBtn", "click", async () => {
    if (!confirm("退出当前账号？")) return;
    await Auth.logout();
    Auth.setGuest();
    showLogin(async () => enterApp());
  });

  bind("syncNow", "click", async () => {
    const ok = await pushProgress();
    toast(ok ? "已同步到云端" : "同步失败，请稍后重试");
    refresh();
  });

  bind("exportAcc", "click", () => {
    const payload = { app: "toeic-quest", user: u.name, at: new Date().toISOString(), state: state };
    const blob = new Blob([JSON.stringify(payload, null, 1)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "toeic-backup-" + (u.name || "guest") + "-" + todayKey() + ".json";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    toast("备份已导出");
  });

  bind("importAcc", "click", () => { const f = $("#accFile"); if (f) f.click(); });
  bind("accFile", "change", e => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const fr = new FileReader();
    fr.onload = () => {
      try {
        const raw = JSON.parse(String(fr.result));
        const data = raw.state || raw;
        if (!data || typeof data.xp !== "number") throw new Error("不是有效的备份文件");
        state = normalizeState(data);
        save(); refreshChips(); toast("备份已恢复"); refresh();
      } catch (err) { alert("恢复失败：" + err.message); }
    };
    fr.readAsText(file);
  });
}

/* ---------- 侧边菜单 ---------- */
function updateDrawer() {
  const li = levelInfo();
  const lv = $("#dpLevel"), xp = $("#dpXp"), bar = $("#dpBar");
  if (!lv) return;
  const who = (typeof Auth !== "undefined" && Auth.current()) ? Auth.current() : { name: "游客" };
  lv.textContent = who.name + " · LV." + li.lv;
  xp.textContent = li.title + " · " + state.xp + " XP · 已答 " + state.answered + " 题";
  bar.style.width = Math.round(li.cur / li.need * 100) + "%";
  $$("#dpNav button").forEach(b => {
    const t = b.dataset.nav;
    const on = t === currentTab ||
      (currentTab === "read" && t === "grammar" && readMode === "grammar") ||
      (currentTab === "read" && t === "read" && readMode === "passage");
    b.classList.toggle("on", on);
  });
}
function openDrawer() {
  const d = $("#drawer");
  if (!d) return;
  updateDrawer();
  d.classList.add("show");
  const p = $("#drawerPanel");
  if (p) p.scrollTop = 0;
}
function closeDrawer() { const d = $("#drawer"); if (d) d.classList.remove("show"); }

function initDrawer() {
  const menuBtn = $("#menuBtn"), mask = $("#drawerMask");
  if (!menuBtn) return;   // 新版导航已移除侧边菜单
  menuBtn.addEventListener("click", () => { sfxTap(); openDrawer(); });
  if (mask) mask.addEventListener("click", closeDrawer);
  $$("#dpNav button").forEach(b => b.addEventListener("click", () => {
    const t = b.dataset.nav;
    closeDrawer(); sfxTap();
    if (t === "grammar") { readMode = "grammar"; switchTab("read"); }
    else if (t === "bank") { contentSheet(); }
    else if (t === "wordmgr") { vocabMode = "list"; switchTab("vocab"); }
    else if (t === "account") switchTab("account");
    else switchTab(t);
  }));
}

/* ---------- 启动 ---------- */
let booted = false;

function bootApp() {
  if (!booted) { TTS.init(); initDrawer(); booted = true; }
  Content.cache = Content.load();
  Content.apply();
  applyEdits();
  refreshChips();
  switchTab("home");

  const url = state.settings.contentUrl;
  if (url) {
    Content.pull(url).then(() => {
      const r = Content.apply();
      applyEdits();
      refreshChips();
      if (r.addedV + r.addedL + r.addedR + r.addedG > 0) {
        toast("题库已更新：" + r.addedV + " 词 / " + r.addedL + " 听力 / " + r.addedG + " 语法 / " + r.addedR + " 阅读");
        if (currentTab === "home" || currentTab === "vocab") switchTab(currentTab);
      }
    }).catch(() => {});
  }
}

async function enterApp() {
  const u = Auth.current() || (Auth.setGuest(), Auth.current());
  stateKey = Auth.stateKeyFor(u.uid);
  state = load();

  // 云端用户：与服务端进度合并（云端优先，云端为空则上传本地）
  if (!u.guest) {
    const remote = await pullProgress();
    if (remote && typeof remote.xp === "number") {
      if (!state.xp || remote.xp >= state.xp) {
        state = normalizeState(remote);
        try { localStorage.setItem(stateKey, JSON.stringify(state)); } catch (e) {}
      }
    } else if (state.xp > 0) {
      await pushProgress();
    }
  }

  const gate = $("#authGate");
  if (gate) { gate.classList.remove("on"); gate.hidden = true; }
  bootApp();
}

(async function init() {
  const qs = new URLSearchParams(location.search);
  await Auth.refresh();
  if (qs.get("login") === "ok" && history.replaceState) {
    history.replaceState(null, "", location.pathname);
  }
  if (Auth.current()) enterApp();
  else showLogin(function () { enterApp(); });
})();

document.addEventListener("pointerdown", function unlock() {
  if ("speechSynthesis" in window) speechSynthesis.getVoices();
  document.removeEventListener("pointerdown", unlock);
}, { once: true });
