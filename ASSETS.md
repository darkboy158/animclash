# Where everything in this folder comes from

The code is under the MIT licence, see [LICENSE](LICENSE). The files below are used by the editor. All of them may be used, changed and passed on, also in commercial work.

| What | Where from | Licence |
| --- | --- | --- |
| **Hands**: `sources/hands/`, `assets/tex/` | The hand models of [Godot XR Tools](https://github.com/GodotVR/godot-xr-tools/tree/master/addons/godot-xr-tools/hands), made by DigitalN8m4r3 (Miodrag Sejic) with MakeHuman. Used here at 90 % of their size, with a new skeleton, and mirrored for the left hand | [CC0 1.0](sources/hands/LICENSE.md) |
| **Body under the clothes**: `sources/body/skin_standard.npz` | A neutral figure from the source code of [NVIDIA Kimodo](https://github.com/nv-tlabs/kimodo). It is not shown. `tools/build_body.py` measures it and cuts the jacket, trousers and shoes from its outline. No Kimodo model and no generated motion is included | [Apache 2.0](sources/body/LICENSE_kimodo.txt), [notices](sources/body/ATTRIBUTIONS.MD) |
| **Skeleton, jacket, sleeves, trousers, shoes**: `assets/rig.*` | Made for this project by `tools/build_body.py` from the two sources above | MIT, with the notices above |
| **Pistol and magazine**: `sources/props/pistol.npz` | Modelled for this project by `tools/model_pistol.py`. It copies no real make | MIT |
| **Flashlight, phone, empty case**: `assets/props.*` | Drawn for this project by `tools/build_props.py` | MIT |
| **Walk**: `sources/motion/walk.bvh`, `assets/clips/walk.json` | Written for this project by `tools/make_walk.mjs` | MIT |
| **Sample moves**: `moves/` | Written for this project by `tools/make_samples.mjs` | MIT |

The bones have the names that Unreal Engine's mannequins use, because many tools expect them. No mesh, texture or animation from Unreal Engine is included.

Motion you import yourself keeps its own licence. Free collections do not always allow you to pass the files on, so check before you publish them.

## Build the assets again

This needs Python 3 with numpy, Node, and Blender for the first line.

```
blender -b -P tools/model_pistol.py
python tools/build_props.py
python tools/build_body.py
node tools/make_walk.mjs
node tools/make_samples.mjs
```
