"""Archive stable official transcript downloads using only the standard library."""
import argparse
from contextlib import contextmanager
from dataclasses import asdict, dataclass, replace
import hashlib
import json
import logging
from logging.handlers import RotatingFileHandler
import math
import os
from pathlib import Path, PureWindowsPath
import re
import shutil
import sys
import tempfile
import threading
import time

LOG = logging.getLogger("echo_inbox")
CONFIG_ERROR = "❌ 还没有完成初始设置（找不到设置文件）。请先运行安装文件（Windows 运行 choose_inbox_and_install.ps1，macOS 运行 choose_inbox_and_install.sh）。"


def default_config_path():
    return Path(os.environ.get("ECHO_INBOX_SYNC_HOME", Path.home() / ".echo_inbox_sync")) / "config.json"


def default_staging_dir(downloads_dir=None):
    downloads = Path(downloads_dir) if downloads_dir is not None else Path.home() / "Downloads"
    return downloads / "_echo_inbox_staging"


@dataclass(frozen=True)
class MoverConfig:
    staging_dir: Path
    inbox_dir: Path
    clean_vtt_conf: bool = True
    poll_interval_sec: float = 3
    stability_wait_sec: float = 0.5

    def __post_init__(self):
        for name in ("staging_dir", "inbox_dir"):
            value = getattr(self, name)
            if not isinstance(value, (str, Path)) or not str(value).strip():
                raise ValueError(name)
            object.__setattr__(self, name, Path(value).expanduser().resolve())
        if self.inbox_dir.is_relative_to(self.staging_dir):
            raise ValueError("存放文件夹与暂存目录不能重叠。")
        if type(self.clean_vtt_conf) is not bool:
            raise ValueError("clean_vtt_conf")
        for value in (self.poll_interval_sec, self.stability_wait_sec):
            if type(value) not in (int, float) or not math.isfinite(value) or value < 0:
                raise ValueError("interval")
        if self.poll_interval_sec == 0:
            raise ValueError("poll_interval_sec")


def load_config(path):
    return MoverConfig(**json.loads(Path(path).read_text(encoding="utf-8-sig")))


def inbox_settings(config_path, inbox_dir, downloads_dir=None):
    if not config_path.exists():
        return MoverConfig(default_staging_dir(downloads_dir), inbox_dir)
    current = load_config(config_path)
    staging = current.staging_dir if downloads_dir is None else default_staging_dir(downloads_dir)
    return replace(current, inbox_dir=inbox_dir, staging_dir=staging)


def save_config(path, config):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, mode="w", encoding="utf-8", delete=False) as out:
        tmp = Path(out.name)
        try:
            json.dump(asdict(config), out, default=str, ensure_ascii=False, indent=2)
            out.flush()
            os.fsync(out.fileno())
        except BaseException:
            out.close()
            tmp.unlink(missing_ok=True)
            raise
    try:
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def is_ignored_file(path):
    return path.name.startswith(".") or path.suffix.lower() not in (".txt", ".vtt") or path.is_symlink()


def snapshot(path):
    stat = path.stat()
    return stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime_ns


def is_file_stable(path, wait=0.5):
    try:
        before = snapshot(path)
        if not before[2] or not path.is_file():
            return False
        time.sleep(wait)
        return snapshot(path) == before
    except FileNotFoundError:
        return False


def validate_course_code(code):
    return bool(code and not code.startswith(".") and not code.endswith((".", " "))
                and not re.search(r'[\\/:*?"<>|\x00-\x1f]', code)
                and not PureWindowsPath(code).is_reserved())


def resolve_safe_destination(inbox_dir, course_code, filename):
    if not validate_course_code(course_code) or not validate_course_code(filename):
        raise ValueError("unsafe path")
    root = Path(inbox_dir).resolve()
    dest = root / course_code / filename
    if dest.parent.is_symlink() or dest.is_symlink() or not dest.resolve().is_relative_to(root):
        raise ValueError("unsafe destination")
    return dest


def clean_vtt_conf_lines(data):
    # Keep original line endings, including when an exporter omits the blank
    # separator between a confidence comment and the next timestamped cue.
    lines = data.splitlines(keepends=True)
    kept = []
    in_comment = False
    for index, line in enumerate(lines):
        if re.match(rb"^NOTE[ \t]+CONF\b", line):
            in_comment = True
            continue
        if in_comment:
            starts_cue = b"-->" in line or re.search(rb"\bSpeaker\s+0\b", line, re.I)
            cue_id = line.strip().isdigit() and index + 1 < len(lines) and b"-->" in lines[index + 1]
            if line.strip() and not starts_cue and not cue_id:
                continue
            in_comment = False
        kept.append(line)
    return b"".join(kept)


@dataclass(frozen=True)
class ArchiveResult:
    status: str
    dest: Path | None = None


@contextmanager
def archive_lock(inbox):
    # Serialize the final name selection, rename and source removal across processes.
    digest = hashlib.sha256(os.fsencode(os.path.normcase(str(inbox.resolve())))).hexdigest()
    path = Path(tempfile.gettempdir()) / ("echo-inbox-" + digest + ".lock")
    with path.open("a+b") as lock:
        if os.name == "nt":
            import msvcrt
            if not lock.tell():
                lock.write(b"0")
                lock.flush()
            lock.seek(0)
            msvcrt.locking(lock.fileno(), msvcrt.LK_LOCK, 1)
        else:
            import fcntl
            fcntl.flock(lock, fcntl.LOCK_EX)
        yield  # Closing the handle releases the lock even on errors.


