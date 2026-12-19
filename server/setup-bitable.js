/* 一次性初始化脚本：创建飞书多维表格与数据表，打印需要的环境变量 */
const APP_ID = process.env.FEISHU_APP_ID;
const APP_SECRET = process.env.FEISHU_APP_SECRET;

async function post(apiPath, body, token) {
  const headers = { "Content-Type": "application/json; charset=utf-8" };
  if (token) headers.Authorization = "Bearer " + token;
  const r = await fetch("https://open.feishu.cn" + apiPath, { method: "POST", headers, body: JSON.stringify(body) });
  return r.json();
}

(async () => {
  const tk = await post("/open-apis/auth/v3/tenant_access_token/internal", { app_id: APP_ID, app_secret: APP_SECRET });
  if (tk.code !== 0) { console.error("token failed", tk); process.exit(1); }
  const token = tk.tenant_access_token;

  const appRes = await post("/open-apis/bitable/v1/apps", { name: "TOEIC Quest 数据库" }, token);
  if (appRes.code !== 0) { console.error("create app failed", appRes); process.exit(1); }
  const app_token = appRes.data.app.app_token;

  const usersFields = [
    { field_name: "uid", type: 1 }, { field_name: "name", type: 1 }, { field_name: "phone", type: 1 },
    { field_name: "secret", type: 1 }, { field_name: "open_id", type: 1 }, { field_name: "avatar", type: 1 },
    { field_name: "xp", type: 2 }, { field_name: "answered", type: 2 }, { field_name: "correct", type: 2 },
    { field_name: "created_at", type: 2 }, { field_name: "updated_at", type: 2 }
  ];
  const usersRes = await post(`/open-apis/bitable/v1/apps/${app_token}/tables`,
    { table: { name: "users", fields: usersFields } }, token);
  if (usersRes.code !== 0) { console.error("create users table failed", usersRes); process.exit(1); }

  const progressFields = [
    { field_name: "uid", type: 1 }, { field_name: "data", type: 1 }, { field_name: "updated_at", type: 2 }
  ];
  const progRes = await post(`/open-apis/bitable/v1/apps/${app_token}/tables`,
    { table: { name: "progress", fields: progressFields } }, token);
  if (progRes.code !== 0) { console.error("create progress table failed", progRes); process.exit(1); }

  console.log(JSON.stringify({
    BITABLE_APP_TOKEN: app_token,
    BITABLE_USERS_TABLE: usersRes.data.table_id,
    BITABLE_PROGRESS_TABLE: progRes.data.table_id
  }, null, 1));
})();
