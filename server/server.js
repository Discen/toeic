/* TOEIC Quest 后端（Node.js 20，零外部依赖）
   功能：静态资源托管 + 手机号账号 + 学习进度云同步 + 排行榜
   数据存储：Supabase（PostgreSQL + PostgREST）
*/
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { URL } = require("url");

const PORT = Number(process.env.PORT || 8000);
const SUPABASE_URL = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_KEY || "";
const SESSION_SECRET = process.env.SESSION_SECRET || "toeic-quest-dev-secret";
const PUBLIC_DIR = path.join(__dirname, "public");
const STORE_READY = !!(SUPABASE_URL && SUPABASE_KEY);

/* ---------- Supabase REST ---------- */
async function supabaseFetch(method, apiPath, body, prefer) {
  const headers = {
    apikey: SUPABASE_KEY,
    Authorization: "Bearer " + SUPABASE_KEY,
    "Content-Type": "application/json; charset=utf-8",
    Accept: "application/json"
  };
  if (prefer) headers.Prefer = prefer;
  const r = await fetch(SUPABASE_URL + "/rest/v1" + apiPath, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
  if (!r.ok) {
    const msg = (data && (data.message || data.hint || data.details)) || String(text).slice(0, 160);
    const err = new Error("db " + r.status + ": " + msg);
    err.status = r.status;
    throw err;
  }
  return data;
}

/* ---------- 用户 ---------- */
async function findUserByPhone(phone) {
  const rows = await supabaseFetch("GET",
    `/tq_users?select=*&phone=eq.${encodeURIComponent(phone)}&limit=1`);
  return (rows && rows[0]) || null;
}
async function findUserByUid(uid) {
  const rows = await supabaseFetch("GET",
    `/tq_users?select=*&uid=eq.${encodeURIComponent(uid)}&limit=1`);
  return (rows && rows[0]) || null;
}
async function createUser(row) {
  const rows = await supabaseFetch("POST", "/tq_users", row, "return=representation");
  return (rows && rows[0]) || row;
}
async function updateUser(uid, patch) {
  patch.updated_at = new Date().toISOString();
  await supabaseFetch("PATCH", `/tq_users?uid=eq.${encodeURIComponent(uid)}`, patch, "return=minimal");
}

/* ---------- 进度 ---------- */
async function getProgress(uid) {
  const rows = await supabaseFetch("GET",
    `/tq_progress?select=data&uid=eq.${encodeURIComponent(uid)}&limit=1`);
  if (!rows || !rows.length) return null;
  const d = rows[0].data;
  if (d == null) return null;
  return typeof d === "string" ? JSON.parse(d) : d;
}
async function putProgress(uid, data) {
  await supabaseFetch("POST", "/tq_progress?on_conflict=uid",
    { uid, data, updated_at: new Date().toISOString() },
    "resolution=merge-duplicates,return=minimal");
}

/* ---------- 密码与会话 ---------- */
function hashPassword(pwd, salt) {
  return crypto.scryptSync(String(pwd), salt, 32).toString("hex");
}
function makeSalt() { return crypto.randomBytes(16).toString("hex"); }

function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", SESSION_SECRET).update(body).digest("base64url");
  return body + "." + sig;
}
function verify(token) {
  if (!token || token.indexOf(".") < 0) return null;
  const parts = token.split(".");
  const expect = crypto.createHmac("sha256", SESSION_SECRET).update(parts[0]).digest("base64url");
  if (expect !== parts[1]) return null;
  try {
    const p = JSON.parse(Buffer.from(parts[0], "base64url").toString());
    if (!p || !p.uid || (p.exp && Date.now() > p.exp)) return null;
    return p;
  } catch (e) { return null; }
}
function getCookie(req, name) {
  const raw = req.headers.cookie || "";
  const segs = raw.split(";").map(s => s.trim());
  for (const s of segs) {
    const i = s.indexOf("=");
    if (i > 0 && s.slice(0, i) === name) return decodeURIComponent(s.slice(i + 1));
  }
  return "";
}
function setCookie(res, name, val, maxAge) {
  const arr = [`${name}=${encodeURIComponent(val)}`, "Path=/", "HttpOnly", "SameSite=Lax", "Secure"];
  if (maxAge) arr.push("Max-Age=" + maxAge);
  const prev = res.getHeader("Set-Cookie");
  res.setHeader("Set-Cookie", prev ? [].concat(prev, arr.join("; ")) : arr.join("; "));
}
function currentSession(req) {
  const t = getCookie(req, "tq_session");
  return verify(t);
}
function publicUser(u) {
  if (!u) return null;
  return {
    uid: u.uid || "", name: u.name || "", avatar: u.avatar || "",
    xp: Number(u.xp) || 0, answered: Number(u.answered) || 0,
    correct: Number(u.correct) || 0, guest: false
  };
}

