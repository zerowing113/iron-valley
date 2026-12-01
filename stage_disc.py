"""Build the sparse disc used by the captured round from SLES-01722."""
import gzip
import os
import struct
import tempfile
import zipfile
from pathlib import Path

SECTOR = 2352
DISC_NAME = "Bloody Roar 2 - Bringer of the New Age (Europe)"
DISC_BYTES = 553651392
DISC_CRC = 0x800C29E7
# ISO volume/root, the arena's interleaved XA stream, SYSTEM.CNF and the boot EXE.
RANGES = ((0, 23), (76601, 119281), (216333, 216656))


def prepare(archive, cache):
    cache.mkdir(parents=True, exist_ok=True)
    output = cache / "stage-disc-v1.gz"
    with zipfile.ZipFile(archive) as source:
        track = source.getinfo(DISC_NAME + ".bin")
        if (track.CRC, track.file_size) != (DISC_CRC, DISC_BYTES):
            raise ValueError("Expected European disc SLES-01722.")
        if output.is_file():
            return output
        with tempfile.NamedTemporaryFile(dir=cache, delete=False) as tmp:
            pending = Path(tmp.name)
        try:
            with source.open(track) as raw, gzip.open(pending, "wb", compresslevel=3) as packed:
                packed.write(b"IA01" + struct.pack("<I", len(RANGES)))
                for start, end in RANGES:
                    raw.seek(start * SECTOR)
                    packed.write(struct.pack("<II", start * SECTOR, (end-start) * SECTOR))
                    for _ in range(start, end):
                        data = raw.read(SECTOR)
                        if len(data) != SECTOR:
                            raise ValueError("Incomplete CD sector")
                        # Keep all sector headers. The native CD filter plays file 1/channel 6.
                        if start == 76601 and data[18] & 4 and data[17] != 6:
                            data = data[:24] + bytes(SECTOR - 24)
                        packed.write(data)
            os.replace(pending, output)
        finally:
            pending.unlink(missing_ok=True)
    return output
