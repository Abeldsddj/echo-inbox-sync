from pathlib import Path
import pytest
import inbox_mover as m


@pytest.fixture
def cfg(tmp_path):
    return m.MoverConfig(tmp_path / "staging", tmp_path / "inbox", stability_wait_sec=0)


def staged(cfg, name="lesson.txt", data=b"SPEAKER 0\r\nSection 113P\r\n", course="IS5540"):
    path = cfg.staging_dir / course / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return path


def test_archive_creates_course_dirs(cfg):
    (cfg.inbox_dir / "IS5540").mkdir(parents=True)
    paths = [staged(cfg, course=code) for code in ("IS5540", "MGMT7250")]
    assert [r.status for r in m.scan_once(cfg)] == ["archived"] * 2
    for src in paths:
        assert not src.parent.exists()
        assert (cfg.inbox_dir / src.relative_to(cfg.staging_dir)).is_file()


def test_ignores_incomplete(cfg, monkeypatch):
    names = ["a.txt.crdownload", "a.vtt.tmp", "a.part", "a.download", ".a.txt", "zero.txt", "changing.vtt"]
    paths = [staged(cfg, n, b"" if n == "zero.txt" else b"a") for n in names]
    monkeypatch.setattr(m.time, "sleep", lambda _: paths[-1].write_bytes(b"changed"))
    assert m.scan_once(cfg) == []
    assert all(p.exists() for p in paths)


def test_txt_byte_identical(cfg):
    raw = b"\xef\xbb\xbfSPEAKER 0\r\nSection 113P\r\n\xff\n"
    staged(cfg, data=raw)
    assert m.scan_once(cfg)[0].dest.read_bytes() == raw


@pytest.mark.parametrize("clean", [True, False])
def test_vtt_clean_keeps_notice(cfg, clean):
    header = b"\xef\xbb\xbfWEBVTT\r\n\r\n"
    notice = b"00:00:00.000 --> 00:00:03.000\r\nSpeaker 0: Section 113P\r\n"
    raw = header + b'NOTE CONF {"x": 1}\r\nNOTE CONF {\r\n  "x": 2\r\n}\r\n' + notice
    src = staged(cfg, "a.vtt", raw)
    result = m.atomic_archive_file(src, cfg.inbox_dir, "IS5540", clean)
    assert result.dest.read_bytes() == (header + notice if clean else raw)


@pytest.mark.parametrize("existing", [False, True])
def test_atomic_failure(cfg, monkeypatch, existing):
    src = staged(cfg)
    dest = cfg.inbox_dir / "IS5540" / src.name
    dest.parent.mkdir(parents=True)
    if existing:
        dest.write_bytes(b"previous")
    def fail(stream, out):
        out.write(b"partial")
        raise OSError("synthetic write failure")
    monkeypatch.setattr(m.shutil, "copyfileobj", fail)
    assert m.atomic_archive_file(src,cfg.inbox_dir,"IS5540").status == "error"
    assert src.is_file()
    assert list(dest.parent.iterdir()) == ([dest] if existing else [])
    if existing:
        assert dest.read_bytes() == b"previous"


def test_conflicts(cfg):
    def archive(data):
        return m.atomic_archive_file(staged(cfg,data=data), cfg.inbox_dir, "IS5540")
    first = archive(b"one")
    assert archive(b"one").status == "duplicate"
    assert not (cfg.staging_dir / "IS5540" / "lesson.txt").exists()
    assert archive(b"two").dest.name == "lesson_2.txt"
    assert archive(b"three").dest.name == "lesson_3.txt"
    assert archive(b"two").status == "duplicate"
    assert first.dest.read_bytes() == b"one"


def test_unicode_space_paths(tmp_path):
    cfg = m.MoverConfig(tmp_path / "暂存 文件夹", tmp_path / "中文 归档", stability_wait_sec=0)
    staged(cfg, "第 一节.txt")
    assert m.scan_once(cfg)[0].dest == cfg.inbox_dir / "IS5540" / "第 一节.txt"


@pytest.mark.parametrize("code", ["..", "../escape", "/outside", r"sub\other", "C:bad", "NUL"])
def test_path_traversal_rejected(cfg, code):
    src = staged(cfg)
    assert m.atomic_archive_file(src, cfg.inbox_dir, code).status == "error"
    assert src.is_file() and not cfg.inbox_dir.exists()


def test_symlink_destination(cfg, tmp_path):
    src = staged(cfg)
    cfg.inbox_dir.mkdir()
    outside = tmp_path / "other"
    outside.mkdir()
    (cfg.inbox_dir / "IS5540").symlink_to(outside, target_is_directory=True)
    assert m.atomic_archive_file(src,cfg.inbox_dir,"IS5540").status == "error"
    assert not list(outside.iterdir()) and src.exists()


def test_cli(cfg, tmp_path, capsys):
    path = tmp_path / "config.json"
    args = ["--config", str(path)]
    assert m.main(args + ["--once"]) == 2
    assert m.CONFIG_ERROR in capsys.readouterr().err
    path.write_text("{}")
    assert m.main(args + ["--once"]) == 2
    path.unlink()
    assert m.main(args + ["--set-inbox", str(cfg.inbox_dir)]) == 0
    assert m.load_config(path).inbox_dir == cfg.inbox_dir
    m.save_config(path, cfg)
    staged(cfg)
    assert m.main(args + ["--once"]) == 0
    assert "已归档：IS5540/lesson.txt" in capsys.readouterr().out.replace("\\", "/")
    assert m.main(args + ["--once"]) == 0
    assert "没有新字幕。" in capsys.readouterr().out


def test_permission_error_retries(cfg, monkeypatch, caplog):
    class Stop:
        delays = []
        def wait(self, delay):
            self.delays.append(delay)
        def is_set(self):
            return len(self.delays) == 2
    stop = Stop()
    def scan(config):
        if not stop.delays:
            raise PermissionError("private-file-content")
    monkeypatch.setattr(m, "scan_once", scan)
    m.run_daemon(cfg, stop)
    assert stop.delays == [30, cfg.poll_interval_sec]
    assert "30 秒后重试" in caplog.text and "private-file-content" not in caplog.text


def test_custom_browser_downloads_and_permission_recovery(tmp_path, monkeypatch):
    downloads = tmp_path / "浏览器 下载"
    inbox = tmp_path / "我的字幕"
    config_file = tmp_path / "设置" / "config.json"
    args = ["--config", str(config_file)]
    m.save_config(config_file, m.MoverConfig(tmp_path / "Downloads" / "_echo_inbox_staging",
                                            inbox, clean_vtt_conf=False, stability_wait_sec=0))
    assert m.main(args + ["--set-inbox", str(inbox), "--downloads-dir", str(downloads)]) == 0
    cfg = m.load_config(config_file)
    assert cfg.staging_dir == downloads / "_echo_inbox_staging"
    assert not cfg.clean_vtt_conf
    source = staged(cfg)
    original = source.read_bytes()
    dest = inbox / "IS5540" / source.name
    # A permission denial after the file has downloaded leaves it available for the next pass.
    with monkeypatch.context() as denied:
        def refuse_write(*args, **kwargs):
            raise PermissionError("denied")
        denied.setattr(m.tempfile, "NamedTemporaryFile", refuse_write)
        assert m.main(args + ["--once"]) == 1
    assert source.read_bytes() == original
    assert not dest.exists()
    assert m.main(args + ["--once"]) == 0
    assert dest.read_bytes() == original
    assert not source.exists()
    assert m.main(args + ["--set-inbox", str(tmp_path / "新归档")]) == 0
    assert m.load_config(config_file).staging_dir == cfg.staging_dir
