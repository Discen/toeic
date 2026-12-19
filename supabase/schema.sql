-- TOEIC Quest 云数据库结构（Supabase / PostgreSQL）
-- 用法：Supabase 控制台 → 左侧 SQL Editor → New query → 全选粘贴 → Run
-- 说明：两张表只允许服务端（service_role）读写，RLS 已开启且不建任何策略，
--       因此匿名/公开密钥无法直接访问，账号密码哈希也不会泄露。

-- 账号表
create table if not exists public.tq_users (
  uid        text primary key,
  phone      text unique not null,
  name       text not null default '',
  pwd_hash   text not null default '',
  avatar     text not null default '',
  xp         integer not null default 0,
  answered   integer not null default 0,
  correct    integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 学习进度（整份状态以 JSON 存储，便于前端整体同步）
create table if not exists public.tq_progress (
  uid        text primary key references public.tq_users (uid) on delete cascade,
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- 排行榜按经验倒序查询
create index if not exists tq_users_xp_idx on public.tq_users (xp desc);

alter table public.tq_users enable row level security;
alter table public.tq_progress enable row level security;
