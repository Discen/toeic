# AGENTS.md — TOEIC Quest 协作说明

面向在本仓库工作的 AI agent / 开发者。读完这份文件可以避免大部分返工。

## 1. 项目是什么

移动端优先的托业（TOEIC）练习 PWA，单页应用，包含：听力（Part 1 图片 / Part 2-4）、阅读篇章、Part 6 篇章填空、Part 5 语法、词汇闪卡与测验、模拟测验、错题本、成就、学习统计、手机号账号与云端进度同步。

线上地址：https://toeic.traesite.cn

## 2. 技术栈（很重要：没有框架、没有打包）

- 前端：原生 HTML + CSS + ES5/ES6 直接可跑的 JS，**无框架、无构建、无 npm 依赖**。改完刷新即可。
- 后端：`server/server.js`，Node 20，**零第三方依赖**，只做 API + 静态文件托管。
- 数据库：Supabase（PostgreSQL），服务端用 `service_role` key 通过 REST 访问。
- 音频：本地 MP3 优先，缺失时逐级降级。
- 离线：`sw.js` 网络优先 + 缓存回退。

不要引入 React/Vue/Vite/Tailwind 等，会破坏"无构建直接部署"的前提。

## 3. 目录

```
index.html              单页入口：顶栏 + #view + 底部 tabbar + 侧边菜单 + 登录层
css/style.css           全部样式（CSS 变量 + 移动端优先）
js/app.js               主逻辑：路由、判题、进度、云同步、播放器、各页面 render
js/auth.js              登录/注册/游客，Auth 对象（refresh/current/register/login/logout）
js/content.js           题库导入、远端 JSON 同步、本地覆盖（增/改/删）
js/data-listening.js    LISTENING 听力 Part 2-4
js/data-part1.js        PART1 图片描述（含内置 SVG 场景图）
js/data-reading.js      READING 阅读篇章
js/data-part6.js        PART6 篇章填空
js/data-grammar.js      GRAMMAR 语法 Part 5
js/data-vocab.js        VOCAB 词汇
audio/                  L01-L73 / P1-01~08 / w01-w60 的 MP3
data/                   扩库原始 JSON（供 content.js 同步用）
server/                 后端 + 构建脚本（public/ 为产物，已 gitignore）
supabase/schema.sql     建表 SQL
```

## 4. 本地运行

```bash
# 纯前端（无后端，自动降级为游客/本机账号）
cd toeic-quest && php -S 127.0.0.1:8080

# 带后端
cd toeic-quest/server
SUPABASE_URL=https://xxx.supabase.co \
SUPABASE_SERVICE_KEY=xxx \
SESSION_SECRET=dev-secret \
PORT=8000 node server.js
```

`server/public/` 是前端副本，本地运行后端前需先同步（见第 8 节）。

## 5. 前端约定

- **路由**：`switchTab(name)`，`routes` 表映射到 `renderXxx()`。当前入口：`home / library / listen / read / vocab / mock / stats / wrong / ach / account / me`。
- **底部 tab** 只有 5 个：学习 / 题库 / 模考 / 统计 / 我的。侧边菜单是"全功能地图"，不要再把两者做重复取舍，二者都保留。
- **新增页面**：写 `renderXxx()`，函数内渲染 `#view.innerHTML`，再在 `routes` 两处（`switchTab` 内和底部 tab 绑定处）都登记，并在 `TAB_OF` 里指定高亮哪个底部 tab。
- **状态**：单一 `state` 对象，默认值见 `DEFAULT_STATE`；任何修改后调用 `persist()`（内部走 `save()` + `scheduleSync()`）。
- **存储键**：游客 `toeic_quest_v1`；登录用户 `toeic_quest_v1::<uid>`。`Auth.stateKeyFor(uid)` 生成。
- **云同步**：`pushProgress()` 防抖 1200ms 推 `PUT /api/progress`；`bootApp()` 时 `pullProgress()` 合并。合并策略是"本地非空字段覆盖云端"，改动同步逻辑要小心丢数据。
- **样式**：只用 `css/style.css` 里的 CSS 变量（`--brand`、`--card-solid`、`--line`、`--mint` 等），不要新增内联色值体系。

## 6. 题库数据结构

