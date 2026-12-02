# 简繁体语言支持：本地验收与提交准备

日期：2026-12-01（Asia/Shanghai）。本报告记录本次实测，不沿用交接文件中的历史测试结论。

本文件为历史记录；后续边界问题修复与当前验收状态见 [2026-12-02 收尾报告](multilang-readiness-2026-12-02.md)。

## 当前状态

简繁体支持已在本地实现，完整单元测试、CLI Studio 浏览器验收、普通 Web 边界验收、类型检查、全仓构建和 CLI 打包验证均通过。当前已具备提交评审条件；线上 PR、发布和业务站点部署尚未执行。

工作分支：`feat/multi-lang-zh-hans-hant`。基线：`4aa35f81be7f70d0ffd9472fa6d1a8459704155f`。本次尚未执行 Git 提交、推送、创建线上 PR、合并、npm 发布或生产部署。

本轮保留接手时已有的 43 个修改文件；通过 SHA-256 比对确认其内容未被覆盖。增量工作是自动验收、CI 执行入口、使用说明、截图和 PR 材料。

## 需求与已验证范围

| 场景 | 语言配置 | 结果 |
|---|---|---|
| 产品手册 | `en,zh-Hans,zh-Hant` | 独立临时项目构建、三语页面、简繁体正文搜索、语言切换和本地化顶导通过 |
| API 文档语言配置 | `en,zh-Hans` | 独立临时项目构建和简体搜索通过；菜单无繁体入口，繁体页面及索引请求为 404 |
| 存量项目 | `zh,en` | 保留默认初始化和旧 workflow 语言清单兼容；相关回归通过 |
| Studio 三语配置 | `en,zh-Hans,zh-Hant` | 启用语言、顶导三语标签保存、刷新回读及繁体语言切换通过 |
| 共享导航标签转为多语言 | 单一字符串 → 语言映射 | 只修改简体标签后，英文和繁体仍保留原共享字符串 |
| 发布边界 | `draft` / `in_review` / `published` | 新浏览器用例确认草稿和审核中页面不生成公开路由，页面及搜索产物不包含其标题 |

API 文档用例验证的是二语项目与 Reader/Search 链路；真实业务 OpenAPI 文件、业务内容翻译和正式站点仍需站点仓库联调。

## 本轮补充

- `packages/web/tests/e2e/studio-multilingual.spec.ts`：新增 3 项 P0 浏览器用例，覆盖上述业务配置和 Studio 持久化。
- `packages/web/tests/e2e/support/multilingual-fixture.mjs`：通过原生 ESM authoring/build API 生成独立临时项目；测试结束后清理，Studio 共享测试项目恢复原配置。
- `.github/workflows/ci.yml`：在原普通 Web 验收后增加 CLI Studio P0 验收。原默认模式会跳过 Studio 用例；新步骤让实际创作链路和新增用例进入 CI。保留 `Acceptance` 检查名称。
- `docs/usage-manual.md`：增加两种语言配置的初始化示例、大小写要求和部署说明。
- [PR 草稿](../implementation-artifacts/multilang-pr-draft.md)：按仓库模板准备标题、Summary、Risk、Validation、截图及需求上下文。

## 本次验证结果

环境：macOS arm64、Node `v24.14.1`、最终完整检查使用仓库指定的 pnpm `9.0.0`、Playwright Chromium Headless Shell `145.0.7632.6`。仓库 CI 使用 Node 22；远端 GitHub Actions 尚未运行。

| 检查 | 命令 | 结果 |
|---|---|---|
| 全量单元测试与 CLI Studio 浏览器验收 | `ANYDOCS_E2E_STUDIO_MODE=cli pnpm test:acceptance` | exit 0；单测 646 通过 / 2 跳过，浏览器 11 通过 / 5 跳过 |
| 普通 Web 边界验收 | `pnpm --filter @anydocs/web test:e2e:p0` | exit 0；4 通过 / 12 跳过 |
| 全仓类型检查 | `pnpm typecheck` | exit 0；7 个 workspace 包通过 |
| 全仓构建 | `pnpm build` | exit 0；7 个 workspace 包通过 |
| 新构建 CLI 打包与安装冒烟 | `pnpm --filter @anydocs/cli test:package` | exit 0；2 / 2 通过 |
| 代码规范 | `pnpm lint` | exit 0；0 error / 15 warnings |

单测明细：Core 298、Editor 163、CLI 44 通过 / 2 跳过、MCP 44、Web 97。

跳过项均为仓库原有状态或运行模式不适用：

- CLI 单测的两个 preview SIGINT 用例原已跳过。
- CLI Studio 模式跳过 4 个普通 Web 边界用例；它们在普通 Web 模式全部通过。
- 普通 Web 模式跳过 11 个 CLI Studio 用例；它们在 CLI Studio 模式全部通过。
- 块编辑器浏览器用例是 Yoopta 退役后的既有占位跳过，文件中已记录 Plate 重写后续项；本次未将其记为通过。Editor 的 163 项单测通过。

首次完整验收因本机缺少测试浏览器而失败。已安装官方 Playwright headless 浏览器并复跑，最终上述完整验收 exit 0。新增用例最终均通过。

本次检查未发现需要调整已有业务实现的阻断问题。发现并修正的 CI 覆盖缺口如“本轮补充”所述；工作流修改的远端执行结果仍需 PR 创建后确认。

## 截图

以下均为本次本地测试项目，不代表生产状态。

Studio 三语导航标签：

![Studio 三语导航标签](multilang-2026-12-01/studio-three-language-navigation.png)

简体阅读站：

![简体阅读站](multilang-2026-12-01/reader-simplified.png)

繁体阅读站：

![繁体阅读站](multilang-2026-12-01/reader-traditional.png)

繁体正文搜索：

![繁体正文搜索](multilang-2026-12-01/reader-traditional-search.png)

## 后续上线步骤与边界

1. 明确 GitHub 推送、合并和发版权限，提交功能 PR，确认远端 Quality、Acceptance 和安全检查结果。
2. 按仓库规范评审合并。若站点使用 npm 包，另起发版 PR 更新版本并触发 Release；若使用固定源码提交，更新到包含此能力的提交。
3. 在产品手册和 API 文档仓库分别采用三语、二语配置，准备目标语言的页面和导航，再构建、部署。
4. 预发布及正式域名回归语言入口、直接链接、切换、搜索和内容发布边界；部署前保留旧版本及站点产物以便回退。
5. 若站点启用 Ask AI，单独验证 `anydocs-ask` 的简繁体索引、回答语言和引用链接。本轮没有核验其服务端或线上部署。

当前缺少的外部信息是两个业务文档仓库及其部署入口；本报告不推定它们已升级，也不把本地构建记为线上生效。

## 本地记录与回退

原工作区差异、文件哈希及本轮修改前的文档/CI 副本保存在 `.tmp/multilang-readiness-20261201-xu745m81/`。该目录由工程忽略，不随 PR 上传。

同目录保存 `*-final.log` 和 `final-check-results.json`。最终检查使用任务级 Corepack 入口固定子进程 pnpm 9，未改变全局配置、依赖版本或锁文件。
