# Iron Valley

Fight as Mara, a cable rigger, against Rook, a quarry worker, on a mountain freight platform at dusk. Both start in human form with 150 health. Win by knockout or by leading when the 60-second shift timer expires. The European *Bloody Roar 2* disc supplies the wolf and tiger moves, transformations, collisions, camera and AI. Rook uses native difficulty 7 of 8 and the default attack power of 4.

## Play locally

![Mara and Rook at the freight platform](art/faceoff.webp)

Place `Bloody Roar 2 - Bringer of the New Age (Europe).zip` in the repository root. With Python 3.9+ and Node.js 18+ with npm installed, run these commands from that directory.

```powershell
npm ci
npm start
```

Open [Iron Valley](http://127.0.0.1:8072/iron-valley/) and press **Start round**. For Chrome on a USB-connected Android device, enable USB debugging, run `adb reverse tcp:8072 tcp:8072`, and open the same address on the phone. The touch pad supports diagonals and simultaneous direction and attack. Landscape puts the controls on the sides of the arena.

| Action | Keyboard |
| --- | --- |
| Move, crouch, jump | Arrow keys |
| Punch | S |
| Kick | X |
| Transform or use a beast attack | Z |
| Throw | A |
| Heavy guard | E |

## Artwork and trial scoring

**Iron Valley** dresses the original moving meshes in rust-red leather, indigo canvas, linen wraps and fur. The steel platform overlooks a mining town under work lamps. Mara and Rook's instruments show native life, time and beast power. Amber sparks and blue guard glints appear on the game's own contact polygons. Devices without a second WebGL2 context use the indexed freight textures and the native beast gauges. **Disc reference** runs the original artwork for comparison.

Trials at difficulty 7 use simulation build `sles01722-forest-v3`. Earlier difficulty-8 trials use `sles01722-forest-v2`. Exports identify the Iron Valley presentation as `iron-valley-freight-v1` and preserve the original `yugo` and `long` telemetry keys so archived trials can be compared. The old local URL and `window.ironAlley` remain aliases.

A win earns 1.0. A loss earns the fraction of Rook's starting health removed. A draw or a trial without controller input earns zero. The result freezes on the first native frame with a knockout or an expired clock.

Use the same `?seed=1` query for paired trials. Seed 1 preserves the captured random state. Other positive 32-bit seeds select Rook's starting position in his native decision table and seed the game's general random generator before play. **Save trial** downloads the seed, build, artwork, effective renderer, frame-stamped controls, health changes, guard/strike effect transitions, result and checksum. **Replay disc reference** or **Replay Iron Valley** runs the recorded inputs and checks the final frame, health changes, contact effects and both fighters' per-frame state checksum.

A browser controller can call `window.ironValley.input(button, down)` during the fight. Button numbers are kick 0, punch 1, up 4, down 5, left 6, right 7, beast 8, throw 9 and heavy guard 11. Touch, keyboard and programmatic controls use the same native frame queue. The trial record is available after the round at `window.ironValley.recording()`.

## Verification

```powershell
npm test
python verify_replay.py --seed 1 --image .scratch/iron-valley-pair.jpg
python verify_replay.py --seed 2 --idle
python verify_replay.py --recovery
```

The browser check uses the local server, Python Playwright and installed Chrome. Saving the comparison image also requires Pillow. The check starts on a touch-enabled mobile viewport, injects a quick keyboard press and touch tap, replays the round, and optionally captures both views on native frame 210. An automated win shows that the round is winnable. Human and matched model trials measure first-play readability, difficulty and enjoyment.

## Stage data

The server checks the size and CRC of the supplied SLES-01722 track and prepares the needed boot and audio sectors under `.scratch/bloody-roar-web/`. The compressed opening fixture contains the loaded fighters and arena. The player restores static executable bytes from the local disc and verifies the reconstructed checkpoint with SHA-256 on localhost. To regenerate the lower-resolution freight textures from the atlas and the yard photograph, run `python bake_materials.py` with NumPy and Pillow. EmulatorJS and Beetle PSX are pinned at 4.2.3. The bundled PCSX-Redux OpenBIOS has SHA-256 `57253fe00a1b2148e61da9955d0f327e21400ae84324e27c09a15c26252710ca`. [OpenBIOS license](firmware/LICENSE.txt)
