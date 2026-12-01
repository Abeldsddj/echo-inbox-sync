import json
import os
from pathlib import Path
import plistlib
import subprocess
import sys
import pytest

ROOT = Path(__file__).resolve().parents[2]
MOVER = ROOT / "local-mover"


@pytest.mark.skipif(sys.platform == "win32", reason="bash installer")
def test_mac_preview(tmp_path):
    env = dict(os.environ, ECHO_INBOX_SYNC_HOME=str(tmp_path/"设置"),
               ECHO_INBOX_LAUNCH_AGENTS_DIR=str(tmp_path/"开机"))
    run = subprocess.run(["bash", MOVER/"choose_inbox_and_install.sh", "--dry-run", "--inbox", tmp_path/"课程 & 字幕"],
                         check=True, capture_output=True, text=True, env=env)
    lines = run.stdout.splitlines()
    assert all(line.startswith("[试运行]") for line in lines)
    output = "\n".join(line.removeprefix("[试运行] ") for line in lines)
    xml = output[output.index("<?xml"):output.index("</plist>")+8]
    args = plistlib.loads(xml.encode())["ProgramArguments"]
    assert Path(args[0]).is_absolute() and Path(args[1]).name == "inbox_mover.py"
    cfg = json.loads(output[output.index("{"):output.index("}")+1])
    assert cfg["inbox_dir"] == str(tmp_path/"课程 & 字幕")
    assert not list(tmp_path.iterdir())


def test_windows_installer_contract():
    script = (MOVER/"choose_inbox_and_install.ps1").read_text(encoding="utf-8-sig")
    for text in ("-Uninstall","FolderBrowserDialog","按回车键关闭窗口。","--set-inbox","EchoInboxSyncMover",
                 "pythonw.exe","Register-ScheduledTask","GetFolderPath('Startup')","finally"):
        assert text in script
    for text in ("$DownloadsDir = Select-Folder", "if (!$DownloadsDir) { Say '已取消", "'--downloads-dir', $DownloadsDir",
                 "& $python $source @configArgs"):
        assert text in script


@pytest.mark.skipif(sys.platform == "win32", reason="bash installer")
@pytest.mark.parametrize("cancel_downloads", [False, True])
def test_mac_interactive_browser_download_choice(tmp_path, cancel_downloads):
    tools = tmp_path / "bin"
    tools.mkdir()
    # Drive the normal two-dialog path and avoid calling either Finder or launchctl.
    dialog = tools / "osascript"
    dialog.write_text("""#!/bin/sh
case "$2" in
    *存放字幕*) echo "$TEST_INBOX" ;;
    *浏览器设置*) [ "$CANCEL_DOWNLOADS" = 0 ] || exit 1
                echo "$TEST_DOWNLOADS" ;;
    *) exit 2 ;;
esac
""")
    dialog.chmod(0o755)
    state = tmp_path / "设置"
    agents = tmp_path / "开机"
    downloads = tmp_path / "浏览器 下载"
    inbox = tmp_path / "字幕 归档"
    env = dict(os.environ, PATH=str(tools) + os.pathsep + os.environ["PATH"],
               ECHO_INBOX_SYNC_HOME=str(state), ECHO_INBOX_LAUNCH_AGENTS_DIR=str(agents),
               TEST_INBOX=str(inbox), TEST_DOWNLOADS=str(downloads), CANCEL_DOWNLOADS=str(int(cancel_downloads)))
    run = subprocess.run(["bash", MOVER/"choose_inbox_and_install.sh", "--dry-run"], env=env,
                         check=True, capture_output=True, text=True)
    output = "\n".join(line.removeprefix("[试运行] ") for line in run.stdout.splitlines())
    if cancel_downloads:
        assert "已取消" in output and "<plist" not in output
    else:
        config, _ = json.JSONDecoder().raw_decode(output[output.index("{"):])
        assert config["staging_dir"] == str(downloads / "_echo_inbox_staging")
        assert config["inbox_dir"] == str(inbox)
    assert not state.exists() and not agents.exists()


def test_delivery_xhigh():
    paths = json.loads((ROOT/"ops/delivery.json").read_text())["review"]["xhigh"]
    assert {"extension/src/shared/safety_guard.ts","extension/src/background/**",
            "extension/src/content/echo_dom.ts","local-mover/inbox_mover.py"} <= set(paths)
