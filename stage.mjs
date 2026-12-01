const sector = 2352;
const discBytes = 553651392;
const timer = 0x94;
const fighters = [0xe8, 0x1f0];
const damage = 0xac;
const capacity = 0xb0;
export const build = 'sles01722-forest-v3';

async function bytes(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('Could not load ' + url);
  return new Uint8Array(await response.arrayBuffer());
}

function segments(pack) {
  const view = new DataView(pack.buffer, pack.byteOffset, pack.byteLength);
  if (view.getUint32(0) !== 0x49413031) throw new Error('Incorrect stage disc');
  const regions = [];
  let offset = 8;
  for (let i = 0; i < view.getUint32(4, true); i++) {
    const start = view.getUint32(offset, true),
      size = view.getUint32(offset + 4, true);
    offset += 8;
    if (offset + size > pack.length || start + size > discBytes)
      throw new Error('Incomplete stage disc');
    regions.push({ start, data: pack.subarray(offset, offset + size) });
    offset += size;
  }
  return regions;
}

export async function loadStage() {
  const [pack, state, map, texture, bios] = await Promise.all([
    bytes('/stage/disc'),
    bytes('/stage/opening'),
    fetch('/stage/opening.json').then((r) => r.json()),
    bytes('/art/freight-materials'),
    bytes('/firmware/openbios.dat'),
  ]);
  if (texture.byteLength < 6) throw new Error('The freight platform material pack is empty.');
  const regions = segments(pack);
  const exeRegion = regions.find((r) => r.start === 216333 * sector);
  for (const [position, length] of map.exeRestore) {
    let i = position;
    while (i < position + length) {
      const raw = sector + Math.floor(i / 2048) * sector + 24 + (i % 2048);
      const n = Math.min(2048 - (i % 2048), position + length - i);
      state.set(exeRegion.data.subarray(raw, raw + n), map.ram + map.exeRamOffset + i - 2048);
      i += n;
    }
  }
  if (globalThis.crypto?.subtle) {
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', state));
    if (Array.from(hash, (x) => x.toString(16).padStart(2, '0')).join('') !== map.checkpointSha256)
      throw new Error('Disc and opening checkpoint do not match.');
  }
  const video = state.slice(map.vram, map.vram + 1048576);
  const edits = new DataView(texture.buffer, texture.byteOffset, texture.byteLength);
  for (let i = 0; i < texture.length;) {
    const start = edits.getUint32(i, true) * 2,
      length = edits.getUint16(i + 4, true) * 2;
    i += 6;
    if (start + length > video.length || i + length > texture.length)
      throw new Error('Invalid freight platform material pack.');
    for (let j = 0; j < length; j++) video[start + j] ^= texture[i + j];
    i += length;
  }
  return {
    video: video.buffer,
    mount(fs) {
      fs.writeFile('/scph5502.bin', bios);
      fs.writeFile('/disc.bin', new Uint8Array());
      const node = fs.lookupPath('/disc.bin').node;
      node.usedBytes = discBytes;
      node.stream_ops = {
        ...node.stream_ops,
        read(_stream, target, offset, length, position) {
          const n = Math.min(length, Math.max(0, discBytes - position));
          const slice = target.subarray(offset, offset + n);
          slice.fill(0);
          for (const r of regions) {
            const from = Math.max(r.start, position),
              to = Math.min(r.start + r.data.length, position + n);
            if (to > from)
              slice.set(r.data.subarray(from - r.start, to - r.start), from - position);
          }
          return n;
        },
      };
    },
    opening(modern, seed) {
      const copy = state.slice(),
        view = new DataView(copy.buffer);
      // Difficulty 7 in the PAL game's one-based Options menu.
      const difficulty = 6;
      copy[map.ram + 0x1c1207] = difficulty;
      // The checkpoint is past stage setup. Recompute its cached value using
      // the game's difficulty-by-stage table (the routine at 0x80159d78).
      const stageIndex = view.getUint16(map.scratch + 0xa4, true);
      const level = copy[map.ram + 0x1b3f88 + difficulty * 16 + stageIndex];
      view.setUint16(map.scratch + 0xa0, level * 16, true);
      // Native CPU setup copies this level into Long's controller at +8.
      // Its decision routine (0x80181ff8) reads the original random table
      // through the byte cursor at +4, independently of the library rand().
      const longController = map.ram + 0x1f5704;
      view.setUint16(longController + 8, level * 16, true);
      copy[longController + 4] += Math.imul(seed - 1, 97);
      // Preserve the captured library RNG for pair 1.
      const rng = map.ram + 0x1f68e0;
      view.setUint32(
        rng,
        (view.getUint32(rng, true) + Math.imul(seed - 1, 0x9e3779b9)) >>> 0,
        true,
      );
      if (modern) copy.set(video, map.vram);
      return copy;
    },
  };
}

// Locate the live PSX scratchpad without depending on a particular Wasm heap address.
// The native ordering-table pointers, fighter IDs and capacities distinguish this round.
export function scratchCandidates(heap) {
  const words = new Uint32Array(heap.buffer, 0, Math.floor(heap.byteLength / 4));
  const candidates = [];
  for (let i = words.indexOf(0x801beff0); i !== -1; i = words.indexOf(0x801beff0, i + 1)) {
    const p = i * 4 - 0xe8 - 0x18;
    if (p < 0 || p + 1024 > heap.length) continue;
    const view = new DataView(heap.buffer, p, 1024);
    if (view.getUint32(0, true) !== 2056 || heap[p + 0x1f3] !== 2) continue;
    if (fighters.every((k) => view.getUint16(k + capacity, true) === 150)) candidates.push(p);
  }
  return candidates;
}

export function readFight(heap, pointer) {
  const view = new DataView(heap.buffer, pointer, 1024);
  const hp = fighters.map((k) => {
    const lost = view.getInt16(k + damage, true),
      max = view.getUint16(k + capacity, true);
    return lost < 0 ? 0 : Math.max(0, max - lost);
  });
  return { yugo: hp[0], long: hp[1], maximum: 150, ticks: view.getInt16(timer, true) };
}
