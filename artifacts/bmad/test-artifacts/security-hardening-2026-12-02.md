# Anydocs 安全修复记录

日期：2026-12-02。基线：`d3e4d6692dae362eae3f8f585353cd9be375eade`（简繁体功能及 1.5.0 发版准备已合并）。

## 修复范围与结果

| 检查 | 修复前 | 当前结果 |
|---|---:|---:|
| Semgrep 安全提示 | 26 | 0 |
| Semgrep 解析错误 | 本次初扫发现 5 项 | 0 |
| npm 依赖审计 | 严重 6、高危 79、中危 131、低危 27 | 全部等级为 0 |

这些是工具在本次依赖版本和扫描规则下的结果，不代表已经完成生产渗透测试或证明不存在未知漏洞。

### 工作流与依赖安装

- 将原来 23 处 GitHub Actions 可变版本引用固定到经上游仓库核验的完整提交 SHA；新增的报告上传步骤也使用完整 SHA。
- pnpm 固定为 `10.34.9`，启用 `minimumReleaseAge: 10080`、`blockExoticSubdeps: true`、`trustPolicy: no-downgrade`，并限制依赖安装脚本执行。
- `cross-spawn@7.1.0` 是唯一版本级发布年龄例外，用于立即应用 2026-11-28 发布的 Windows 命令注入补丁。依据：[官方安全公告](https://github.com/advisories/GHSA-ghv9-86vm-4v8m)。
- 新信任策略实际拦截了旧 TypeScript import resolver 的信任降级，改用具有来源证明的 4.x 版本。
- CI 与 Release 加入所有严重等级的依赖审计。Semgrep 启用 `--error --strict`，保存文本和 JSON 报告，并在扫描结束后明确执行结果门禁。
- 修正 CI 模板中的 shell 表达式传值和桌面类型文件的内联 import 写法，使扫描器可以完整解析。

### 运行时依赖与编辑器

- Next.js 升至 `16.4.6`、MCP SDK 升至 `1.32.2`，更新锁文件内命中公告的依赖；Mermaid 升至 12.x，以获得修复后的数学渲染和 SVG 清理依赖。
- 移除带有无上游补丁的 `js-video-url-parser` 的媒体依赖。编辑器使用本地图片插件，保留 URL 粘贴、HTML 图片粘贴、文件上传和标准内容序列化。
- Mermaid 使用 `strict` 模式，并以实际导出的文档验证普通图表和恶意图表指令。
- 按 Next.js 新的开发资源保护要求，仅增加 `127.0.0.1` 回环地址例外；对外站、opaque origin 和跨站脚本请求增加拒绝测试。
- React Hooks 检查器保留既有 `7.0.1` 版本，既有 lint 规则和等级保持一致。
- 仓库外 npm 依赖检查额外发现 typography 固定依赖 `postcss-selector-parser@6.0.10`，不会继承本仓库的安全覆盖。CLI 运行时实际使用 Tailwind 4 的 CSS 配置，未加载旧 JS 配置，因此停止打包该闲置配置及两个相关插件依赖。Web 源文件保留，安装包测试增加独立 npm 审计，防止此类遗漏复发。依据：[上游解析器公告](https://github.com/postcss/postcss-selector-parser/security/advisories/GHSA-rj75-hqrm-r3gf)、[Tailwind 4 配置加载规则](https://tailwindcss.com/docs/upgrade-guide#using-a-javascript-config-file)。

## 验证

本机使用 Node `24.14.1`、pnpm `10.34.9`、Semgrep `1.187.0`。

| 验证项 | 结果 |
|---|---|
| 冻结锁文件安装 | 通过 |
| `pnpm audit --json` | 0 条告警 |
| Semgrep `--config auto --error --strict` | 0 提示、0 解析错误 |
| GitHub Actions 工作流语法检查 | 通过 |
| `pnpm lint`、`pnpm typecheck` | 通过 |
| 图片输入回归 | 4 / 4 通过 |
| `pnpm test` | 684 通过、2 项既有跳过，0 失败；包含安装包启动和独立 npm 审计 |
| `pnpm test:acceptance` / CLI 浏览器 | 通过；浏览器 12 通过、5 项模式选择跳过 |
| standalone 浏览器 | 5 通过、12 项模式选择跳过；Studio 和本地 API 未对外开放 |
| `pnpm build` | 通过 |
| 四包发布预演 | `pnpm release:npm:dry-run` 通过；未发布到 registry |
| 仓库外四包联合安装及审计 | 通过，独立 npm 审计 0 告警；CLI 1.5.0 创建并构建三语言页面和搜索索引，MCP initialize 成功 |

完整日志在本机 `.tmp/security-hardening-20261202/`。安装包验证使用本地 tarball，正式 npm registry 发布仍需单独核验。

## 外部未决项

- 外部审计服务：此前 GitHub runner 上传报告时连接被拒绝，本机本次读取返回 HTTP 502。代码修复保留上传、轮询及失败状态，并增加超时和有限重试；需要该服务管理员恢复服务或确认正确地址，才能取得服务端审计结论。
- npm：新增 `@anydocs/editor` 的首次发布与可信发布授权仍待核验。GitHub Maintain 权限不等于 npm 发布权限。
- 生产：本次尚未发布 npm 版本或部署产品手册/API 文档站。业务项目仍需升级依赖、配置语言、准备内容并构建部署。

配置依据：[pnpm 10 官方设置](https://pnpm.io/10.x/settings)、[Next.js 开发来源保护](https://nextjs.org/docs/app/api-reference/config/next-config-js/allowedDevOrigins)。
