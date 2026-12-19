/* ===== 账号与登录（云端同步优先；无后端时退回本机账号） =====
   云端：手机号 + 密码，后端 /api/auth/*，数据存 Supabase
   本机：同一个手机号登录界面，账号与进度存在浏览器 localStorage
*/
const GUEST_ID = "__guest__";
const GUEST_STATE_KEY = "toeic_quest_v1";
const LOCAL_USERS_KEY = "toeic_local_users_v1";
const LOCAL_SESSION_KEY = "toeic_local_session_v1";

function q(sel) { return document.querySelector(sel); }

/* ---------- 本机账号存储 ---------- */
function localUsers() {
  try { return JSON.parse(localStorage.getItem(LOCAL_USERS_KEY) || "{}") || {}; } catch (e) { return {}; }
}
function saveLocalUsers(map) {
  try { localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify(map)); } catch (e) {}
}
function localSession() {
  try {
    const s = JSON.parse(localStorage.getItem(LOCAL_SESSION_KEY) || "null");
    return s && s.uid ? s : null;
  } catch (e) { return null; }
}
function saveLocalSession(u) {
  try { localStorage.setItem(LOCAL_SESSION_KEY, JSON.stringify(u)); } catch (e) {}
}
function clearLocalSession() {
  try { localStorage.removeItem(LOCAL_SESSION_KEY); } catch (e) {}
}
async function localHash(salt, pwd) {
  const data = new TextEncoder().encode(salt + ":" + pwd);
  const buf = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("");
}
async function localRegister(phone, pwd, name) {
  const users = localUsers();
  if (users[phone]) throw new Error("该手机号已在本机注册，请直接登录");
  const salt = Math.random().toString(36).slice(2, 12);
  const u = {
    uid: "l" + Math.random().toString(36).slice(2, 10),
    name: name || ("用户" + phone.slice(-4)),
    salt, hash: await localHash(salt, pwd), created: Date.now(), local: true
  };
  users[phone] = u;
  saveLocalUsers(users);
  return { uid: u.uid, name: u.name, guest: false, local: true };
}
async function localLogin(phone, pwd) {
  const u = localUsers()[phone];
  if (!u) throw new Error("该手机号未在本机注册");
  if (await localHash(u.salt, pwd) !== u.hash) throw new Error("密码不正确");
  return { uid: u.uid, name: u.name, guest: false, local: true };
}

const Auth = {
  user: null,
  cloud: false,

  async refresh() {
    try {
      const r = await fetch("/api/auth/me", { credentials: "same-origin", headers: { "Accept": "application/json" } });
      if (!r.ok) throw new Error("http " + r.status);
      const j = await r.json();
      this.cloud = true;
      this.user = j.user || null;
      return this.user;
    } catch (e) {
      this.cloud = false;
      this.user = localSession();
      return this.user;
    }
  },

  current() {
    if (this.user) return this.user;
    return null;
  },

  isGuest() { return !this.user || this.user.guest; },

  setGuest() { this.user = { uid: GUEST_ID, name: "游客", guest: true }; },

  stateKeyFor(uid) {
    return uid === GUEST_ID ? GUEST_STATE_KEY : "toeic_quest_v1::" + uid;
  },

  async register(phone, password, name) {
    if (!this.cloud) {
      const u = await localRegister(phone, password, name);
      saveLocalSession(u);
      this.user = u;
      return u;
    }
    const r = await fetch("/api/auth/register", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone: phone, password: password, name: name || "" })
    });
    const j = await r.json();
    if (!j.ok) throw new Error(j.error || "注册失败");
    this.user = j.user;
    return this.user;
  },

  async login(phone, password) {
    if (!this.cloud) {
      const u = await localLogin(phone, password);
      saveLocalSession(u);
      this.user = u;
      return u;
    }
    const r = await fetch("/api/auth/login", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone: phone, password: password })
    });
    const j = await r.json();
    if (!j.ok) throw new Error(j.error || "登录失败");
    this.user = j.user;
    return this.user;
  },

  async logout() {
    if (this.cloud) {
      try {
        await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" });
      } catch (e) {}
    }
    clearLocalSession();
    this.user = null;
  }
};

/* ---------- 登录界面 ---------- */
function showLogin(onOk) {
  const gate = document.getElementById("authGate");
  if (!gate) return;
  gate.hidden = false;

  const cloud = Auth.cloud;
  gate.innerHTML = `
    <div class="auth-wrap">
      <div class="auth-brand">
        <div class="auth-logo">TQ</div>
        <div>
          <div class="auth-title">TOEIC Quest</div>
          <div class="auth-sub">托业听力 · 阅读 · 语法 · 词汇</div>
        </div>
      </div>

      <div class="auth-card">
        <div class="auth-h">${cloud ? "登录后学习进度云端同步" : "登录后学习进度按账号保存"}</div>

        <input class="searchbar" id="lgPhone" type="tel" inputmode="numeric" maxlength="11" placeholder="手机号">
        <input class="searchbar" id="lgPwd" type="password" placeholder="密码（至少 6 位）" style="margin-top:10px">
        <input class="searchbar" id="lgName" placeholder="昵称（首次注册可选）" style="margin-top:10px">

        <div class="row" style="gap:10px;margin-top:14px">
          <button class="btn grow" id="loginBtn">登录</button>
          <button class="btn ghost grow" id="regBtn">注册</button>
        </div>
        <div class="auth-err small" id="authErr"></div>

        <button class="btn ghost sm" id="guestBtn" style="margin-top:12px;width:100%">先以游客身份使用</button>
      </div>
      <p class="auth-foot small dim">${cloud
        ? "账号数据加密保存于云端数据库；游客模式仅保存在本机浏览器。"
        : "当前未连接云端：账号与进度保存在本机浏览器，换设备不同步。"}</p>
    </div>`;
  requestAnimationFrame(() => gate.classList.add("on"));

  const finish = async () => {
    gate.classList.remove("on");
    setTimeout(() => { gate.hidden = true; }, 220);
    await onOk();
  };

  const errEl = () => document.getElementById("authErr");
  const showErr = (m) => { const e = errEl(); if (e) e.textContent = m; };

  const guestBtn = document.getElementById("guestBtn");
  if (guestBtn) guestBtn.addEventListener("click", () => { Auth.setGuest(); finish(); });

  const phoneEl = document.getElementById("lgPhone");
  const pwdEl = document.getElementById("lgPwd");
  const nameEl = document.getElementById("lgName");

  const doLogin = async () => {
    const phone = (phoneEl.value || "").trim();
    const pwd = pwdEl.value || "";
    if (!/^1[3-9]\d{9}$/.test(phone)) return showErr("请输入正确的 11 位手机号");
    if (pwd.length < 6) return showErr("密码至少 6 位");
    showErr("正在登录…");
    try { await Auth.login(phone, pwd); finish(); }
    catch (e) { showErr(e.message || "登录失败"); }
  };

  const doRegister = async () => {
    const phone = (phoneEl.value || "").trim();
    const pwd = pwdEl.value || "";
    if (!/^1[3-9]\d{9}$/.test(phone)) return showErr("请输入正确的 11 位手机号");
    if (pwd.length < 6) return showErr("密码至少 6 位");
    showErr("正在注册…");
    try { await Auth.register(phone, pwd, (nameEl.value || "").trim()); finish(); }
    catch (e) { showErr(e.message || "注册失败"); }
  };

  document.getElementById("loginBtn").addEventListener("click", doLogin);
  document.getElementById("regBtn").addEventListener("click", doRegister);
  pwdEl.addEventListener("keydown", e => { if (e.key === "Enter") doLogin(); });
}
