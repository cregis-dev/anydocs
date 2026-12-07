# Anydocs 1.5.0 发布交接

日期：2026-12-02。目标：将简体、繁体语言支持提供给业务文档项目使用。

## 2026-12-07 交付收尾与业务接入

本节更新后文的历史边界；最终检查及交付状态见[12 月 7 日复核记录](../test-artifacts/multilang-readiness-2026-12-07.md)。

- 修复 `cross-spawn`、`minimatch` 依赖告警，保留现有安装与审计门槛。
- 修复自然中文及嵌套中文 slug 的导出 404、当前页定位与译文切换，补充真实导出和浏览器回归；自然中文 slug 不需要手动 URL 编码。不要使用字面 `%2F` 等预编码文本作为 slug，这类地址仍受 Next 静态导出目录规则限制。
- 四个 npm 包的同一次全新安装验证覆盖 CLI Studio、MCP 初始化和多语言工具列表，并审计消费方安装得到的依赖树。
- Reader 为普通 Ask 请求补传 `context.lang`；选择澄清范围时由 `scope_id` 决定语言。独立 `anydocs-ask` 仓库也需要相应升级，旧 Ask 仅识别 `zh/en`，不会因为更新本仓库自动支持新目录。

### 产品手册团队接手步骤

1. **确认实际构建来源。** 历史交接采用固定 AnyDocs 源码构建，当前业务仓库配置尚未核对。若继续使用源码，固定已合入的修复 SHA，按仓库的 `packageManager` 安装并使用 `--frozen-lockfile`，无需等待 npm 发版；不要只跟踪浮动的 `main`。若使用 npm，等待四个 `@anydocs` 包正式发布后再更新版本及业务锁文件，不能把当前旧版 `latest` 当成 `1.5.0`。
2. **迁移和核对内容。** 手册启用 `en,zh-Hans,zh-Hant`，API 文档启用 `en,zh-Hans`；分别维护页面、导航、页内语言字段与默认语言。对应译文保持相同 pageId，可使用不同 slug；新语言不会自动翻译正文。只发布已批准内容，并核对旧 `/zh/...` 地址的兼容或重定向。
3. **同步升级 Ask（若启用）。** 由 Ask 仓库维护者合入配套修复，固定 Ask 源码提交并按其锁文件构建。Reader 和 Ask 应读取同一版本的文档。备份现有 Ask 状态后，在原工作区重新索引并等待服务就绪；本次语言适配无需数据库表结构迁移。Ask 源码按锁安装的审计不能替代其 npm 包消费方验证，本次交接优先走已验证的源码路径。
4. **测试环境验收后部署。** 验收三种语言入口、中文深层地址直达、桌面/移动切换、中文搜索、API 自定义路径、缺译文回退；草稿、待审页及关闭语言不应进入公开站点或 Ask。启用 Ask 时再核对回答书写形式、引用语言、引用链接、澄清范围、跨语言回退和流式响应，使用业务真实模型配置。
5. **保留回退点。** 记录文档、AnyDocs、Ask 的完整 SHA 与镜像 digest；保留上版内容、配置和 Ask 状态备份。验收异常时按业务部署流程恢复匹配的一组版本，避免阅读站、问答服务与索引不一致。

工具维护方负责修复、可使用源码/包与验证说明；产品手册团队负责业务内容、实际构建配置、部署及真实站点验收。GitHub 合并、npm 发布、业务部署和 Ask 重建索引是不同步骤；本次没有执行生产部署或发送对外通知。

## 发布内容

