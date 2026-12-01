"""Exercise a native round and replay it with the other artwork in mobile Chrome."""
import argparse
import io
import json
from pathlib import Path

from playwright.sync_api import sync_playwright


# Sample controller edges at native frame boundaries so the input schedule is
# identical on slow hosts, fast hosts and every seed in the blind screen.
DRIVER = """({idle, hold, recovery}) => {
  const afterFrame = window.ironAfterFrame;
  let attempt = 0, inFight = false, edge = 0;
  window.ironAfterFrame = () => {
    afterFrame();
    if (ironAlley.status !== 'fight') { inFight = false; return; }
    if (!inFight) { attempt++; inFight = true; }
    const frame = ironAlley.trial.frame;
    if (frame === 10 || frame === 210) {
      EJS_emulator.gameManager.toggleMainLoop(0);
      window.frozenAt = [attempt, frame];
    }
    if (idle || attempt > 1) return;
    if (recovery) {
      while (edge < recovery.length && recovery[edge][0] === frame + 1) {
        const [, key, down] = recovery[edge++];
        ironAlley.input(key, down);
      }
      return;
    }
    if (hold) { ironAlley.input(7, true); return; }
    if (frame < 24) return;
    ironAlley.input(7, frame % 130 < 80);
    ironAlley.input(1, frame % 19 < 8);
    ironAlley.input(0, frame % 31 < 7);
    ironAlley.input(8, frame % 160 < 6);
  };
}"""


def frozen(page, attempt, frame):
    try:
        page.wait_for_function(
            "pair => JSON.stringify(window.frozenAt) === JSON.stringify(pair)",
            arg=[attempt, frame], timeout=90000)
    except Exception as error:
        state = page.evaluate("({phase:ironAlley.status,trial:ironAlley.trial,frozen:window.frozenAt,message:document.querySelector('#status').innerText})")
        raise RuntimeError(f"Could not reach attempt {attempt}, frame {frame}: {state}") from error


def resume(page):
    page.evaluate("EJS_emulator.gameManager.toggleMainLoop(1)")


def compare_images(frames, output):
    from PIL import Image, ImageDraw
    views = [Image.open(io.BytesIO(raw)).convert("RGB") for raw in frames]
    width, height = views[0].size
    pair = Image.new("RGB", (width * 2, height + 28), "#171a20")
    pen = ImageDraw.Draw(pair)
    for index, (view, label) in enumerate(zip(views, ("Iron Valley", "Disc reference"))):
        pair.paste(view, (index * width, 28))
        pen.text((index * width + 8, 7), f"{label}  |  frame 210", fill="white")
    output.parent.mkdir(parents=True, exist_ok=True)
    pair.save(output)


def verify(url, seed, idle, hold, recovery, output):
    fixture = None
    if recovery:
        fixture = json.loads((Path(__file__).parent / "stage/recovery.json").read_text())
        seed = fixture["seed"]
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--enable-unsafe-swiftshader"])
        page = browser.new_page(viewport={"width": 880, "height": 520}, has_touch=True, is_mobile=True)
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(f"{url.rstrip('/')}/?seed={seed}")
        assert "Iron Valley" in page.title(), page.title()
        page.wait_for_function("typeof window.ironAfterFrame === 'function'")
        page.evaluate(DRIVER, {"idle": idle, "hold": hold, "recovery": fixture["inputs"] if fixture else None})
        page.locator("#play").tap()
        frames = []
        for attempt in (1, 2):
            frozen(page, attempt, 10)
            if attempt == 1 and not idle and not hold and not recovery:
                # Down and up both arrive between two native samples.
                page.keyboard.press("s")
                page.locator('[data-input="0"]').tap()
            resume(page)
            frozen(page, attempt, 210)
            if recovery and attempt == 1:
                assert page.locator("#instruments").is_visible()
                assert page.locator("#seconds").inner_text() == "55"
                assert page.locator("#mara-hp").inner_text() == "150"
                assert page.locator("#rook-hp").inner_text() == "111"
                assert page.locator("#mara-form").evaluate("el => el.classList.contains('active')")
            if output:
                frames.append(page.locator("#stage").screenshot())
            resume(page)
            page.wait_for_function("ironAlley.status === 'result'", timeout=180000)
            if attempt == 1:
                record = page.evaluate("ironAlley.recording()")
                if fixture:
                    for field in ("seed", "build", "inputs", "healthChanges", "effects", "result"):
                        assert record[field] == fixture[field], field
                elif idle:
                    assert not record["inputs"] and record["result"]["reward"] == 0
                elif hold:
                    assert len(record["inputs"]) == 1 and record["inputs"][0][1:] == [7, 1]
                else:
                    for button in (0, 1):
                        assert [11, button, 1] in record["inputs"]
                        assert [12, button, 0] in record["inputs"]
                page.locator("#compare").tap()
        assert page.evaluate("ironAlley.trial.result") == record["result"]
        assert page.locator("#verification").inner_text() == "Replay matched the original attempt."
        assert not errors, errors
        if output:
            compare_images(frames, output)
        print(json.dumps({"seed": seed, "idle": idle, "hold": hold, "result": record["result"],
                          "healthChanges": len(record["healthChanges"]), "contactTransitions": len(record["effects"]),
                          "renderer": record["renderer"], "matched": True}), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8072/iron-valley/")
    parser.add_argument("--seed", type=int, default=1)
    controls = parser.add_mutually_exclusive_group()
    controls.add_argument("--idle", action="store_true")
    controls.add_argument("--hold", action="store_true", help="Hold right for the full round.")
    controls.add_argument("--recovery", action="store_true", help="Replay the recorded seed-1 recovery win.")
    parser.add_argument("--image", type=Path, help="Save a labelled pair from the same native frame.")
    args = parser.parse_args()
    verify(args.url, args.seed, args.idle, args.hold, args.recovery, args.image)
