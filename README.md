# 日麻段位录分系统

一个可部署到 Cloudflare Pages 的日麻段位录分系统。前端使用 React + Vite，默认可用浏览器本地数据演示；配置 Supabase 后支持多人账号、联机开桌、加入对局、桌主录分、关桌和管理员修正。

## 功能

- 使用昵称注册与登录，新玩家初始段位分为 0。
- 首页提供开桌、加入对局、桌内信息、排行榜、录分记录。
- 每名玩家同一时间只能处于一桌进行中的对局里。
- 桌主或管理员可以关闭未录分的进行中桌，关桌后不会再展示该桌，也不能加入或提交成绩。
- 桌主填写四家最终点数，系统计算结果并进行二次确认后提交。
- 录分规则参考 M.LEAGUE：30000 返还，顺位点为 `+50 / +10 / -10 / -30`，`1000 点 = 1pt`。本系统默认 `1pt = 10 段位分`。
- 管理员可以修正已提交对局，系统会回滚原段位分变化并应用新结果。
- 内置 Cloudflare Pages GitHub Actions 部署流程。

M.LEAGUE 计分规则见官方说明：[M.LEAGUE About](https://m-league.jp/about/)。

## 本地运行

```bash
npm install
npm run dev
```

浏览器打开终端显示的本地地址即可。未配置 Supabase 时使用 localStorage，本地第一位注册用户会自动成为管理员。

## Supabase 联机配置

1. 新建 Supabase 项目。
2. 在 Supabase SQL Editor 中执行 [`supabase/schema.sql`](./supabase/schema.sql)。
3. 关闭邮箱验证。界面使用昵称登录，系统会在 Supabase Auth 内部生成不可见的邮箱。
4. 本地创建 `.env.local`：

```bash
VITE_SUPABASE_URL=https://你的项目.supabase.co
VITE_SUPABASE_ANON_KEY=你的 anon public key
```

5. 运行 `npm run dev`，注册账号。
6. 将管理员账号提升为管理员：

```sql
update public.profiles
set role = 'admin'
where username = lower('管理员昵称');
```

## Cloudflare Pages 部署

推荐使用 Cloudflare Pages 连接 GitHub 仓库部署：

1. 在 Cloudflare 控制台进入 `Workers & Pages -> Pages`，选择导入 Git 仓库。
2. 框架选择 Vite，构建命令填写 `npm run build`，输出目录填写 `dist`。
3. 如需联机模式，在 Pages 项目的环境变量中添加：

```text
VITE_SUPABASE_URL
VITE_SUPABASE_ANON_KEY
```

也可以使用仓库内置的 GitHub Actions 流程部署：

1. 先在 Cloudflare 控制台创建 Pages 项目，或登录 Wrangler 后运行：

```bash
npm run cloudflare:create
```

2. 在 GitHub 仓库 `Settings -> Secrets and variables -> Actions` 中添加 Secrets：

```text
CLOUDFLARE_API_TOKEN
CLOUDFLARE_ACCOUNT_ID
```

3. 在同一位置的 Variables 中添加 Supabase 环境变量：

```text
VITE_SUPABASE_URL
VITE_SUPABASE_ANON_KEY
```

4. 推送到 `main` 分支后，`.github/workflows/deploy.yml` 会自动构建并发布到 Cloudflare Pages。

本地直接发布也可以使用：

```bash
npm run deploy:cloudflare
```

该命令需要本机已经完成 `wrangler login` 或配置好 Cloudflare API Token。

## 录分口径

单局 pt 计算：

```text
素点 = (最终点数 - 30000) / 1000
pt = 素点 + 顺位点
段位分变化 = round(pt * 10)
```

同分时会平分对应名次的顺位点，并按座位顺序分配 0.1pt 尾差。
