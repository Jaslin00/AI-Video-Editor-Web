"""Run with python tests/browser_smoke.py after installing Playwright Chromium."""

import os, sys, tempfile, uuid, subprocess, threading
from pathlib import Path
from playwright.sync_api import sync_playwright
from PIL import Image
from werkzeug.serving import make_server

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
with tempfile.TemporaryDirectory() as tmp:
    os.environ["DATA_DIR"] = tmp
    for name in ("DATABASE_URL", "REDIS_URL", "HTTPS"):
        os.environ.pop(name, None)
    from app import app, engine
    from backend.media import FF

    ref = Path(tmp) / "three.mp4"
    pic = Path(tmp) / "still.jpg"
    Image.new("RGB", (320, 210), "#ba5672").save(pic)
    args = [FF, "-v", "error"]
    for color in ["black", "white", "blue"]:
        args += ["-f", "lavfi", "-i", f"color={color}:s=320x240:r=30:d=1.2"]
    subprocess.run(
        args
        + [
            "-f",
            "lavfi",
            "-i",
            "sine=duration=3.6",
            "-filter_complex",
            "[0:v][1:v][2:v]concat=n=3:v=1:a=0[out]",
            "-map",
            "[out]",
            "-map",
            "3:a",
            str(ref),
        ],
        check=True,
    )
    server = make_server("127.0.0.1", 0, app, threaded=True)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
            page = browser.new_page(viewport={"width": 1360, "height": 860})
            failures = []
            page.on("pageerror", lambda e: failures.append(str(e)))
            page.goto("http://127.0.0.1:" + str(server.server_port))
            page.click("#authToggle")
            page.fill("[name=name]", uuid.uuid4().hex[:8])
            page.fill("[name=password]", "localtest")
            page.click("[value=register]")

            def idle():
                page.wait_for_selector("#grid:not([inert])")
                assert not page.is_visible("#toast"), page.inner_text("#toast")

            page.click("#make")
            page.fill("#content input","Studio test")
            page.click("#content form button")
            idle()
            page.set_input_files("[data-upload=ref]", ref)
            idle()
            page.set_input_files("[data-upload=asset]", [pic, ref])
            idle()
            page.click("#auto")
            idle()
            page.wait_for_selector("#details a")
            assert page.locator("#clips button").count() == 3
            page.locator("#clips button").first.click()
            page.fill("[data-clip=text]", "First title")
            page.press("[data-clip=text]", "Tab")
            idle()
            page.click("#right")
            idle()
            page.click("#undo")
            idle()
            page.click("#preview")
            idle()
            page.click("#compare")
            assert page.locator("#screen video").count() == 2
            page.click("#history")
            assert "Versions · 2" in page.inner_text("#content")
            page.click("#close")
            page.set_viewport_size({"width": 390, "height": 844})
            assert page.evaluate("document.documentElement.scrollWidth") == 390
            page.reload()
            page.wait_for_selector("#details a")
            assert page.input_value("[data-clip=text]") == "First title"
            page.click("#home")
            page.click(".rename")
            page.fill("#content input","Summer edit")
            page.click("#content form button")
            page.wait_for_selector(".projectCard h3:text('Summer edit')")
            page.fill("#search","other title")
            assert not page.locator(".projectCard").count()
            page.fill("#search","Summer")
            page.click("#listMode")
            page.click(".projectOpen")
            page.wait_for_selector("#details a")
            page.click("[data-pane=timeline]")
            assert page.locator("#clips button").count()==3
            page.click("#zoomIn")
            assert page.inner_text("#zoomLevel")=="1.5×"
            assert page.input_value("[data-clip=text]")=="First title"
            assert not failures, failures
            browser.close()
    finally:
        server.shutdown()
        engine.dispose()
print("Browser smoke test passed")
