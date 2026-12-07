# AnyDocs 简繁体交付复核与修复

## 本次修复及结论（2026-12-07）

本次修复基于主分支 `51cd1cd855978e1266554ea9652f665ac3315ef1`，分支 `codex/finish-multilang-readiness`。Node v24.14.1、pnpm 10.34.9。完整检查于北京时间 22:28–22:37 运行。

AnyDocs 本地发布前门槛全部通过，可以提交代码评审并交付已验收源码。业务上线还需要实际采用修复、构建和部署；启用 Ask 的站点必须同步升级独立 AnyDocs Ask 服务并重新索引。本记录不代表真实业务站点或生产模型已验收；未执行 npm 实际发布、业务部署或生产索引重建。

### 已完成修复

1. `cross-spawn 7.1.0 → 7.1.1`、`minimatch 11.0.9 → 11.0.10`；全量和生产审计均为 0 告警。保留供应链策略，仅为已核对的 minimatch 补丁设置精确版本冷却例外。
2. 修复自然中文/嵌套 slug 导出 404；只在 Next Page 参数与浏览器 pathname 边界解码一次。metadata 保留原始 slug，canonical 按路径段编码。非法编码、点段、编码分隔符和控制字符不被重新解释成其他路径。
3. Atlas、公共 Sidebar 与 Classic Ask 正确识别中文页面 ID，简繁体译文切换不再错误回首页。
4. 两个阅读站入口为普通 Ask 请求传递可选 `context.lang`，区分同 pageId 的不同语言；澄清范围以 scope 自带语言为准。旧请求格式保持兼容。
5. 四个本地 tarball 在同一个全新 npm 目录安装并审计，通过 CLI Studio 启动及真实 MCP stdio 初始化/多语言工具列表检查。消费方验证不继承仓库根 override。

### 实际验证结果

| 检查 | 结果 |
| --- | --- |
| `pnpm install --frozen-lockfile` | 通过 |
| `ANYDOCS_E2E_STUDIO_MODE=cli pnpm test:acceptance` | 697 项单元测试通过、2 项既有跳过；12 项浏览器测试通过、5 项运行模式或既有占位跳过 |
| `pnpm --filter @anydocs/web test:e2e:p0` | 5 项通过、12 项 CLI 专用或既有用例跳过；与 CLI 模式互补 |
| `pnpm typecheck` | 通过 |
| `pnpm lint` | 通过，0 错误、15 项既有警告 |
| `pnpm build` | 通过；不包含 Tauri 安装包构建 |
| `pnpm release:npm:dry-run` | Core、Editor、CLI、MCP 四包通过；未上传或发布 |
| `pnpm audit --json` / `pnpm audit --prod --json` | 均通过，各等级告警为 0 |
| `git diff --check` | 通过 |

新增 11 项单元回归。中文 URL 修复前，真实导出回归失败于 HTML 包含 `NEXT_HTTP_ERROR_FALLBACK;404`；修复后两种语言场景及完整验收通过。浏览器覆盖三语手册/双语 API、中文嵌套地址、SEO、桌面/移动切换、中文搜索、API 自定义路由、未发布内容隔离，以及三种页面语言实际发出的 Ask 请求。Ask 浏览器响应使用模拟 SSE，不是生产服务调用。

截图：[繁体中文译文页面](multilang-2026-12-07/reader-translated-slug.png)、[API 自定义语言路径](multilang-2026-12-07/reader-api-custom-language-route.png)。完整本地日志与步骤退出码位于 `.tmp/multilang-final-20261207/`，摘要为 `summary.json`。

### 配套交付与验收边界

- `anydocs-ask` 原主分支仅识别 `zh/en`，需要配套升级。其索引/问答修复、独立依赖审计和源码按锁安装验证在 Ask 仓库单独完成；接入说明为 `docs/chinese-language-variants.md`。不能由本仓库的测试推断 Ask 已合入或上线。
- 自然中文与 ASCII slug 已验收；不要将字面 `%2F` 等预编码文本当作 slug。Next 对此类特殊目录仍有额外转义规则，本次未重写其导出机制。
- 产品手册实际仓库配置和生产模型尚未联调。历史交接使用固定源码构建；沿用源码路线时可采用已合入且通过检查的修复提交，无须等待 npm。npm 路线需要完成正式发布和 Editor 首次发布授权。
- 发布、接入、验收与回退统一见[发布交接](../implementation-artifacts/release-1.5.0-handoff.md)。工具源码合并不等于业务上线。

