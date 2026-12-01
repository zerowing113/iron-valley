"""Bake the Iron Valley atlas into the native 4-bit pages for the reference core."""

import gzip
import json
import struct
from pathlib import Path

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
ART = HERE / "art"


def pack_color(rgb):
    channels = np.clip(np.rint(np.asarray(rgb) * 31 / 255), 0, 31).astype(np.uint16)
    return channels[..., 0] | channels[..., 1] << 5 | channels[..., 2] << 10


def paint_palette(video, original, slot, indices, colors):
    y, x = int(slot) >> 6, (int(slot) & 63) * 16
    for index in np.unique(indices):
        source = int(original[y, x + index])
        if source == 0:
            continue
        color = max(1, int(pack_color(np.median(colors[indices == index], axis=0))))
        video[y, x + index] = (source & 0x8000) | color


def bake():
    state = gzip.decompress((HERE / "stage/opening.gz").read_bytes())
    offset = json.loads((HERE / "stage/opening.json").read_text())["vram"]
    original = np.frombuffer(state, "<u2", 524288, offset=offset).reshape(512, 1024)
    video = original.copy()
    slots = np.frombuffer(
        gzip.decompress((ART / "palettes.gz").read_bytes()), "<u2"
    ).reshape(768, 768)
    atlas = np.asarray(
        Image.open(ART / "materials.webp")
        .convert("RGB")
        .resize((768, 768), Image.Resampling.LANCZOS)
    )
    # Each slot selects one 16-colour PSX palette. Gather shared islands first.
    samples = {}
    for tile, page in [(0, 8), (1, 9), (2, 10), (3, 11), (4, 12), (5, 13), (7, 28)]:
        x, y = page % 16 * 64, page // 16 * 256
        words = original[y : y + 256, x : x + 64]
        indices = np.stack(
            [(words >> (4 * i)) & 15 for i in range(4)], axis=-1
        ).reshape(256, 256)
        tx, ty = tile % 3 * 256, tile // 3 * 256
        ids, rgb = (
            slots[ty : ty + 256, tx : tx + 256],
            atlas[ty : ty + 256, tx : tx + 256],
        )
        for slot in np.unique(ids):
            column = int(slot) & 63
            if (
                not slot
                or (page == 28 and column not in (16, 17, 18))
                or (page != 28 and column > 5)
            ):
                continue
            mask = ids == slot
            samples.setdefault(int(slot), []).append((indices[mask], rgb[mask]))
    # Rook's shin wraps have an exclusive palette on fighter page 12.
    cuff = atlas[320:384, 256:320].astype(float) / 255
    yy, xx = np.mgrid[64:128, 0:64]
    fold = np.clip((((yy + xx * 0.29) / 9) % 1 - 0.03) / 0.15, 0, 1)
    light = (0.49 + (cuff @ np.array([0.25, 0.55, 0.2])) * 0.58) * (0.75 + 0.25 * fold)
    linen = np.clip(light[..., None] * np.array([0.86, 0.80, 0.69]) * 255, 0, 255)
    words = original[64:128, 768:784]
    ids = np.stack([(words >> (4 * i)) & 15 for i in range(4)], axis=-1).reshape(64, 64)
    samples[0x7A84] = [(ids.ravel(), linen.reshape(-1, 3))]
    for slot, groups in samples.items():
        paint_palette(
            video,
            original,
            slot,
            np.concatenate([g[0] for g in groups]),
            np.concatenate([g[1] for g in groups]),
        )

    # All five native depth bands share the same steel deck texels, with
    # progressively colder/dimmer palettes as they recede into the yard.
    floor = Image.fromarray(atlas[512:576, 320:384]).quantize(15)
    floor_rgb = np.array(floor.getpalette()[:45]).reshape(15, 3)

    def swatch(u, v, indices):
        blocks = indices.astype(np.uint16).reshape(indices.shape[0], -1, 4)
        video[
            256 + v : 256 + v + indices.shape[0],
            768 + u // 4 : 768 + (u + indices.shape[1]) // 4,
        ] = np.bitwise_or.reduce(
            blocks << np.array([0, 4, 8, 12], dtype=np.uint16), axis=2
        )

    swatch(64, 0, np.array(floor) + 1)
    for i, slot in enumerate((0x7810, 0x7850, 0x78D0, 0x7910, 0x7950)):
        video[slot >> 6, 257:272] = np.maximum(
            1, pack_color(floor_rgb * (1 - i * 0.055))
        )
    yard = (
        Image.open(ART / "freight-yard.webp")
        .convert("RGB")
        .resize((128, 256), Image.Resampling.LANCZOS)
    )
    for slot, u, v, box in [
        (0x7954, 128, 64, (0, 0, 128, 64)),
        (0x7994, 128, 128, (0, 64, 128, 128)),
        (0x79D4, 128, 192, (0, 128, 128, 192)),
        (0x7A14, 64, 192, (0, 192, 64, 256)),
        (0x7A54, 0, 128, (64, 128, 128, 256)),
    ]:
        image = yard.crop(box).quantize(15)
        swatch(u, v, np.asarray(image) + 1)
        color = np.array(image.getpalette()[:45]).reshape(15, 3)
        video[slot >> 6, 321:336] = np.maximum(1, pack_color(color))

    for slot, tint in [
        (0x7A9A, (255, 167, 71)),
        (0x7958, (255, 178, 79)),
        (0x785A, (157, 217, 255)),
    ]:
        y, x = slot >> 6, (slot & 63) * 16
        for i, native in enumerate(original[y, x : x + 16]):
            if native:
                intensity = (
                    max((int(native) >> shift) & 31 for shift in (0, 5, 10)) / 31
                )
                color = (
                    np.array(tint) * intensity + (255 - np.array(tint)) * intensity**9
                )
                video[y, x + i] = (native & 0x8000) | max(1, int(pack_color(color)))
    delta = (video ^ original).ravel()
    changed = np.flatnonzero(delta)
    with (ART / "textures.bin").open("wb") as dest:
        for group in np.split(changed, np.flatnonzero(np.diff(changed) > 4) + 1):
            start, end = int(group[0]), int(group[-1]) + 1
            dest.write(struct.pack("<IH", start, end - start))
            dest.write(delta[start:end].astype("<u2").tobytes())


if __name__ == "__main__":
    bake()
