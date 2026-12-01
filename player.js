import { build, loadStage, readFight, scratchCandidates } from './stage.mjs';
import { contactEffects, materialLayer, trackScene } from './materials.mjs';
import { roundResult } from './round.mjs';

const $ = (id) => document.getElementById(id);
const game = () => window.EJS_emulator;
const quality = $('quality'),
  statusLine = $('status'),
  play = $('play');
const allowed = new Set([0, 1, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
const query = new URLSearchParams(location.search);
const value = Number(query.get('seed') ?? 1);
const seed = Number.isSafeInteger(value) && value > 0 && value <= 0xffffffff ? value : 1;
let stage,
  manager,
  pointer,
  phase = 'brief',
  running = false;
let candidates = [],
  frame = 0,
  lastFrame = -1;
const readScene = trackScene();
const beastMeters = [0, 0, 0, 0];
let layer, aspect, combatHash, lastEffects;
let lastClock,
  record,
  prior,
  replay = null,
  replayIndex = 0,
  acted = false;
let stateToLoad,
  openAttempts = 0;
const edges = new Map(),
  applied = new Set();

function input(key, value) {
  if (!running || replay || !allowed.has(key)) return;
  const queue = edges.get(key) ?? [];
  const down = Boolean(value);
  if ((queue.length ? queue[queue.length - 1] : applied.has(key)) === down) return;
  queue.push(down);
  edges.set(key, queue);
}
function setNative(key, down) {
  manager.functions.simulateInput(0, key, down ? 1 : 0);
  if (down) {
    applied.add(key);
    acted = true;
  } else applied.delete(key);
}
function clearInputs() {
  edges.clear();
  for (const key of [...applied]) setNative(key, false);
}
function begin(source) {
  clearInputs();
  replay = source;
  replayIndex = 0;
  running = false;
  acted = false;
  frame = 0;
  const modern = quality.value === 'modern';
  record = {
    build,
    seed,
    graphics: quality.value,
    artwork: modern ? 'iron-valley-freight-v1' : 'original-disc',
    renderer: modern ? 'baked' : 'original',
    inputs: [],
    effects: [],
    healthChanges: [],
    result: null,
  };
  stateToLoad = stage.opening(modern, seed);
  $('materials').hidden = true;
  $('instruments').hidden = true;
  combatHash = 2166136261;
  lastEffects = 0;
  $('result').hidden = true;
  $('launch').hidden = false;
  play.disabled = true;
  quality.disabled = true;
  play.textContent = 'Opening round…';
  phase = pointer === undefined ? 'calibrate' : 'restore';
  openAttempts = 0;
  candidates = [];
  manager.loadState(stateToLoad);
  manager.toggleMainLoop(1);
}
// Mobile browsers may reclaim the second GL context while the native core
// keeps running. Switch the presentation in place and preserve the trial.
$('materials').addEventListener('webglcontextlost', () => {
  layer = null;
  $('materials').hidden = true;
  $('instruments').classList.add('baked');
  if (phase === 'fight' && record.renderer === 'webgl2') {
    record.rendererChanges = [[frame, 'webgl2', 'baked']];
    record.renderer = 'baked';
  }
});
function fitInstruments() {
  if (!aspect) return;
  const rect = $('stage').getBoundingClientRect();
  const width = Math.min(rect.width, rect.height * aspect);
  for (const surface of [$('instruments'), $('materials')]) {
    surface.style.width = width + 'px';
    surface.style.height = width / aspect + 'px';
  }
}
new ResizeObserver(fitInstruments).observe($('stage'));
function updateInstruments(state) {
  for (const [key, life] of [
    ['mara', state.yugo],
    ['rook', state.long],
  ]) {
    const label = $(key + '-hp');
    if (label.textContent !== String(life)) {
      label.textContent = String(life);
      $(key + '-life').style.transform = 'scaleX(' + life / state.maximum + ')';
    }
  }
  const seconds = String(Math.floor(Math.max(0, state.ticks) / 50)).padStart(2, '0');
  if ($('seconds').textContent !== seconds) $('seconds').textContent = seconds;
}
function startRound() {
  phase = 'fight';
  running = true;
  frame = 0;
  lastFrame = manager.functions.getFrameNum();
  lastClock = readFight(game().Module.HEAPU8, pointer);
  aspect = manager.getVideoDimensions('aspect');
  fitInstruments();
  $('materials').hidden = quality.value !== 'modern' || !layer;
  $('instruments').hidden = quality.value !== 'modern';
  $('instruments').classList.toggle('baked', !layer);
  updateInstruments(lastClock);
  $('launch').hidden = true;
  $('result').hidden = true;
}
function finish(outcome) {
  record.result = {
    ...outcome,
    frame,
    yugo: lastClock.yugo,
    long: lastClock.long,
    combatHash: combatHash >>> 0,
  };
  phase = 'result';
  running = false;
  clearInputs();
  manager.toggleMainLoop(0);
  const verified =
    replay &&
    JSON.stringify(record.result) === JSON.stringify(replay.result) &&
    JSON.stringify(record.healthChanges) === JSON.stringify(replay.healthChanges) &&
    JSON.stringify(record.effects) === JSON.stringify(replay.effects);
  $('verdict').textContent =
    outcome.outcome === 'Win' ? 'You win' : outcome.outcome === 'Tie' ? 'Draw' : 'Rook wins';
  $('score').textContent = outcome.reason + ' · Research score ' + outcome.reward.toFixed(2);
  $('lives').textContent = 'Mara ' + lastClock.yugo + '/150 · Rook ' + lastClock.long + '/150';
  $('verification').textContent = replay
    ? verified
      ? 'Replay matched the original attempt.'
      : 'Replay diverged from the original attempt.'
    : '';
  if (!replay) prior = structuredClone(record);
  $('result').hidden = false;
  quality.disabled = false;
  $('compare').textContent =
    quality.value === 'modern' ? 'Replay disc reference' : 'Replay Iron Valley';
}
const startupErrors = new MutationObserver(() => {
  const error = $('game').querySelector('.ejs_error_text');
  if (error) fail(error.textContent || 'The PlayStation core could not start.');
});
function fail(message) {
  startupErrors.disconnect();
  phase = 'error';
  running = false;
  manager?.toggleMainLoop(0);
  $('launch').hidden = false;
  statusLine.textContent = message;
  play.disabled = false;
  play.textContent = 'Reload';
}
window.ironAfterFrame = () => {
  if (!manager) return;
  const heap = game().Module.HEAPU8;
  if (phase === 'calibrate') {
    openAttempts++;
    if (openAttempts > 240) {
      fail('The opening could not be verified.');
      return;
    }
    if (!candidates.length) {
      if (openAttempts % 4 !== 0) return;
      candidates = scratchCandidates(heap).map((p) => ({ p, t: readFight(heap, p).ticks }));
    } else {
      const live = candidates.find(({ p, t }) => {
        const now = readFight(heap, p).ticks;
        return now < t && now >= t - 12;
      });
      if (live) {
        pointer = live.p;
        phase = 'restore';
        manager.loadState(stateToLoad);
        openAttempts = 0;
      } else if (openAttempts % 12 === 0) {
        // The asynchronous core restore may initially leave only checkpoint
        // copies in the heap. Probe again once the live scratchpad appears.
        candidates = [];
      }
    }
    return;
  }
  if (phase === 'restore') {
    const now = readFight(heap, pointer);
    if (now.ticks === 3000 && now.yugo === 150 && now.long === 150) {
      startRound();
      return;
    }
    if (++openAttempts > 120) fail('The round could not return to its opening frame.');
    return;
  }
  if (phase !== 'fight') return;
  const native = manager.functions.getFrameNum();
  if (native === lastFrame) return;
  lastFrame = native;
  frame++;
  const now = readFight(heap, pointer);
  // Hash both native fighter structures on every frame, including move and contact flags.
  for (let i = pointer + 232; i < pointer + 760; i++)
    combatHash = Math.imul(combatHash ^ heap[i], 16777619);
  if (!$('instruments').hidden) updateInstruments(now);
  const scene = readScene(heap, pointer);
  if (scene) {
    const effects = contactEffects(scene, beastMeters);
    if (!$('instruments').hidden) {
      $('mara-beast').style.transform = 'scaleX(' + beastMeters[0] + ')';
      $('rook-beast').style.transform = 'scaleX(' + beastMeters[1] + ')';
      $('mara-form').classList.toggle('active', Boolean(beastMeters[2]));
      $('rook-form').classList.toggle('active', Boolean(beastMeters[3]));
    }
    if (effects !== lastEffects) {
      record.effects.push([frame, Boolean(effects & 1), Boolean(effects & 2)]);
      lastEffects = effects;
    }
    if (layer && !$('materials').hidden && layer.draw(scene, aspect, pointer))
      record.renderer = 'webgl2';
  }
  for (const side of ['yugo', 'long']) {
    if (now[side] < lastClock[side]) record.healthChanges.push([frame, side, now[side]]);
  }
  lastClock = now;
  const outcome = roundResult({ ...now, timedOut: now.ticks <= 0, acted });
  if (outcome) {
    finish(outcome);
    return;
  }
  if (replay) {
    while (replayIndex < replay.inputs.length && replay.inputs[replayIndex][0] === frame) {
      const [, key, down] = replay.inputs[replayIndex++];
      setNative(key, down);
    }
  } else {
    for (const key of allowed) {
      const queue = edges.get(key);
      if (!queue?.length) continue;
      const down = queue.shift();
      if (!queue.length) edges.delete(key);
      record.inputs.push([frame, key, Number(down)]);
      setNative(key, down);
    }
  }
};
window.ironValley = window.ironAlley = Object.freeze({
  input,
  get status() {
    return phase;
  },
  get trial() {
    return { build, seed, frame, result: record?.result ?? null };
  },
  recording() {
    return prior ? structuredClone(prior) : null;
  },
});
play.onclick = async () => {
  if (phase === 'error') {
    location.reload();
    return;
  }
  if (phase !== 'brief') return;
  play.disabled = quality.disabled = true;
  play.textContent = 'Loading stage…';
  try {
    stage = await loadStage();
    try {
      layer = await materialLayer($('materials'), stage.video);
    } catch (error) {
      console.warn('Using the baked stage materials.', error);
      layer = null;
    }
    Object.assign(window, {
      EJS_player: '#game',
      EJS_core: 'mednafen_psx_hw',
      EJS_pathtodata: '/data/',
      EJS_gameUrl: '/disc/disc.cue',
      EJS_gameName: 'Iron Valley — Mara vs Rook',
      EJS_startOnLoaded: true,
      EJS_disableCue: true,
      EJS_disableDatabases: true,
      EJS_CacheLimit: 0,
      EJS_threads: false,
      EJS_disableLocalStorage: true,
      EJS_color: '#d26038',

      EJS_defaultOptions: {
        'virtual-gamepad': 'disabled',
        shader: 'disabled',
        beetle_psx_hw_renderer: 'software',
        beetle_psx_hw_internal_resolution: '2x',
        beetle_psx_hw_dither_mode: 'disabled',
      },
      EJS_ready: () => game().on('saveDatabaseLoaded', (fs) => stage.mount(fs)),
      EJS_onGameStart: () => {
        startupErrors.disconnect();
        manager = game().gameManager;
        if (game().isMobile) game().toggleVirtualGamepad(false);
        manager.simulateInput = (player, key, down) => {
          if (player === 0) input(key, down);
        };
        begin(null);
      },
    });
    const loader = document.createElement('script');
    loader.src = '/data/loader.js';
    loader.onerror = () => fail('Could not load the PlayStation core.');
    startupErrors.observe($('game'), {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class'],
    });
    document.head.append(loader);
  } catch (error) {
    fail(error.message || 'Unable to load stage.');
  }
};
$('again').onclick = () => begin(null);
$('compare').onclick = () => {
  quality.value = record.graphics === 'modern' ? 'original' : 'modern';
  begin(prior);
};
$('export').onclick = () => {
  if (!prior) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(prior)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'iron-valley-seed-' + seed + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
$('full').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    statusLine.textContent = 'Use your browser’s fullscreen option.';
  }
};
document.addEventListener('fullscreenchange', () => {
  $('full').textContent = document.fullscreenElement ? 'Exit fullscreen' : 'Fullscreen';
});
// Track each finger independently so releasing a second contact cannot cancel a held direction.
const touches = new Map();
let held = new Set();
function update(id, inputs) {
  if (inputs.length) touches.set(id, inputs);
  else touches.delete(id);
  const next = new Set([...touches.values()].flat());
  if (running) {
    for (const key of held) if (!next.has(key)) input(key, 0);
    for (const key of next) if (!held.has(key)) input(key, 1);
  }
  held = next;
  document
    .querySelectorAll('[data-input]')
    .forEach((el) => el.classList.toggle('pressed', held.has(Number(el.dataset.input))));
}
function bind(node, read) {
  node.onpointerdown = (event) => {
    if (!running || event.button !== 0) return;
    event.preventDefault();
    node.setPointerCapture(event.pointerId);
    update(event.pointerId, read(event));
  };
  node.onpointermove = (event) => {
    if (node.hasPointerCapture(event.pointerId)) update(event.pointerId, read(event));
  };
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture'])
    node.addEventListener(name, (event) => update(event.pointerId, []));
}
document
  .querySelectorAll('[data-input]')
  .forEach((el) => bind(el, () => [Number(el.dataset.input)]));
const pad = document.querySelector('#dpad');
bind(pad, (event) => {
  const rect = pad.getBoundingClientRect();
  const x = (event.clientX - rect.left) / rect.width - 0.5,
    y = (event.clientY - rect.top) / rect.height - 0.5;
  if (Math.hypot(x, y) < 0.12) return [];
  const result = [];
  if (Math.abs(x) > Math.abs(y) * 0.45) result.push(x < 0 ? 6 : 7);
  if (Math.abs(y) > Math.abs(x) * 0.45) result.push(y < 0 ? 4 : 5);
  return result;
});
function releaseAll() {
  for (const id of [...touches.keys()]) update(id, []);
}
function releaseController() {
  releaseAll();
  edges.clear();
  if (!replay) for (const key of applied) input(key, false);
}
const keyboard = new Map(
  Object.entries({
    ArrowUp: 4,
    ArrowDown: 5,
    ArrowLeft: 6,
    ArrowRight: 7,
    KeyS: 1,
    KeyX: 0,
    KeyZ: 8,
    KeyA: 9,
    KeyE: 11,
    KeyQ: 10,
    KeyR: 13,
    Tab: 12,
  }),
);
for (const eventName of ['keydown', 'keyup']) {
  window.addEventListener(
    eventName,
    (event) => {
      const key = keyboard.get(event.code);
      if (key === undefined || !running || event.altKey || event.metaKey || event.ctrlKey) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) input(key, eventName === 'keydown');
    },
    true,
  );
}
window.addEventListener('blur', releaseController);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) releaseController();
});
