# 课程录像字幕无感自动归档工具（Inbox 版）— 技术开发方案（供 Coding AI 执行）

> **给 Coding AI 的说明**：请结合 `01_product_requirements.md` 阅读本方案。本方案已砍除一切非必要功能（不抓 PDF、不做复杂笔记生成），100% 聚焦于 **“本地部署 + 无感跨课巡检 EchoVideo 官方字幕 + 按课程号自动归档到用户自选的 `inbox/<课程号>/` 文件夹”**。请严格按本文档架构、数据结构与安全护栏实现。

---

## 1. 架构选型：为什么采用「MV3 浏览器扩展 + 零依赖本地 Inbox 搬运守护进程」？

要同时满足 **① 普通用户本地部署**、**② 无感不折腾学校 SSO/MFA 二次验证**、**③ 写入用户在电脑任意位置指定的 `inbox` 文件夹** 三个条件，最稳健的精简架构由两个极轻组件组成：

1. **Chrome / Edge 浏览器扩展（Manifest V3）**：
   - **职责**：自然复用用户日常浏览器的 Canvas 登录态；当用户平时打开 Canvas 时，自动巡检本学期所有在修课程的 EchoVideo 录像列表，对新课静默触发官方 `Download Transcripts`，并通过 `chrome.downloads.onDeterminingFilename` 将文件先规范重命名落入中转区 `<系统下载目录>/_echo_inbox_staging/<CourseCode>/<YYYY-MM-DD>_<CourseCode>_<Title>.txt`。
2. **本地 Inbox 归档守护脚本（`inbox_mover.py`，纯 Python 3 标准库，零第三方依赖）**：
   - **职责**：突破浏览器无法静默写任意磁盘路径的沙箱限制。首次运行弹出系统原生文件夹选择窗让用户选定自己的 `inbox` 路径（如 `D:\Work\inbox` 或 `~/Notes/inbox`），随后常驻后台静默监听 `_echo_inbox_staging/`，一旦新字幕下载完成（非 `.crdownload`/`.part`），立即自动创建 `<inbox>/<CourseCode>/` 并将文件**原子移动（Atomic Move）**过去。

> **兜底便利性**：如果用户直接把自己的 `inbox` 设在 `<系统下载目录>/inbox`，甚至不跑本地守护脚本也能单靠浏览器扩展直接按 `inbox/<CourseCode>/...` 归档！

---

## 2. 项目目录结构

```text
anu-echo-inbox-sync/
├── extension/                        # Chrome / Edge Manifest V3 扩展
│   ├── manifest.json
│   ├── src/
│   │   ├── background/
│   │   │   ├── service_worker.ts     # 多课程后台巡检队列、onDeterminingFilename 重命名路由、幂等账本
│   │   │   └── course_code.ts        # 课程代码提取器（兼容 MGMT7250 / IS5540 / COMP2400 等格式）
│   │   ├── content/
│   │   │   ├── canvas_bridge.ts      # 运行于 Canvas：发现本学期在修课程与 EchoVideo LTI 入口
│   │   │   └── echo_worker.ts        # 运行于 echo360.net.au（含 iframe）：解析列表、驱动官方 Download Transcripts
│   │   ├── shared/
│   │   │   ├── types.ts              # 消息协议与存储类型定义
│   │   │   ├── storage.ts            # chrome.storage.local 封装
│   │   │   ├── date_parser.ts        # 中英文课堂日期解析为 YYYY-MM-DD
│   │   │   └── safety_guard.ts       # 防误触安全守卫（硬编码拦截 Clear Transcripts 等）
│   │   └── ui/
│   │       ├── popup.html            # 简洁状态弹窗：各课程开关、已归档数、立即检查按钮
│   │       └── popup.ts
│   ├── package.json                  # Vite + TypeScript 构建配置（产出到 extension/dist）
│   └── tsconfig.json
└── local-mover/                      # 本地任意 inbox 路径落盘组件（零 pip 依赖）
    ├── inbox_mover.py                # 监听中转目录 -> 按 <inbox>/<CourseCode>/ 原子移动落盘
    ├── choose_inbox_and_install.ps1  # Windows 一键部署：弹原生文件夹选择框 + 注册无窗口开机自启
    ├── choose_inbox_and_install.sh   # macOS 一键部署：弹原生文件夹选择框 + 注册 launchd 自启
    └── config.example.json
```

---

## 3. 核心模块实现细则

### 3.1 `manifest.json` 权限规范
- `permissions`: `["storage", "downloads", "alarms"]`（严禁申请 `cookies` 等敏感权限）。
- `host_permissions`:
  - `"https://*.instructure.com/*"`、`"https://canvas.anu.edu.au/*"`（支持配置学校 Canvas 域名）
  - `"https://echo360.net.au/*"`、`"https://*.echo360.net.au/*"`、`"https://echo360.org/*"`、`"https://*.echo360.org/*"`