- 功能 PR：[简繁体语言支持 #120](https://github.com/cregis-dev/anydocs/pull/120)。
- 发布包：`@anydocs/core`、`@anydocs/editor`、`@anydocs/cli`、`@anydocs/mcp`，统一为 `1.5.0`。
- 发布顺序：Core → Editor → CLI → MCP，保证被依赖的包先发布。
- Editor 此前为私有 workspace 包，公开 npm registry 查询返回 404；CLI 已依赖它。此次将它纳入正式发布，并添加发布前构建。
- 业务内容不在这些包中。产品手册仍需配置 `en,zh-Hans,zh-Hant`，API 文档配置 `en,zh-Hans`，准备内容并重新构建部署。

## 权限与首次发布前提

- GitHub 账号 `pace-collab` 已核验为 Maintain，具有推送权限。主分支要求 PR、Quality 和 Acceptance；强制批准数量为 0。
- GitHub 权限与 npm 发布权限独立。本机 npm 当前没有登录；公开包列出的维护者为 `shawndslee`。
- 现有 `.github/workflows/release.yml` 通过 GitHub Actions 发布。新增 Editor 包的首次发布和对应 npm 授权尚需具备权限的 npm 维护者完成或核验。
- 在 Editor 发布权限准备好前，不创建 `v1.5.0` 标签或触发 Release，以免只发布部分包。
- 如沿用可信发布，为 Editor 设置的来源应为 `cregis-dev/anydocs`、工作流 `release.yml`；由有权管理 npm 包的维护者确认。配置方式见 [npm 官方说明](https://docs.npmjs.com/trusted-publishers/)。

## 验证与执行顺序

1. 功能 PR 完成必需检查并合并。
2. 发版 PR 单独合并版本号及发布依赖补全；本地执行 `pnpm test:acceptance`（CLI 模式）、`pnpm build`、CLI 安装包测试与 `pnpm release:npm:dry-run`，远端 CI 通过后合并。
3. 核验 npm 发布权限与 Editor 首次发布前提，创建发布标签并执行 Release；确认四个包在 registry 中均为 `1.5.0`，再做全新目录安装、CLI 启动与多语言构建冒烟。
4. 将已确认的版本号与 `docs/usage-manual.md` 交给业务文档研发，升级依赖并部署业务站点。

本文件是发版准备说明，不表示这些包已经发布。`--dry-run` 只验证打包，不能证明 npm 写入权限或线上安装成功。

2026-12-02 本地发版验证（Node 24.14.1、pnpm 9.0.0）：

| 检查 | 结果 |
|---|---|
| `ANYDOCS_E2E_STUDIO_MODE=cli pnpm test:acceptance` | 680 项单元测试通过、2 项既有跳过；11 项浏览器测试通过、5 项按运行模式或既有占位跳过 |
| `pnpm build` | 通过 |
| `pnpm --filter @anydocs/cli test:package` | 2 / 2 通过，包含本地 tarball 安装及 Studio 启动 |
| `pnpm release:npm:dry-run` | 四个包全部通过；未上传或发布包 |

完整日志位于本地 `.tmp/release-1.5.0/`。npm 网站与命令行均未登录，尚未核验用户的 npm 发布权限。

## 后续安全修复

2026-12-02 的后续安全修复已更新依赖安装策略、运行时安全依赖和编辑器图片依赖，并将 pnpm 固定为 `10.34.9`。最新扫描与回归结果见[安全修复记录](../test-artifacts/security-hardening-2026-12-02.md)。本文件上方 pnpm 9 的验证记录是首次发版准备时的历史结果；实际发布以安全修复后的验证为准。

## 2026-12-03 发布前语言切换补丁

API 自定义 `runtime.routeBase` 以 `-en` 结尾时，语言切换曾将这部分误当作源文件语言后缀删除，导致跳回首页或进入另一份名称相近的 API 文档。现保留完整已发布路径，仅替换语言前缀，并继续检查目标页面是否存在；缺少译文时回到目标语言首页。API 源文件 ID 到路由的既有映射保持不变。

验证版本：基于 `ab189e0` 的语言切换补丁；Node 24.14.1、pnpm 10.34.9。

- 两项新增回归测试在修复前失败、修复后通过，覆盖自定义后缀、同名路径共存以及缺少译文。
- `ANYDOCS_E2E_STUDIO_MODE=cli pnpm test:acceptance`：686 项单元测试通过、2 项既有跳过；12 项浏览器测试通过、5 项按运行模式或既有占位跳过。
- 浏览器验证真实导出产物中的 API 概览、接口详情、中英文双向切换和手机菜单；[手机端截图](../test-artifacts/multilang-2026-12-03/reader-api-custom-language-route.png)。
- `pnpm lint`：通过，0 错误、15 项既有警告；`pnpm typecheck`：通过。本地日志位于 `.tmp/api-language-fix-20261203/`。

另有中文页面地址（例如 `钱包`、`錢包`）导出后显示 404 的待查问题，在 Next.js 16.1.6 与 16.4.6 上均复现，未确认由本次升级引入，不属于此补丁的修复范围。本次验证使用英文页面地址及中文内容，不表示中文地址问题已解决。

## 首次发版准备时的安全检查限制（历史记录）

功能 PR 的 Semgrep 扫描产生 26 项提示，与基线主分支结果一致（忽略代码行号）。提示涉及 GitHub Actions 引用可变标签，以及 pnpm 供应链配置；本次语言功能未处理这些历史项。上传扫描结果时审计服务器连接失败，最终服务端审计结果不可用。详见 [本次运行](https://github.com/cregis-dev/anydocs/actions/runs/46868742362) 与[主分支基线运行](https://github.com/cregis-dev/anydocs/actions/runs/45535812782)。未修改安全工作流或降低分支保护要求。