/* ---------- HTTP 工具 ---------- */
function sendJson(res, status, obj) {
  const s = JSON.stringify(obj);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Content-Length": Buffer.byteLength(s) });
  res.end(s);
}
function readBody(req, limit = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on("data", c => { size += c.length; if (size > limit) { reject(new Error("body too large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf-8")) : {}); }
      catch (e) { reject(new Error("invalid json")); }
    });
    req.on("error", reject);
  });
}

/* ---------- API 路由 ---------- */
async function handleApi(req, res, u) {
  const method = req.method;
  const p = u.pathname;

  if (p === "/api/health") return sendJson(res, 200, { ok: true, store: STORE_READY });

  if (!STORE_READY && p.startsWith("/api/") && p !== "/api/health") {
    return sendJson(res, 503, { ok: false, error: "云数据库未配置" });
  }

  if (p === "/api/auth/me" && method === "GET") {
    const s = currentSession(req);
    if (!s) return sendJson(res, 200, { ok: true, user: null });
    const user = await findUserByUid(s.uid);
    return sendJson(res, 200, { ok: true, user: user ? publicUser(user) : null });
  }

  if (p === "/api/auth/register" && method === "POST") {
    const b = await readBody(req);
    const phone = String(b.phone || "").trim();
    const pwd = String(b.password || "");
    const name = String(b.name || "").trim() || ("用户" + phone.slice(-4));
    if (!/^1[3-9]\d{9}$/.test(phone)) return sendJson(res, 400, { ok: false, error: "请输入 11 位手机号" });
    if (pwd.length < 6) return sendJson(res, 400, { ok: false, error: "密码至少 6 位" });
    if (await findUserByPhone(phone)) return sendJson(res, 409, { ok: false, error: "该手机号已注册" });
    const salt = makeSalt();
    const uid = "u" + crypto.randomBytes(8).toString("hex");
    try {
      await createUser({
        uid, name, phone, pwd_hash: salt + ":" + hashPassword(pwd, salt),
        avatar: "", xp: 0, answered: 0, correct: 0
      });
    } catch (e) {
      if (e.status === 409) return sendJson(res, 409, { ok: false, error: "该手机号已注册" });
      throw e;
    }
    setCookie(res, "tq_session", sign({ uid, exp: Date.now() + 30 * 86400000 }), 30 * 86400);
    return sendJson(res, 200, { ok: true, user: publicUser({ uid, name, avatar: "", xp: 0, answered: 0, correct: 0 }) });
  }

  if (p === "/api/auth/login" && method === "POST") {
    const b = await readBody(req);
    const phone = String(b.phone || "").trim();
    const pwd = String(b.password || "");
    const user = await findUserByPhone(phone);
    if (!user) return sendJson(res, 401, { ok: false, error: "手机号未注册" });
    const secret = String(user.pwd_hash || "");
    const [salt, hash] = secret.split(":");
    if (!salt || !hash || hashPassword(pwd, salt) !== hash) return sendJson(res, 401, { ok: false, error: "密码不正确" });
    setCookie(res, "tq_session", sign({ uid: user.uid, exp: Date.now() + 30 * 86400000 }), 30 * 86400);
    return sendJson(res, 200, { ok: true, user: publicUser(user) });
  }

  if (p === "/api/auth/logout" && method === "POST") {
    setCookie(res, "tq_session", "", 0);
    return sendJson(res, 200, { ok: true });
  }

  if (p === "/api/progress" && method === "GET") {
    const s = currentSession(req);
    if (!s) return sendJson(res, 401, { ok: false, error: "未登录" });
    const data = await getProgress(s.uid);
    return sendJson(res, 200, { ok: true, data });
  }

  if (p === "/api/progress" && method === "PUT") {
    const s = currentSession(req);
    if (!s) return sendJson(res, 401, { ok: false, error: "未登录" });
    const b = await readBody(req);
    const data = b && b.data;
    if (!data || typeof data !== "object") return sendJson(res, 400, { ok: false, error: "无效数据" });
    await putProgress(s.uid, data);
    try {
      await updateUser(s.uid, {
        xp: Number(data.xp) || 0,
        answered: Number(data.answered) || 0,
        correct: Number(data.correct) || 0
      });
    } catch (e) { console.error("[progress stats]", e.message); }
    return sendJson(res, 200, { ok: true });
  }

  if (p === "/api/leaderboard" && method === "GET") {
    const list = await supabaseFetch("GET",
      "/tq_users?select=name,xp,answered,correct,avatar&order=xp.desc&limit=30");
    const rows = (list || []).map(u => ({
      name: u.name || "匿名", xp: Number(u.xp) || 0,
      answered: Number(u.answered) || 0, correct: Number(u.correct) || 0,
      avatar: u.avatar || ""
    }));
    return sendJson(res, 200, { ok: true, list: rows });
  }

  return sendJson(res, 404, { ok: false, error: "not_found" });
}