- `content_scripts`:
  - `canvas_bridge.ts`：匹配学校 Canvas 域名，`all_frames: false`。
  - `echo_worker.ts`：匹配 EchoVideo 域名，**必须设置 `"all_frames": true`**（兼顾 Canvas 内嵌 `iframe` 与独立标签页）。

---

### 3.2 课程代码精准提取器（`course_code.ts`）

用户一学期有多门不同院系的课（例如 `MGMT7250`、`IS5540`），提取文件夹名 `<CourseCode>` 的优先级规则如下：
1. **优先从 Canvas API 的 `course_code` 提取**：
   - 例如 Canvas 返回 `course_code: "MGMT7250_2026_S2"` 或 `"IS5540"`，用正则 `/\b([A-Z]{2,6}\s?-?\s?\d{3,5}[A-Z]?)\b/i` 提取并去除空格/连字符、转大写，得到干净的 `"MGMT7250"` 或 `"IS5540"`。
2. **次选从 EchoVideo 课程标题或默认文件名提取**：
   - 例如标题 `"MGMT7250 Second Semester, 2026..."` 或下载文件名 `"MGMT7250_Seminar-transcript.txt"`，按相同正则提取出 `"MGMT7250"`。
3. **兜底清理**：
   - 若某特殊课程不匹配字母+数字编码，则取清理非法路径字符后的短课程名（最大长度 32 字符），绝不丢弃文件。

---

### 3.3 全学期多课程自动发现与后台静默巡检（`canvas_bridge.ts` + `service_worker.ts`）

为了实现“**用户平时只要打开过一次 Canvas，全学期所有课的新字幕都自动进各自文件夹**”的无感体验：

1. **自动发现在修课程**：
   - 当用户访问任意已登录的 Canvas 页面时，`canvas_bridge.ts` 先检查全局巡检冷却时间（如距上次巡检 > 6 小时，或首次运行）。
   - 使用同源会话 `fetch('/api/v1/courses?enrollment_state=active&per_page=50', { credentials: 'same-origin' })` 获取当前在修课程列表。
   - 对每门 `enabled !== false` 的课程，查询 `GET /api/v1/courses/<courseId>/tabs`，查找外部录像工具入口（匹配 `id.includes('external_tool')` 且 `label` 匹配 `/recording|echo|lecture/i` 的项，拿到其 `full_url`，形如 `https://canvas.anu.edu.au/courses/10706/external_tools/209`）。
2. **低打扰后台串行巡检队列**：
   - `service_worker.ts` 维护一个串行课程巡检队列（同一时刻最多只开 **1 个** `active: false` 的后台非激活标签页，避免占用内存或引起页面闪烁）。
   - 后台标签页打开某门课的 `full_url` → Canvas 自动完成 LTI POST 跳转加载出 `echo360.net.au` 列表 → `echo_worker.ts` 上报该课所有录像条目 → 对比本地 `syncedLectures` 账本：
     - **无新课**：立即自动关闭该后台标签页（耗时仅 2~3 秒，用户完全无感），间隔 3 秒检查下一门课。
     - **有未归档的新课**：依次触发官方文字稿下载，全部完成后自动关闭该后台标签页。
   - **手动浏览顺手触发**：如果用户自己正在前台点开某门课的 `Class Recordings` 页面，则直接在当前页检查增量，**绝不误关用户自己打开的前台标签页**（仅关闭由 `service_worker` 自己创建的 `managedTabIds`）。

---

### 3.4 EchoVideo 官方字幕导出状态机（`echo_worker.ts`）

> **实测关键约束（务必遵守）**：
> 1. 播放页 `<video>` 标签内没有 `<track>` 元素，必须通过 EchoVideo 的 `Transcripts` 面板导出。
> 2. 面板中存在 `Clear Transcripts` 按钮，**任何自动点击前必须通过 `safety_guard.ts` 校验，严禁点击 `Clear Transcripts`**！

