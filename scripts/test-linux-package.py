"""Smoke-test the installed layout, browser handoff, and shutdown of a Linux package."""

import http.cookiejar
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import time
import urllib.request


def wait_for_browser(capture: Path, process: subprocess.Popen) -> str:
    until = time.monotonic() + 20
    while time.monotonic() < until:
        if capture.is_file():
            launch_url = capture.read_text().strip()
            if launch_url:
                return launch_url
        if process.poll() is not None:
            output, _ = process.communicate()
            raise RuntimeError(f"The launcher exited with {process.returncode}: {output}")
        time.sleep(0.1)
    raise RuntimeError("The launcher did not hand off a URL to the browser.")


def smoke_test(executable: Path, scratch: Path) -> None:
    browser = scratch / "xdg-open"
    browser.write_text('#!/bin/sh\nprintf "%s\\n" "$1" > "$CSO_BROWSER_CAPTURE"\n')
    browser.chmod(0o755)

    capture = scratch / "browser-url"
    store = scratch / "store"
    projects = scratch / "projects"
    demo = projects / "demo"
    demo.mkdir(parents=True)
    (demo / "11111111-2222-4333-8444-555555555555.jsonl").write_text(
        '{"type":"user","message":{"role":"user","content":"Demo prompt"}}\n'
    )
    environment = {
        **os.environ,
        "PATH": str(scratch) + os.pathsep + os.environ["PATH"],
        "CSO_BROWSER_CAPTURE": str(capture),
        "CSO_PROJECTS_DIR": str(projects),
        "CSO_STORE_DIR": str(store),
    }
    server = subprocess.Popen(
        [str(executable), "--serve", "--port", "0"],
        env=environment,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    try:
        launch_url = wait_for_browser(capture, server)
        assert launch_url.startswith("http://127.0.0.1:")
        assert "?token=" in launch_url

        opener = urllib.request.build_opener(
            urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar())
        )
        with opener.open(launch_url, timeout=5) as response:
            base_address = response.geturl()
            assert "?token=" not in base_address
            assert b"Claude Session Organiser" in response.read()
        with opener.open(base_address + "js/00-host.js", timeout=5) as response:
            assert b"kind:'web'" in response.read()

        settings = json.loads((store / "organiser.json").read_text())
        assert settings["roots"] == [str(demo)]

        duplicate = subprocess.run(
            [str(executable), "--serve", "--port", "0", "--no-browser"],
            env=environment,
            capture_output=True,
            timeout=5,
        )
        assert duplicate.returncode != 0, "A second launcher opened the same store."

        server.send_signal(signal.SIGINT)
        log, _ = server.communicate(timeout=15)
        assert server.returncode == 0, log
    finally:
        if server.poll() is None:
            server.terminate()
            try:
                server.communicate(timeout=10)
            except subprocess.TimeoutExpired:
                server.kill()
                server.communicate()
    print("Linux package passed browser handoff, board load, store lock, and Ctrl+C shutdown.")


if __name__ == "__main__":
    package = Path(sys.argv[1]).resolve(strict=True)
    with tempfile.TemporaryDirectory(prefix="cso-package-test-") as directory:
        scratch = Path(directory)
        installed = scratch / "installed"
        installed.mkdir()
        if package.name.endswith(".deb"):
            subprocess.run(["dpkg-deb", "--extract", str(package), str(installed)], check=True)
            executable = installed / "usr/bin/session-organiser"
        elif package.name.endswith(".rpm"):
            payload = subprocess.check_output(["rpm2cpio", str(package)])
            subprocess.run(["cpio", "--extract", "--make-directories", "--quiet",
                            "--no-absolute-filenames"], input=payload, cwd=installed, check=True)
            executable = installed / "usr/bin/session-organiser"
        elif package.name.endswith(".tar.gz"):
            subprocess.run(["tar", "-xzf", str(package), "-C", str(installed)], check=True)
            executable = installed / package.name.removesuffix(".tar.gz") / "session-organiser"
        else:
            raise ValueError(f"Unknown package type: {package.name}")
        smoke_test(executable, scratch)
