/* ===== 运行时题库：内容与程序解耦 =====
   题库不再写死在发布版本里：
   1) 应用内导入 JSON（文件 / 粘贴）→ 存本地，立即生效
   2) 配置一个远程 JSON 地址 → 每次打开自动拉取，无需重新发布
   3) 清空自定义内容即可恢复内置题库
*/
const CONTENT_KEY = "toeic_content_v1";
const CUSTOM_ID_BASE = 10000;

const Content = {
  base: null,
  cache: { vocab: [], listening: [], reading: [], grammar: [] },

  ensureBase() {
    if (!this.base) {
      this.base = {
        vocab: VOCAB.slice(),
        listening: LISTENING.slice(),
        reading: READING.slice(),
        grammar: (typeof GRAMMAR !== "undefined" ? GRAMMAR : []).slice()
      };
    }
  },

  /* 稳定 id：同一单词无论顺序如何都得到同一 id，保证学习进度不丢 */
  hashWord(w) {
    const s = String(w).toLowerCase();
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return CUSTOM_ID_BASE + (h % 800000);
  },

  normKey(kind, item) {
    if (kind === "vocab") return String(item.w || "").trim().toLowerCase();
    if (kind === "listening") return String(item.script || "").replace(/[^a-z0-9]/gi, "").toLowerCase().slice(0, 120);
    if (kind === "grammar") return String(item.q || "").replace(/[^a-z0-9]/gi, "").toLowerCase().slice(0, 120);
    return String(item.passage || "").replace(/\s+/g, " ").trim().toLowerCase().slice(0, 150);
  },

  /* 接受数组或 {vocab,listening,reading}；尽量容错 */
  normalize(raw) {
    const out = { vocab: [], listening: [], reading: [], grammar: [] };
    if (!raw) return out;
    if (Array.isArray(raw)) {
      raw.forEach(it => {
        if (!it) return;
        if (it.script) out.listening.push(it);
        else if (it.passage || it.questions) out.reading.push(it);
        else if (it.options && it.answer !== undefined) out.grammar.push(it);
        else if (it.w) out.vocab.push(it);
      });
      return out;
    }
    out.vocab = Array.isArray(raw.vocab) ? raw.vocab : (Array.isArray(raw.words) ? raw.words : []);
    out.listening = Array.isArray(raw.listening) ? raw.listening : [];
    out.reading = Array.isArray(raw.reading) ? raw.reading : [];
    out.grammar = Array.isArray(raw.grammar) ? raw.grammar : [];
    return out;
  },

  load() {
    try {
      const raw = localStorage.getItem(CONTENT_KEY);
      return this.normalize(raw ? JSON.parse(raw) : null);
    } catch (e) {
      return { vocab: [], listening: [], reading: [], grammar: [] };
    }
  },

  save(data) {
    try {
      localStorage.setItem(CONTENT_KEY, JSON.stringify(data));
      this.cache = data;
      return true;
    } catch (e) {
      return false;
    }
  },

  clear() {
    try { localStorage.removeItem(CONTENT_KEY); } catch (e) {}
    this.cache = { vocab: [], listening: [], reading: [], grammar: [] };
  },

  /* 把自定义/远程内容合并进当前题库（按内容去重，重复项跳过） */
  apply() {
    this.ensureBase();
    const data = this.cache && (this.cache.vocab.length || this.cache.listening.length || this.cache.reading.length || (this.cache.grammar || []).length)
      ? this.cache : this.load();

    const vKeys = {};
    const vocab = this.base.vocab.map(v => { vKeys[this.normKey("vocab", v)] = 1; return v; });
    const usedIds = {};
    vocab.forEach(v => { usedIds[v.id] = 1; });

    let addedV = 0;
    data.vocab.forEach(v => {
      if (!v || !v.w) return;
      const k = this.normKey("vocab", v);
      if (!k || vKeys[k]) return;
      vKeys[k] = 1;
      let id = v.id || this.hashWord(v.w);
      while (usedIds[id]) id++;
      usedIds[id] = 1;
      vocab.push(Object.assign({
        ipa: "", pos: "", cn: "", ex: "", exCn: "", cat: "通用"
      }, v, { id: id }));
      addedV++;
    });

    const lKeys = {};
    const listening = this.base.listening.map(x => { lKeys[this.normKey("listening", x)] = 1; return x; });
    const lIds = {};
    listening.forEach(x => { lIds[x.id] = 1; });
    let addedL = 0, n = 1;
    data.listening.forEach(x => {
      if (!x || !x.script) return;
      const k = this.normKey("listening", x);
      if (!k || lKeys[k]) return;
      lKeys[k] = 1;
      let id = x.id;
      while (!id || lIds[id]) { id = "C" + n++; }
      lIds[id] = 1;
      listening.push(Object.assign({
        part: "Part 3", level: 1, q: "", options: [], answer: 0, tip: "", words: []
      }, x, { id: id }));
      addedL++;
    });

    const rKeys = {};
    const reading = this.base.reading.map(x => { rKeys[this.normKey("reading", x)] = 1; return x; });
    const rIds = {};
    reading.forEach(x => { rIds[x.id] = 1; });
    let addedR = 0, m = 1;
    data.reading.forEach(x => {
      if (!x || !x.passage) return;
      const k = this.normKey("reading", x);
      if (!k || rKeys[k]) return;
      rKeys[k] = 1;
      let id = x.id;
      while (!id || rIds[id]) { id = "CR" + m++; }
      rIds[id] = 1;
      reading.push(Object.assign({
        type: "自定义", level: 1, questions: []
      }, x, { id: id }));
      addedR++;
    });

    const gKeys = {};
    const grammarBase = this.base.grammar.map(x => { gKeys[this.normKey("grammar", x)] = 1; return x; });
    const gIds = {};
    grammarBase.forEach(x => { gIds[x.id] = 1; });
    let addedG = 0, p = 1;
    (data.grammar || []).forEach(x => {
      if (!x || !x.q) return;
      const k = this.normKey("grammar", x);
      if (!k || gKeys[k]) return;
      gKeys[k] = 1;
      let id = x.id;
      while (!id || gIds[id]) { id = "CG" + p++; }
      gIds[id] = 1;
      grammarBase.push(Object.assign({ options: [], answer: 0, tip: "", point: "", words: [] }, x, { id: id }));
      addedG++;
    });

    if (typeof VOCAB !== "undefined") VOCAB = vocab;
    if (typeof LISTENING !== "undefined") LISTENING = listening;
    if (typeof READING !== "undefined") READING = reading;
    if (typeof GRAMMAR !== "undefined") GRAMMAR = grammarBase;

    return { addedV: addedV, addedL: addedL, addedR: addedR, addedG: addedG };
  },

  /* 从远程地址拉取题库（需对方支持跨域访问） */
  pull(url) {
    const u = url + (url.indexOf("?") >= 0 ? "&" : "?") + "_t=" + Date.now();
    return fetch(u, { cache: "no-store" }).then(r => {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    }).then(raw => {
      const data = this.normalize(raw);
      if (!this.save(data)) throw new Error("本地存储写入失败");
      return data;
    });
  },

  counts() {
    const d = this.load();
    return { v: d.vocab.length, l: d.listening.length, r: d.reading.length, g: (d.grammar || []).length };
  }
};
