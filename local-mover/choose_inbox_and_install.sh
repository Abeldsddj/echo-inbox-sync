#!/usr/bin/env bash
set -euo pipefail
dry=false
uninstall=false
inbox=''
downloads=''
while (($#)); do
  case "$1" in
    --dry-run) dry=true ;;
    --uninstall) uninstall=true ;;
    --inbox) inbox="$2"; shift ;;
    --downloads-dir) downloads="$2"; shift ;;
    *) echo "无法识别的选项：$1" >&2; exit 1 ;;
  esac
  shift
done
say() { if "$dry"; then echo "[试运行] $*"; else echo "$*"; fi; }
state_dir="${ECHO_INBOX_SYNC_HOME:-$HOME/.echo_inbox_sync}"
agents_dir="${ECHO_INBOX_LAUNCH_AGENTS_DIR:-$HOME/Library/LaunchAgents}"
label=com.local.echoinboxmover
plist="$agents_dir/$label.plist"
domain="gui/$(id -u)"
stop_if_loaded() {
  if launchctl print "$domain/$label" >/dev/null 2>&1; then launchctl bootout "$domain/$label"; fi
}
say 'Echo 字幕归档 · 文件夹搬运设置'
if "$uninstall"; then
  if ! "$dry"; then stop_if_loaded; rm -f -- "$plist"; fi
  say '已停止后台搬运并取消开机自启。已经归档的字幕文件都完好保留，不会删除（设置文件留在你个人文件夹下的 .echo_inbox_sync 文件夹里）。'
  exit 0
fi
if ! py=$(python3 -c 'import os,sys; assert sys.version_info[:2]>=(3,11); print(os.path.realpath(sys.executable))' 2>/dev/null); then
  say '❌ 电脑上还没有 Python 3.11 或更新版本。请先打开 https://www.python.org/downloads/ 下载安装，装好后重新运行本文件。（不想安装 Python 的话，可以跳过这一步，在扩展设置里选「直接存到『下载/inbox』」）'
  exit 1
fi
say "① 检查 Python……已找到 Python $("$py" -c 'import platform;print(platform.python_version())')（${py}）"
if [[ -z "$inbox" ]]; then
  say '② 请在弹出的窗口里选择你要存放字幕的文件夹（可以在窗口里新建一个；没看到窗口请看看底部程序坞）……'
  if ! inbox=$(osascript -e 'POSIX path of (choose folder with prompt "请选择你要存放字幕的文件夹")'); then
    say '已取消，没有做任何改动。'; exit 0
  fi
  if [[ -z "$downloads" ]]; then
    say '请再选一次浏览器的下载文件夹。打开 Chrome 或 Edge 的「设置 → 下载」，按里面显示的位置选择。'
    if ! downloads=$(osascript -e 'POSIX path of (choose folder with prompt "请选择浏览器设置中显示的下载文件夹")'); then
      say '已取消，没有做任何改动。'; exit 0
    fi
  fi
fi
say "   字幕存放文件夹：$inbox"
if [[ -n "$downloads" ]]; then
  say "   浏览器下载文件夹：$downloads"
fi
src="$(cd "$(dirname "$0")" && pwd)/inbox_mover.py"
target="$state_dir/inbox_mover.py"
config="$state_dir/config.json"
config_args=(--config "$config" --set-inbox "$inbox")
if [[ -n "$downloads" ]]; then config_args+=(--downloads-dir "$downloads"); fi
config_msg='③ 保存设置……完成'
agent_msg='④ 设置开机自动在后台运行……完成'
if [[ -f "$config" ]]; then config_msg='③ 更新设置……完成'; agent_msg='④ 重启后台搬运……完成'; fi
render_plist() {
  "$py" - "$label" "$py" "$target" "$config" <<'PY'
import plistlib, sys
label, python, mover, config = sys.argv[1:]
sys.stdout.buffer.write(plistlib.dumps(dict(Label=label, ProgramArguments=[python, mover, "--config", config],
                                           RunAtLoad=True, KeepAlive=True)))
PY
}
if "$dry"; then
  "$py" -B - "$src" "$config" "$inbox" "$downloads" <<'PY' | sed 's/^/[试运行] /'
import json, sys
from pathlib import Path
from dataclasses import asdict
sys.path.insert(0, str(Path(sys.argv[1]).parent))
from inbox_mover import inbox_settings
data = inbox_settings(Path(sys.argv[2]), sys.argv[3], sys.argv[4] or None)
print(json.dumps(asdict(data), ensure_ascii=False, default=str, indent=2))
PY
  render_plist | sed 's/^/[试运行] /'
else
  mkdir -p "$state_dir" "$agents_dir"
  "$py" "$src" "${config_args[@]}"
  tmp_script=$(mktemp "$state_dir/.mover.XXXXXX")
  tmp_plist=$(mktemp "$agents_dir/.echo-plist.XXXXXX")
  trap 'rm -f -- "$tmp_script" "$tmp_plist"' EXIT
  cp "$src" "$tmp_script"
  mv -f "$tmp_script" "$target"
  render_plist > "$tmp_plist"
  stop_if_loaded
  mv -f "$tmp_plist" "$plist"
  launchctl bootstrap "$domain" "$plist"
fi
say "$config_msg"
say "$agent_msg"
say '⚠️ 还差最后一步（只需做一次，否则搬运程序读不到「下载」文件夹）：'
say '   1. 打开「系统设置」→「隐私与安全性」→「完全磁盘访问权限」'
say '   2. 点列表下方的「+」（要求输入密码时，输入你的 Mac 开机密码）'
say '   3. 在弹出的选文件窗口里按 Command + Shift + G'
say '   4. 粘贴下面这行，按回车，再点「打开」：'
say "      $py"
say '   5. 确认列表里它的开关是打开的'
say '做完这一步，新字幕就会自动放进：'
say "   $inbox/<课程号>/"
say '以后想换文件夹：重新运行本安装文件即可。'
say '想卸载：打开终端，输入 bash （带空格），把本文件拖进窗口，在末尾补上 --uninstall 后按回车。'
