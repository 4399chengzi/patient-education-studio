# 患教工坊 · Patient Education Studio

面向患者教育短视频团队的创作与审核工作台。作者可以从对话整理需求，再依次完成选题策略、剧本、分镜、图片、有声视频和 FFmpeg 合成。审核人按时间点反馈，作者可追溯历史获批版本。

| 要修改的功能 | 源码入口 |
| --- | --- |
| 工作台与对话 | client/src/pages/Home/Home.tsx、conversation.tsx |
| 审核与版本判断 | client/src/pages/Home/ReviewDetail.tsx、shared/approved-version.ts |
| 任务调度、素材、合成与导出 | server/modules/workshop |
| 时间点校验 | shared/time-point.ts |

脱敏版不附带用户账号、对话、患者资料、媒体、字体和可执行文件。生成内容仅作创作草稿，使用前需由专业人员核对医学事实、授权与隐私。

## 从源码构建

使用 Node.js 22.18 或更高版本、npm 10 或更高版本。在项目根目录运行以下命令，静态检查和构建无需接入业务库。

```sh
npm ci --ignore-scripts
npm run typecheck
npm run build
```

## 启动开发环境

项目使用 React、Vite、NestJS 和飞书妙搭 SDK。完整运行依赖妙搭的登录、应用数据库和平台能力。单独打开构建产物无法完成登录。

1. 在自己的妙搭应用中准备隔离的 PostgreSQL 开发库。对照 [表定义](server/database/schema.ts) 核对表结构和平台管理的字段。仓库不含完整建库迁移或初始业务数据。
2. 复制 [.env.example](.env.example) 为 `.env.local`，填入自己的妙搭开发配置。也可在已授权的环境执行 `lark-cli apps +env-pull --app-id <自己的应用ID> --as user --project-path .` 后核对配置。保留平台下发的其他必需变量。
3. 确认 `SUDA_DATABASE_URL` 实际指向开发库，`MIAODA_APP_ID` 属于自己的应用，`FORCE_DB_BRANCH=dev`。启动脚本只检查变量，无法判断数据库的真实归属。根据需要在平台重新绑定登录、存储和 server/capabilities 下的能力。
4. 运行 `npm run dev`，访问 http://localhost:8080 ，后端端口为 3000。平台身份接口不可用时，请在妙搭预览环境验证。

## 配置和验收

- 用 `WORKSHOP_DEVELOPER_USER_IDS` 指定首位开发者，或设置一次性 `WORKSHOP_DEVELOPER_INIT_TOKEN` 完成初始化后移除。准备两个不同的测试账号，分别授予用户和审核角色。
- 配置对象存储与带 libass、fontconfig 的 FFmpeg，使用 `FFMPEG_PATH` 指向本机程序。中文审核单需要 `REVIEW_SHEET_PDF_FONT` 指向可用字体。也可配置模板中的存储桶和文件路径。只使用可信的程序与字体。
- 先留空 DeepSeek 和 Ark 密钥，使用模拟供应商测试。真实模型调用需要自己的服务端密钥，可能产生费用。任务通知需要另行绑定飞书应用。
- 用虚构主题生成成片。确认作者不能自审、未通过版本无法导出。用审核账号完成四项检查后由作者导出，再修改内容，检查新版本需要重新送审。

## 提交前检查

只提交源码和空值配置模板。请勿提交环境文件、令牌、数据库导出、访问名单、日志或真实业务样本。提交问题时请使用虚构数据复现。平台 SDK、模型服务与第三方素材遵循各自的使用条款。

## 可选的 GEO 联动

在服务端设置 `WORKSHOP_GEO_API_BASE_URL` 和 `WORKSHOP_GEO_API_KEY`，使用只读接口获取选题参考。若改用数据库视图，将 `WORKSHOP_GEO_CONNECTION_MODE` 改为 `database`，用 `WORKSHOP_GEO_DATABASE_URL` 指定仅能读取测试视图的账号。两个项目可分别配置，仓库没有预设跨应用连接。

## 许可证

本项目源码采用 [MIT 许可证](LICENSE)。
