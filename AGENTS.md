# AGENTS.md — echo-inbox-sync

本地运行的「Chrome / Edge Manifest V3 浏览器扩展 + 零依赖 Python 本地 Inbox 搬运守护脚本」，用于将 EchoVideo 官方开放下载的课堂文字稿按课程号自动归档到用户自选的 `inbox/<CourseCode>/` 目录。没有线上服务。

## 项目地图

| 路径 | 内容 |
| --- | --- |
| `extension/` | Chrome / Edge Manifest V3 浏览器扩展（TypeScript + Vite 构建） |
| `local-mover/` | 零第三方依赖 Python 3 本地搬运守护脚本与 Win/Mac 一键部署脚本 |
| `docs/` | 需求说明书、技术开发方案、`decisions.md`、`declined.md` |
| `ops/delivery.json` | agent-autoloop 交付与审查设置 |
| `.github/workflows/check.yml` | 离线 CI 测试工作流 |

## 约定

- `extension/` 使用 TypeScript，构建产物输出至 `extension/dist/`（不提交到 git），所有逻辑具备离线单元测试。
- `local-mover/` 仅使用 Python 3.11+ 标准库（零 pip 依赖），兼容 Windows 与 macOS（路径使用 `pathlib`，支持中文和空格路径），具备离线 `pytest` 单元测试。
- 不连接真实 Canvas、EchoVideo 或外部服务器；所有测试必须完全离线、可重复。

## 安全与合规红线

- **100% 本地运行**：严禁任何外部网络上报、遥测或上传课程文件/凭据。
- **最小权限**：`manifest.json` 严禁申请 `cookies` 等敏感权限；不读取、打印或存储任何密码、Cookie、Token。
- **仅限官方能力**：仅触发课程官方开放的 `Download Transcripts`；严禁绕过权限限制、破解 DRM 或抓取受限视频流。
- **防误触黑名单**：所有自动点击必须经过 `safety_guard`，硬编码拦截 `Clear Transcripts` 及 `Clear`/`Delete`/`Remove`/`Submit`/`Logout` 等破坏性或写操作按钮。
- **保留版权声明**：严禁删除或裁切文字稿开头 `SPEAKER 0` 的 Section 113P 版权声明。
- **不干扰日常下载**：`chrome.downloads.onDeterminingFilename` 仅接管本扩展触发的字幕下载，其他文件一律无参放行 `suggest()`。

## 审查要点

- **No live network I/O in tests**: all unit/integration tests under `extension/` and `local-mover/` must run completely offline without hitting real Canvas, EchoVideo, or external hosts.
- **Safety guard enforced**: every automated UI click in EchoVideo must pass through `safety_guard` with explicit tests verifying `Clear Transcripts` and destructive actions are blocked.
- **Copyright notice preservation**: neither `.txt` passthrough nor `.vtt` `NOTE CONF` cleanup may strip the `SPEAKER 0` / `Speaker 0` copyright notice block.
- **Atomic & idempotent writes**: `local-mover` must ignore incomplete downloads (`.crdownload`, `.tmp`, `.part`), create `<inbox>/<CourseCode>/` cleanly, and atomically move/rename into the target inbox directory without partial writes.
- **No collateral browser disruption**: `onDeterminingFilename` must leave unrelated user downloads untouched, and background tab cleanup must only close tabs created by the extension itself (`managedTabIds`).
- **Cross-platform paths & privacy**: use `pathlib` in Python, support Chinese/space paths, and never log or commit tokens, cookies, or real student data.