0 告警表示本轮 registry 审计未报告已知依赖漏洞，不是对所有潜在缺陷的保证。

## 修复前复核（历史，以下状态已被上方修复结果替代）

日期：2026-12-07（北京时间）。复核提交：`51cd1cd855978e1266554ea9652f665ac3315ef1`，与本轮读取的 GitHub 主分支一致。Node v24.14.1、pnpm 10.34.9。本轮未修改工程源码、依赖锁文件或远端仓库，未发版、未部署业务站点。

### 结论

语言功能可以交给产品手册团队准备接入和联调，但当前不能标记“工具侧全部交付就绪”：本轮依赖审计发现 1 项高危和 1 项低危告警，根目录 CI 与 Release 均执行 `pnpm audit --audit-level low`，当前锁文件无法通过这道门槛。应先完成依赖安全收尾，再确认最终可发布／上线使用的提交。

### 本轮实际运行结果

| 检查 | 结果 |
| --- | --- |
| 本地与 GitHub 主分支 | 均为 `51cd1cd`，包含 PR #120、#121、#122、#123 |
| `ANYDOCS_E2E_STUDIO_MODE=cli pnpm test:acceptance` | 通过；686 项单元测试通过、2 项既有跳过；12 项浏览器用例通过、5 项按运行模式或既有占位跳过 |
| 产品手册三语／API 文档双语 | 浏览器构建、阅读与检索用例通过，使用隔离的测试内容；覆盖简繁体切换和 API 自定义路径 |
| `pnpm typecheck` | 通过 |
| `pnpm lint` | 通过，0 错误、15 项警告 |
| `git diff --check` | 通过；复核结束时没有已跟踪源码差异 |
| `pnpm audit --json` | 未通过：高危 1、低危 1 |
| `pnpm audit --prod --json` | 未通过：高危 1，其他级别 0 |

本次本地验收执行 CLI Studio 模式；独立 Web 模式的远端通过结果属于 12 月 3 日的历史 CI，本轮没有重新触发 GitHub CI 或重跑独立 Web 模式。自动化用例使用项目自带测试框架，不是产品手册真实部署验收。

### 当前依赖告警

1. `cross-spawn@7.1.0`，高危。生产依赖路径为 `@anydocs/mcp → @modelcontextprotocol/sdk → cross-spawn`。公告描述 Windows 下特定命令形式与不可信参数组合的命令注入；不能由此推断现有网页已被远程利用。修复版本为 `7.1.1` 或更高。[GHSA-w3gc-668g-rf8f](https://github.com/advisories/GHSA-w3gc-668g-rf8f)。当前 `pnpm-workspace.yaml` 仍将 `cross-spawn@7.0` 固定到 `7.1.0`，升级时需连同现有供应链策略一并验证。
2. `minimatch@11.0.9`，低危。路径为 Web 的 ESLint／TypeScript 检查依赖；生产依赖审计未列出这一项。修复版本为 `11.0.10` 或更高。[GHSA-3924-r96c-gp9w](https://github.com/advisories/GHSA-3924-r96c-gp9w)。

两项属于本轮重新审计发现的当前待办，不是简繁体功能测试失败。详细审计 JSON、步骤退出码及完整日志在 `/Users/cpp/Desktop/anydocs/.tmp/readiness-recheck-20261207-pweqwgi7`。

### 已知交付边界

- 中文页面地址如 `钱包`、`錢包` 的导出 404 问题尚未关闭；12 月 3 日对升级前提交 `4aa35f8` 的复现证明其在旧版本也存在。本轮未重新构造该缺陷，未将它标记为已修复。多语言浏览器测试主要使用英文 slug 与中文正文；产品手册真实页面需要单独验收。
- AnyDocs Ask 服务端的三语言索引、回答语言及引用地址未包含在本轮测试，应按业务使用范围独立联调；未据此断言该服务一定不支持三语。
- 本轮 GitHub 最新 Release 仍为 `v1.4.0`（2026-06-10）；`1.5.0` 是已合并的发版准备。产品手册是否沿用源码构建，仍需读取当前内容仓库配置；先前已确认其交接地址在当前账号下不可访问。仅合入工具仓库不等于业务站点更新。

### 交接状态建议

可以同步“简繁体功能已合并，功能验收通过，业务团队可准备内容与测试环境”；工具侧继续处理依赖安全告警。安全收尾后提供最终源码提交（或发布完成的 npm 版本），由手册团队接入、构建部署并验收；接入中发现的工具缺陷继续由工具侧闭环。