def identical(left, right):
    if left.stat().st_size != right.stat().st_size:
        return False
    with left.open("rb") as a, right.open("rb") as b:
        return hashlib.file_digest(a, "sha256").digest() == hashlib.file_digest(b, "sha256").digest()


def atomic_archive_file(src, inbox_dir, course_code, clean_vtt_conf=True):
    src, inbox = Path(src), Path(inbox_dir)
    temp = None
    try:
        if is_ignored_file(src) or src.parent.is_symlink() or not src.is_file():
            return ArchiveResult("skipped")
        dest = resolve_safe_destination(inbox, course_code, src.name)
        if src.resolve() == dest:
            return ArchiveResult("skipped")
        initial = snapshot(src)
        dest.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=dest.parent, prefix=".", suffix=".writing", delete=False) as out:
            temp = Path(out.name)
            with src.open("rb") as stream:
                if clean_vtt_conf and src.suffix.lower() == ".vtt":
                    out.write(clean_vtt_conf_lines(stream.read()))
                else:
                    shutil.copyfileobj(stream, out)
            out.flush()
            os.fsync(out.fileno())
        with archive_lock(inbox):
            if not src.exists() or snapshot(src) != initial:
                return ArchiveResult("skipped")
            candidate = dest
            index = 1
            while candidate.exists() or candidate.is_symlink():
                if not candidate.is_symlink() and candidate.is_file() and identical(candidate, temp):
                    src.unlink()
                    return ArchiveResult("duplicate", candidate)
                index += 1
                candidate = dest.with_name(f"{dest.stem}_{index}{dest.suffix}")
            os.replace(temp, candidate)
            src.unlink()
            return ArchiveResult("archived", candidate)
    except FileNotFoundError:
        return ArchiveResult("skipped")
    except PermissionError:
        raise
    except (OSError, ValueError) as exc:
        LOG.warning("%s/%s error %s", Path(course_code).name, src.name, type(exc).__name__)
        return ArchiveResult("error")
    finally:
        if temp is not None:
            temp.unlink(missing_ok=True)


def scan_once(config):
    results = []
    try:
        courses = list(config.staging_dir.iterdir())
    except FileNotFoundError:
        return results
    for course in courses:
        if not validate_course_code(course.name) or course.is_symlink() or not course.is_dir():
            continue
        for src in course.iterdir():
            if is_ignored_file(src) or not is_file_stable(src, config.stability_wait_sec):
                continue
            result = atomic_archive_file(src, config.inbox_dir, course.name, config.clean_vtt_conf)
            results.append(result)
            LOG.info("%s/%s %s", course.name, src.name, result.status)
        try:
            course.rmdir()
        except OSError:
            pass  # Nonempty or concurrently processed directory.
    return results


def run_daemon(config, stop_event=None):
    stop_event = stop_event or threading.Event()
    while not stop_event.is_set():
        delay = config.poll_interval_sec
        try:
            scan_once(config)
        except PermissionError:
            LOG.warning("没有权限读取或写入 暂存或归档目录，30 秒后重试（macOS 请在「系统设置 → 隐私与安全性 → 完全磁盘访问权限」中添加 %s）", Path(sys.executable).resolve())
            delay = 30
        except OSError as exc:
            LOG.warning("scan error %s", type(exc).__name__)
        stop_event.wait(delay)


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", type=Path, default=default_config_path())
    parser.add_argument("--once", action="store_true")
    parser.add_argument("--set-inbox", type=Path)
    parser.add_argument("--downloads-dir", type=Path, help="浏览器下载设置中显示的文件夹")
    parser.add_argument("--verbose", action="store_true")
    args = parser.parse_args(argv)
    if args.downloads_dir and not args.set_inbox:
        parser.error("--downloads-dir 需与 --set-inbox 一起使用")
    try:
        if args.set_inbox:
            config = inbox_settings(args.config, args.set_inbox, args.downloads_dir)
            save_config(args.config, config)
            print(f"存放文件夹已设为：{config.inbox_dir}")
            return 0
        config = load_config(args.config)
    except (OSError, TypeError, ValueError) as exc:
        print(CONFIG_ERROR, file=sys.stderr)
        if args.verbose:
            print(type(exc).__name__, file=sys.stderr)
        return 2
    try:
        handler = RotatingFileHandler(args.config.parent / "mover.log", maxBytes=1024*1024,
                                      backupCount=3, encoding="utf-8")
        LOG.addHandler(handler)
        LOG.setLevel(logging.DEBUG if args.verbose else logging.INFO)
        try:
            if args.once:
                results = scan_once(config)
                for result in results:
                    if result.status == "archived":
                        print(f"已归档：{result.dest.relative_to(config.inbox_dir)}")
                if not any(r.status == "archived" for r in results):
                    print("没有新字幕。")
                return int(any(r.status == "error" for r in results))
            run_daemon(config)
        finally:
            LOG.removeHandler(handler)
            handler.close()
        return 0
    except OSError as exc:
        print(type(exc).__name__, file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
