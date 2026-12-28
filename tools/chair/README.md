# LC2 Petit Modèle

The chair is an original parametric model of the 1928 design by Le Corbusier, Pierre Jeanneret and Charlotte Perriand. The [Cassina product photos and dimension drawing at Hive](https://hivemodern.com/pages/product1132/le-corbusier-lc2-armchair-dacron-cassina) served as visual references. All mesh data, upholstery textures and shadows are generated locally. No third-party photographs, textures or meshes are distributed.

Run these commands from the project root to regenerate the assets in `public/chair/`. The texture script uses Python with NumPy, SciPy and Pillow. The model script runs in Blender 5.3.

```sh
python3 tools/chair/leather.py
blender -b --factory-startup --python-exit-code 1 -P tools/chair/model.py
```

`model.py` works in millimetres, bakes ambient occlusion into the vertex colours and exports the glTF in metres. The model's local +Z axis points out of the seat. The front glides are farther apart than the rear glides. The shadow in `leather.py` uses those same positions.

Call `createChair()` from `src/chair.ts` before the gallery's loading manager finishes. It returns a group immediately and shares the model and maps across copies. The module binds the hide and normal maps to the leather material at load time. The contact shadow extends beyond the physical footprint. The polished steel needs the room's reflection probe.
