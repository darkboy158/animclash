# animclash

Finds the moments where a 3D character cuts through its own body, clothes or props. Then it helps you clear them.

[![A hand and a pistol, red where they cut into each other, above a timeline with the bad moments marked](docs/editor.jpg)](https://youtu.be/2zO7FooBj_8)

**[Check a file in your browser](https://darkboy158.github.io/animclash/check/)**. Drop in a `.glb`, or try the example. The file stays on your computer.

See it in one minute: **[video](https://youtu.be/2zO7FooBj_8)**

Every animator knows the problem. A finger sinks into the grip, a sleeve goes through the chest, and you find it late, in one frame out of three hundred. animclash looks at every triangle, as many as 240 times per second, also between your keys, and gives you a list.

## 1. The checker: for any GLB file

In the browser, or in a terminal with [Node](https://nodejs.org) 20 or newer:

```
npx github:darkboy158/animclash check hero.glb --rate 240 --allow "hand*:gun*"
```

This is what it says about the rough draft that comes with the editor (shortened):

```
rough_draft.glb: 144,654 triangles in 12 parts. Tested in 35.3 s.

Rough draft with mistakes, 0.00 to 2.40 s: 1 place where something cuts through, at 240 samples per second.

   1  hand_r (pinky_03_r) and hand_l (pinky_metacarpal_l)
      0.804 to 2.221 s, worst at 0.900 s, 0.54 cm deep, 104 triangles, near x 0.01 y 1.55 z 0.55
      also hand_r (ring_03_r) and hand_l (thumb_01_l), 0.40 cm deep
      also pistol_frame_R and hand_l (thumb_03_l), 0.26 cm deep
```

- It names the two parts and the bones, with start, end, worst moment and depth in centimetres.
- **Allowed contacts:** a hand on a grip is meant to touch. Say so once with `--allow`, by the names of meshes, materials or bones.
- What already overlaps in the rest pose is listed apart, so a character's own flaws do not hide the flaws of the animation.
- The default is 60 tests per second, for a quick first look. `--rate 240` is for the final check.
- `--html report.html` writes a report you can send to somebody. `--json` is for scripts. The exit code is 0 when it is clean and 1 when it is not, so a build can stop on it.

`npx github:darkboy158/animclash check --help` shows the rest.

## 2. The editor: for first-person animation

Hands, sleeves and props fill the picture in first person, so nothing can hide there. The editor is made for that.

```
git clone https://github.com/darkboy158/animclash.git
cd animclash
node cli.mjs
```

On Windows you can also double-click `start.cmd`. There is nothing to install apart from Node.

- **Keys** for the hands, the fingers, the view, the body and the props, on one timeline.
- **The test runs while you work.** Red on the timeline is where something cuts through.
- **Clear contacts** looks for a small change that makes the move clean. For the rough draft it moves the left hand by 2.5 cm, for the moments that need it. That took 81 seconds on a desktop computer.
- **Export GLB**, the standard format for game engines and Blender: a skinned figure with bones, props and the camera. The export is tested again between its own keys.
- **Body motion from a BVH file:** `node cli.mjs import run.bvh --move`. It understands the common styles of joint names, such as Mixamo and Biped. For others you give it a map.

Nine moves come with it: draw, reload, three shots, a flashlight, a phone, a walk, and a rough draft with mistakes in it for you to clear.

<img src="docs/moves.jpg" alt="Six of the moves that come with the editor, seen through the eyes of the person">

```
node cli.mjs verify all             test every move, 240 times per second
node cli.mjs solve rough_draft      clear it from the terminal
node cli.mjs export reload          write exports/reload.glb
```

## What it cannot do

- It tests moments, not the time between them. At 240 per second a hand that moves 2 metres per second travels 8 mm from one test to the next, so a very short graze can slip through.
- It says that two surfaces cross. It does not know whether a pose looks good. That stays your job.
- **The checker:** near a bending joint, skin always folds into itself a little. It leaves those folds out, so a small real clash right at an elbow or an armpit can be missed, or a fold can be reported. On coarse meshes the depth is a rough value. No FBX, no Draco or meshopt compression: export a plain `.glb`.
- **The editor** works with its own figure, hands and props. You can add a prop, but bringing in your own character is not built yet. Clear contacts moves hands and fingers a few centimetres. A move that is wrong from the start stays wrong.
- It does not know about walls and floors of your level.

## How it was tested

**The checker** took an exam: 96 computer-made clips in which the exact answer is known, tested at 240 samples per second. It found **96 of 99** planted clashes and gave a false alarm in **7 of the 96** clips. The start and end of a clash were usually right within 4 ms, the depth within 4 mm. The worst cases were much further off: 0.35 s and 4.5 cm. The clips are simple figures, so a real character may give other numbers. Repeat it in about two minutes:

```
node test/check/exam.mjs --set kept-apart --cases 12
```

**The eight finished moves** were tested at 7,352 moments, 240 per second, with no clash. Their exports were tested again with the checker, which shares no code with the editor, and it found none either. All of them open in Blender 5.2 with skeleton, camera and animation. They have not been tried in Unreal Engine, Unity or Godot yet.

**The code** has 96 tests: `npm test`, a few minutes. They pass on Windows, macOS and Linux with Node 20 and 24.

The two pages were used in Chrome on Windows only. If something breaks elsewhere, please [open an issue](https://github.com/darkboy158/animclash/issues).

## Make it yours

MIT licence: use it, change it, pass it on, also at work. There are no dependencies, only the code in this folder.

| Folder | |
| --- | --- |
| `check/` | the checker: page, command line, report |
| `engine/` | poses, inverse kinematics, the triangle test, the clearing |
| `app/` | the editor you see |
| `tools/` | the scripts that build the figure, the props, the grips and the sample moves |
| `test/` | the tests |

To add a prop: put its mesh in `tools/build_props.py`, describe it in `engine/props.js`, and let `tools/solve_hold.mjs` find how the hand holds it.

Designed by Haji Gadirov, CG and FX supervisor, built with Claude Code. The hands are by Miodrag Sejic (CC0). Where everything else comes from: [ASSETS.md](ASSETS.md).
