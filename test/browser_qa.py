"""Playwright QA against only the staged files, no HTTP server or live requests.
Usage: python test/browser_qa.py /path/to/chromium /tmp/qa
"""
import json
import mimetypes
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit
from zipfile import ZipFile

from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "tools"))
import stage_game

out = Path(sys.argv[2])
out.mkdir(exist_ok=True, parents=True)
with TemporaryDirectory() as work:
    bundle = Path(work) / "preview.zip"
    stage_game.build(bundle)
    with ZipFile(bundle) as web:
        files = {p: web.read(p) for p in web.namelist()}
files["docs/mascot-sheet.html"] = (root / "docs/mascot-sheet.html").read_bytes()
errors = []
report = {}
origin = "https://game.test/"


def serve(route):
    req = route.request
    key = urlsplit(req.url).path.lstrip("/") or "index.html"
    if req.url.startswith(origin) and req.method == "GET" and key in files:
        route.fulfill(body=files[key], content_type=mimetypes.guess_type(key)[0] + ";charset=UTF-8")
    else:
        errors.append("Unexpected resource " + key)
        route.abort()


def lum(rgb):
    def linear(c):
        v = int(c, 16) / 255
        return v / 12.92 if v <= .04045 else ((v + .055) / 1.055) ** 2.4
    return sum(w * linear(rgb[i:i+2]) for w, i in zip((.2126, .7152, .0722), (0, 2, 4)))


def shot(name):
    page.screenshot(path=out / (name + ".png"))


with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=sys.argv[1], headless=True)
    report["chromium"] = b.version
    for width, height in ((390, 844), (320, 568), (844, 390)):
        page = b.new_page(viewport={"width":width,"height":height}, reduced_motion="reduce")
        page.set_default_timeout(3500)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.route("**/*", serve)
        page.goto(origin + "?ab=60")
        page.wait_for_load_state("networkidle")
        assert page.evaluate("typeof window.__MERGE_GAME__") == "undefined"
        assert page.evaluate("Array.from(document.querySelectorAll('.modal')).every(e=> e.role==='dialog' && !!document.getElementById(e.getAttribute('aria-labelledby')))")
        shot("board-" + str(width))
        bounds = page.locator("#game").bounding_box()
        sizes = page.locator("button:visible").evaluate_all("items=>items.map(b=>Math.min(b.offsetWidth,b.offsetHeight))")
        report[width] = {"canvas":bounds, "buttons":len(sizes),"shortest":min(sizes)}
        assert min(sizes) >= 44 and bounds["height"] >= 300
        page.locator("#game").click()
        page.locator("#btnDaily").click()
        assert page.evaluate("document.activeElement.id") == "btnDailyClaim"
        page.keyboard.press("Shift+Tab")
        assert page.evaluate("document.activeElement.id") == "btnDailyClose"
        page.keyboard.press("Tab")
        assert page.evaluate("document.activeElement.id") == "btnDailyClaim"
        report[width]["animations"] = page.evaluate("document.getAnimations().length")
        assert report[width]["animations"] == 0
        if width == 390:
            shot("daily")
        page.keyboard.press("Escape")
        assert page.evaluate("document.activeElement.id") == "btnDaily"
        page.keyboard.press("Escape")
        assert page.evaluate("document.activeElement.id") == "btnExitCancel"
        page.locator("#btnExitCancel").click()
        page.locator("#btnTheme").click()
        page.locator("#btnExitAsk").click()
        page.locator("#btnExitConfirm").click()
        assert page.locator(".modal:visible").count() == 0
        if width == 390:
            page.on("dialog",lambda d:d.accept() if "모의 구매" in d.message else d.dismiss())
            for title, key in (("네온 나이트", "neon"), ("첫눈 마을", "snow"), ("페이퍼 아트", "paper-craft")):
                page.locator("#btnTheme").click()
                page.locator("#themeList button").filter(has_text=title).click()
                page.wait_for_selector("#mdTheme", state="hidden")
                page.wait_for_function("k=>localStorage.getItem('buildingMergeToss.theme')===k", arg=key)
                page.wait_for_timeout(250)
                # Actual pointer input, never use a debug handle to populate the board.
                for x in (80, 100, 220, 260):
                    page.locator("#game").click(position={"x":x,"y":160})
                    page.wait_for_timeout(430)
                page.wait_for_timeout(500)
                shot(key)
            assert page.evaluate("localStorage.getItem('buildingMergeToss.theme.demo.snow')") == "1"
            page.set_viewport_size({"width":900, "height":510})
            page.goto(origin + "docs/mascot-sheet.html")
            shot("mascot-sheet")
        page.close()
    b.close()
assert not errors, errors
report["contrast"] = {}
for fg, bg in [("594431","fffaf0"), ("ffffff","a23816"), ("492e0c","ffe19b"), ("ffffff","922f23")]:
    light, dark = sorted((lum(fg),lum(bg)), reverse=True)
    value = (light + .05)/(dark + .05)
    assert value >= 4.5
    report["contrast"][fg+"/"+bg] = round(value, 2)
outcomes = json.dumps(report, ensure_ascii=False, indent=2)
(out / "browser-check.json").write_text(outcomes+"\n", encoding="utf-8")
print(outcomes)