```js
// 听力
{ id:"L01", part:2, script:"...", question:"...", options:["...","..."], answer:0, explain:"..." }
// Part 1
{ id:"P1-01", scene:"office", options:["...","...","...","..."], answer:1, explain:"..." }
// 阅读
{ id:"R01", type:"email", title:"...", body:"...", questions:[{ q:"...", options:[...], answer:0, explain:"..." }] }
// Part 6
{ id:"P6-01", title:"...", body:"... (1) ... (2) ...", questions:[{ options:[...], answer:0, explain:"..." }] }
// 语法
{ id:"G01", q:"... ___ ...", options:[...], answer:2, explain:"..." }
// 词汇
{ id:1, w:"submit", pos:"v.", cn:"提交；呈交", tag:"office" }
```

约定：
- `answer` 是**选项下标**（0-3），不是字母。
- 新增题目要用没用过的 `id`，`audio/<id>.mp3` 存在则自动优先播放。
- `content.js` 的本地覆盖（`overrides`）优先级高于内置数据，题库编辑器的改动走这里，不要直接改 `data-*.js` 来满足用户临时编辑。

## 7. 音频

命名规则：听力 `audio/L66.mp3`（与 `id` 同名）、Part 1 `audio/P1-01.mp3`、词汇 `audio/w01.mp3`（两位数补零，仅前 60 词）。

播放器 `Player.play(src, { text, rate }, cb)` 的三级降级：
1. 本地 MP3
2. 在线语音（百度 `https://fanyi.baidu.com/gettts?lan=en&spd=3&source=web&text=...`）
3. `speechSynthesis` 系统语音

**新增听力/图片题必须补 MP3**，否则部分浏览器（微信/QQ 内置浏览器、部分安卓 WebView、无英语语音包的 Firefox）会无声。生成方式：

```bash
curl -G "https://fanyi.baidu.com/gettts" \
  --data-urlencode "lan=en" --data-urlencode "spd=3" \
  --data-urlencode "source=web" --data-urlencode "text=<英文文本>" \
  -o audio/L74.mp3
```

## 8. 部署

平台：Trae 部署（`function-web`，Node 20）。

```bash
# 1) 同步前端副本（必须，否则线上还是旧页面）
rm -rf server/public && mkdir -p server/public
cp -R index.html manifest.json sw.js css js icons audio server/public/

# 2) 前端有改动时，必须把 sw.js 的 CACHE 版本号 +1（如 v23 → v24）

# 3) 提交部署
trae-deploy deployments create \
  --site-id 37qbhhb0q1efzdg5ob1 \
  --type function-web \
  --source-dir <临时目录，含 server.js/package.json/build.sh/run.sh/public> \
  --execution-config <配置 JSON> \
  --app-tags 101,189
```

环境变量（只放部署平台，**不要写进代码或提交**）：

| 变量 | 说明 |
|---|---|
| `SUPABASE_URL` | `https://<project>.supabase.co` |
| `SUPABASE_SERVICE_KEY` | service_role / `sb_secret_...` |
| `SESSION_SECRET` | 会话 cookie HMAC 密钥 |
| `PORT` | 8000 |

未配置云端时后端返回 `/api/health` 的 `store:false`，前端自动降级为本机账号，不会白屏。

## 9. 后端 API

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | `{ok, store}` |
| GET | `/api/auth/me` | 当前用户 |
| POST | `/api/auth/register` | `{phone, password, name}` |
| POST | `/api/auth/login` | `{phone, password}` |
| POST | `/api/auth/logout` | 清除会话 |
| GET | `/api/progress` | 拉取进度 JSON |
| PUT | `/api/progress` | 写入进度 JSON |
| GET | `/api/leaderboard` | 经验榜 Top N |

会话：`tq_session` cookie，HMAC-SHA256 签名，30 天。密码：`scrypt` 加盐哈希，只存哈希。

## 10. 数据库

见 `supabase/schema.sql`：`tq_users`（uid/phone/name/pwd_hash/avatar/xp/answered/correct/…）、`tq_progress`（uid/data jsonb/updated_at）。两表开启 RLS 且不建策略，仅 `service_role` 可访问。

## 11. 已知限制

- 数据库在 Zurich 区，国内访问约 200-300ms；登录/同步可接受，介意可迁移到新加坡。
- 没有密码找回/邮箱验证，只有手机号 + 密码。
- 排行榜基于 `tq_users.xp`，未做分页。
- 题库编辑只作用于当前设备（写 localStorage 覆盖层），不做多端共享。

## 12. 协作约定

- 一次提交只做一件事，提交信息用中文描述"改了什么 + 为什么"。
- 改动前端后按第 8 节走完"同步 public + bump SW"再提交，避免线上与代码不一致。
- 不要提交 `server/public/`、`dist/`、`.env`、任何密钥。
- 改动云同步、登录、判题这三块时，务必在浏览器里实际走一遍注册 → 答题 → 刷新 → 进度还在。
