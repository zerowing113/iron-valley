"""Serve the local Bloody Roar 2 PAL disc and the single-stage research player."""
import argparse
import shutil
import zipfile
from functools import partial
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from stage_disc import DISC_NAME, prepare

HERE = Path(__file__).resolve().parent
PACKAGES = HERE / "node_modules/@emulatorjs"
DATA = PACKAGES / "emulatorjs/data"
CORES = ("mednafen_psx_hw",)
CORE_FILES = {f"reports/{core}.json": PACKAGES / ("core-" + core) / "reports" / (core + ".json")
              for core in CORES}
for core in CORES:
    for suffix in ("-wasm.data", "-legacy-wasm.data", "-thread-wasm.data", "-thread-legacy-wasm.data"):
        CORE_FILES[core + suffix] = PACKAGES / ("core-" + core) / (core + suffix)
SCRIPTS = ("emulator.js", "nipplejs.js", "shaders.js", "storage.js", "gamepad.js",
           "GameManager.js", "socket.io.min.js", "compression.js")
MIME = {".js": "text/javascript", ".css": "text/css", ".html": "text/html",
        ".mjs": "text/javascript", ".json": "application/json", ".wasm": "application/wasm", ".svg": "image/svg+xml", ".webp": "image/webp"}
CUE = b'FILE "disc.bin" BINARY\n  TRACK 01 MODE2/2352\n    INDEX 01 00:00:00\n'
class StageServer(ThreadingHTTPServer):
    # Each browser opens several parallel connections for the stage bundle.
    request_queue_size = 64


class Player(BaseHTTPRequestHandler):
    def __init__(self, *args, disc, bundle, **kwargs):
        self.disc = disc
        self.bundle = bundle
        super().__init__(*args, **kwargs)

    def do_HEAD(self):
        self.serve(False)

    def do_GET(self):
        try:
            self.serve(True)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def headers_for(self, mime, length, *, gzip=False):
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(length))
        self.send_header("Cache-Control", "private, no-cache")
        if gzip:
            self.send_header("Content-Encoding", "gzip")
        self.end_headers()

    def serve(self, body):
        route = urlsplit(self.path).path
        blobs = {"/disc/disc.cue": ("text/plain", CUE), "/data/emulator.min.js": ("text/javascript", self.bundle)}
        if route in blobs:
            mime, blob = blobs[route]
            self.headers_for(mime, len(blob))
            if body:
                self.wfile.write(blob)
            return
        routes = {"/": HERE / "index.html", "/iron-alley/": HERE / "index.html", "/iron-valley/": HERE / "index.html",
                  "/player.js": HERE / "player.js", "/player.css": HERE / "player.css",
                  "/firmware/openbios.dat": HERE / "firmware/openbios.bin",
                  "/stage/disc": self.disc, "/stage/opening": HERE / "stage/opening.gz",
                  "/stage/opening.json": HERE / "stage/opening.json",
                  "/art/freight-materials": HERE / "art/textures.bin", "/round.mjs": HERE / "round.mjs",
                  "/stage.mjs": HERE / "stage.mjs", "/materials.mjs": HERE / "materials.mjs",
                  "/art/freight-yard.webp": HERE / "art/freight-yard.webp", "/art/faceoff.webp": HERE / "art/faceoff.webp",
                  "/art/materials.webp": HERE / "art/materials.webp", "/art/palettes": HERE / "art/palettes.gz",
                  "/data/emulator.min.css": DATA / "emulator.css"}
        path = routes.get(route)
        if path is None and route.startswith("/data/"):
            if route.startswith("/data/cores/"):
                path = CORE_FILES.get(route.removeprefix("/data/cores/"))
            else:
                path = (DATA / route.removeprefix("/data/")).resolve()
                if not path.is_relative_to(DATA.resolve()):
                    path = None
        if not path or not path.is_file():
            self.send_error(404)
            return
        self.headers_for(MIME.get(path.suffix, "application/octet-stream"), path.stat().st_size, gzip=path.suffix == ".gz")
        if body:
            with path.open("rb") as source:
                shutil.copyfileobj(source, self.wfile, length=256 * 1024)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8072)
    parser.add_argument("--disc", type=Path, default=HERE / (DISC_NAME + ".zip"))
    args = parser.parse_args()
    for core in CORES:
        if not (PACKAGES / ("core-" + core) / (core + "-wasm.data")).is_file():
            parser.exit(1, "Install the web player dependencies with npm ci in this directory.\n")
    try:
        disc = prepare(args.disc, HERE / ".scratch/bloody-roar-web")
    except (OSError, ValueError, KeyError, zipfile.BadZipFile) as exc:
        parser.exit(1, f"Could not read the European Bloody Roar 2 disc: {exc}\n")
    bundle = b"\n;\n".join((DATA / "src" / name).read_bytes() for name in SCRIPTS)
    # Emscripten registers postMainLoop when constructing its runtime.
    # Observe each native iteration, including frames between browser repaints.
    marker = b"noInitialRun: true,"
    if bundle.count(marker) != 1:
        raise RuntimeError("Unsupported EmulatorJS runtime adapter")
    bundle = bundle.replace(marker, marker + b"postMainLoop: () => window.ironAfterFrame?.(),")
    with StageServer((args.host, args.port), partial(Player, disc=disc, bundle=bundle)) as server:
        print(f"Iron Valley is ready at http://{args.host}:{args.port}/iron-valley/", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    main()