#### 单课导出步骤
1. **解析录像列表**：在 EchoVideo 课程列表页扫描所有已发布录像行（提取课程标题、日期字符串如 `"July 28, 2026"`、以及进入播放页的链接或行标识，组合成唯一幂等键 `lectureKey`）。
2. **过滤增量**：向 `service_worker.ts` 查询该课已成功归档的 `lectureKey` 集合，仅保留未归档且未在近期（如 12 小时内）被标记为 `no_transcript_yet` 的录像。
3. **逐节执行官方导出**：
   - 进入单节播放视图，等待控制栏加载（超时 15 秒）。
   - 调用 `safeClick` 展开 `Transcripts` 面板（匹配文案/属性含 `Transcripts`，排除 `Clear`、`Download`，若 `Transcripts Panel` 已可见则跳过）。
   - 查找 `Download Transcripts` 按钮：
     - 若不存在或禁用：上报 `status: 'no_transcript_yet'`（可能刚下课还在转写中，留待下次巡检重试），继续下一节。
     - 若点击后出现格式选择菜单：默认选择 `.txt`（若用户在配置中勾选了 `.vtt` 则按配置选择）。
   - **注册下载上下文并点击**：
     - 先发消息给 `service_worker.ts`：`REGISTER_PENDING_DOWNLOAD`，携带 `{ courseCode, lectureKey, dateISO, title }`；
     - 收到确认后调用 `safeClick` 点击 `Download Transcripts`。
   - 等待 `service_worker.ts` 确认本次文件下载 `complete` 后，处理下一节。

#### 安全点击守卫（`safety_guard.ts`）
```typescript
const BLOCKED_KEYWORDS = /\b(clear|delete|remove|trash|recycle|logout|sign\s*out|submit|drop|edit)\b|清空|删除|移除|退出|提交/i;

export function safeClick(el: HTMLElement, allowPattern: RegExp): boolean {
  const text = [
    el.innerText,
    el.getAttribute('aria-label'),
    el.getAttribute('title'),
  ].filter(Boolean).join(' ').trim();

  if (BLOCKED_KEYWORDS.test(text)) {
    console.warn('[EchoInboxSync] Blocked unsafe element:', text);
    return false;
  }
  if (!allowPattern.test(text)) {
    return false;
  }
  el.click();
  return true;
}
```

---

### 3.5 下载拦截与中转目录路由（`service_worker.ts`）

利用 `chrome.downloads.onDeterminingFilename` 拦截由本扩展触发的官方字幕下载：

1. 检查下载项是否来自 EchoVideo 域名（或文件名匹配 `*-transcript\.(txt|vtt)$`）且当前存在有效的 `pendingDownload` 上下文（30 秒内注册）。
2. **若不匹配**（即用户自己平时下载的任何其他文件）：直接调用无参 `suggest()`，**完全不干预用户正常下载**。
3. **若匹配**：
   - 构造规范文件名：`${dateISO}_${courseCode}_${sanitizeFilename(title)}.${ext}`（如 `2026-08-18_MGMT7250_Seminar.txt`）。
   - 路由至固定中转子目录：`_echo_inbox_staging/${courseCode}/${normalizedFilename}`（若用户在扩展设置中切换为“纯扩展直存 Downloads/inbox 模式”，则直接路由至 `inbox/${courseCode}/${normalizedFilename}`）。
   - 调用 `suggest({ filename: targetRelativePath, conflictAction: 'overwrite' })`。
4. 监听 `chrome.downloads.onChanged`：当该 `downloadId` 状态变为 `'complete'` 时，将该 `lectureKey` 写入 `chrome.storage.local` 已归档账本。

---

### 3.6 本地自定义 `inbox` 原子归档脚本（`local-mover/inbox_mover.py`）

为了让用户能把 `inbox` 定在电脑任意位置（如 `D:\inbox`、桌面或笔记库），编写一个**仅使用 Python 3 标准库**的跨平台守护脚本：

1. **读取用户配置（`~/.echo_inbox_sync/config.json`）**：
   ```json
   {
     "staging_dir": "/Users/xxx/Downloads/_echo_inbox_staging",
     "inbox_dir": "/Users/xxx/Documents/inbox",
     "clean_vtt_conf": true,
     "poll_interval_sec": 3
   }
   ```
2. **监听与课程文件夹自动归档逻辑**：
   - 每 3 秒扫描 `staging_dir` 下的 `<CourseCode>/<filename>`。
   - **完整性过滤**：跳过以 `.` 开头或后缀为 `.crdownload`、`.tmp`、`.part` 的未完成下载文件，且确认文件大小稳定（间隔 0.5 秒无变化且 > 0 字节）。
   - **可选 `.vtt` 去噪（严格保留版权声明）**：
     - `.txt` 文件保持原样不动（**完整保留开头 `SPEAKER 0` 的 Section 113P 版权声明**）；
     - 若是 `.vtt` 且 `clean_vtt_conf=true`，移除 `NOTE CONF {...}` 行，同时完整保留 `Speaker 0` 版权声明时间段。
   - **自动创建课程目录并原子落盘**：
     - 目标课程目录：`target_course_dir = Path(inbox_dir) / course_code`（如 `.../inbox/IS5540`），执行 `target_course_dir.mkdir(parents=True, exist_ok=True)`；
     - 先写入/移动到同分区的隐藏临时文件 `target_course_dir / f".{filename}.writing"`，完成后调用 `os.replace(temp_path, target_course_dir / filename)` **原子重命名**为正式文件；
     - 清理 `staging_dir` 中的原文件与空子目录。