/* ---------- 静态文件 ---------- */
const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".ico": "image/x-icon",
  ".mp3": "audio/mpeg", ".webmanifest": "application/manifest+json"
};
function serveStatic(req, res, u) {
  let rel = decodeURIComponent(u.pathname);
  if (rel === "/") rel = "/index.html";
  const filePath = path.join(PUBLIC_DIR, path.normalize(rel));
  if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end("forbidden"); }
  fs.stat(filePath, (err, st) => {
    if (err || !st.isFile()) {
      if (rel.indexOf(".") < 0 || rel === "/index.html") {
        const idx = path.join(PUBLIC_DIR, "index.html");
        return fs.readFile(idx, (e2, data) => {
          if (e2) { res.writeHead(404); return res.end("not found"); }
          res.writeHead(200, { "Content-Type": MIME[".html"], "Cache-Control": "no-store" });
          res.end(data);
        });
      }
      res.writeHead(404); return res.end("not found");
    }
    const ext = path.extname(filePath).toLowerCase();
    const headers = { "Content-Type": MIME[ext] || "application/octet-stream" };
    if (rel.startsWith("/audio/") || rel.startsWith("/icons/")) headers["Cache-Control"] = "public, max-age=604800";
    else headers["Cache-Control"] = "no-cache";
    if (req.headers.range) {
      const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range);
      if (m) {
        const start = m[1] ? Number(m[1]) : 0;
        const end = m[2] ? Number(m[2]) : st.size - 1;
        res.writeHead(206, { ...headers, "Content-Range": `bytes ${start}-${end}/${st.size}`, "Accept-Ranges": "bytes", "Content-Length": end - start + 1 });
        return fs.createReadStream(filePath, { start, end }).pipe(res);
      }
    }
    headers["Content-Length"] = st.size;
    res.writeHead(200, headers);
    fs.createReadStream(filePath).pipe(res);
  });
}

/* ---------- 服务 ---------- */
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://localhost");
  if (u.pathname.startsWith("/api/")) {
    try {
      await handleApi(req, res, u);
    } catch (e) {
      console.error("[api error]", u.pathname, e && e.message);
      if (!res.headersSent) sendJson(res, 500, { ok: false, error: "server error" });
    }
    return;
  }
  serveStatic(req, res, u);
});
server.listen(PORT, "0.0.0.0", () => {
  console.log("[toeic-quest] listening on " + PORT + ", store=" + STORE_READY);
});