3. **一键图形化选择 `inbox` 与开机无感自启**：
   - **Windows (`choose_inbox_and_install.ps1`)**：调用系统内置 `System.Windows.Forms.FolderBrowserDialog` 弹出原生文件夹选择窗口让用户选定 `inbox` 文件夹，自动生成 `config.json`，并通过当前用户计划任务（或 `shell:startup` + `pythonw.exe`）注册后台无黑框自启。
   - **macOS (`choose_inbox_and_install.sh`)**：调用系统内置 `osascript -e 'POSIX path of (choose folder with prompt "请选择你的 inbox 文件夹")'` 弹出访达目录选择窗，自动生成 `config.json`，并写入 `~/Library/LaunchAgents/com.local.echoinboxmover.plist` 启动后台常驻。

---

## 4. 存储数据结构（`chrome.storage.local`）

```typescript
interface InboxSyncStorage {
  settings: {
    autoSyncEnabled: boolean;        // 默认 true
    cooldownMinutes: number;         // 默认 360（6 小时静默巡检一次）
    stagingFolderName: string;       // 默认 "_echo_inbox_staging"（无本地脚本时可改为 "inbox"）
    preferredFormat: 'txt' | 'vtt';  // 默认 'txt'
  };
  courses: {
    [courseId: string]: {
      courseCode: string;            // 如 "MGMT7250", "IS5540"
      courseName: string;
      ltiUrl: string;
      enabled: boolean;              // 默认 true，可在 Popup 单独开关
      lastCheckedAt?: number;
      syncedLectures: {
        [lectureKey: string]: {
          dateISO: string;
          title: string;
          filename: string;
          syncedAt: number;
        };
      };
      pendingRetries: {
        [lectureKey: string]: number;// 暂未生成字幕的课次记录上次检查时间戳
      };
    };
  };
}
```

---

## 5. 开发里程碑（请 Coding AI 按序推进）

1. **Step 1：基础库与单元测试**
   - 搭建 `extension/`（Vite + TypeScript）工程骨架。
   - 实现并单测 `course_code.ts`（覆盖 `MGMT7250`、`IS5540`、`COMP2400_2026_S2` 等多种课程号提取）、`date_parser.ts`（覆盖英文 `"July 28, 2026"` 与中文 `"周二 18, 8月"`）以及 `safety_guard.ts`（验证 100% 拦截 `Clear Transcripts`）。
2. **Step 2：扩展下载路由与 EchoVideo 导出核心**
   - 实现 `service_worker.ts` 的 `onDeterminingFilename` 拦截重命名与串行后台标签页管理（严格区分后台巡检标签页与用户前台标签页）。
   - 实现 `canvas_bridge.ts` 多课程自动发现与 `echo_worker.ts` 列表扫描 + 官方 `Download Transcripts` 导出状态机（提供本地 Console 调试日志与 Dry-Run 开关方便首次联调）。
   - 完成简洁 `Popup` 界面（展示本学期各门课程如 `MGMT7250`、`IS5540` 的开关、已归档节数与“立即检查更新”按钮）。
3. **Step 3：本地自定义 `inbox` 搬运器与一键部署脚本**
   - 实现 `local-mover/inbox_mover.py`（零依赖、原子移动、保留 `SPEAKER 0` 版权声明、单元测试验证目录自动归类 `inbox/<CourseCode>/`）。
   - 编写 Windows `.ps1` 与 macOS `.sh` 一键选文件夹 + 注册后台自启脚本。
4. **Step 4：部署说明文档（`README.md`）**
   - 编写面向非技术同学的 3 步部署指南：① 运行一键脚本选定自己的 `inbox` 文件夹 → ② 在 Chrome/Edge 加载扩展并关闭浏览器“下载前询问每个文件的保存位置”开关 → ③ 正常打开一次 Canvas 验证各门课自动建文件夹归档。

---

## 6. 验收标准

- [ ] 用户选定任意本地 `inbox` 目录后，来自 `MGMT7250`、`IS5540` 等不同课程的字幕能自动归入 `inbox/MGMT7250/`、`inbox/IS5540/` 对应子文件夹（不存在时自动创建）。
- [ ] 文件名全部自动规范为 `YYYY-MM-DD_<CourseCode>_<Title>.txt`，无重名覆盖，且写入 `inbox` 的过程为原子操作（无半成品临时文件）。
- [ ] 平时打开一次 Canvas 即可在后台无感完成全学期课程增量检查，已下载过的课次绝不重复下载，也不误关用户自己的标签页。
- [ ] 全程纯本地运行、无外部网络请求、绝不触碰 `Clear Transcripts`、完整保留开头 `SPEAKER 0` 版权声明、不影响浏览器日常其他文件下载。
