# Couple · Jura limestone

This interpretation follows the four small photographs in `.local/sculpture/refs`. The proportions of the heads, upper bodies and exposed stone were drafted by hand in reference-image coordinates. The rear, underside, hidden overlaps and the ends of the cropped facets are inferred. The grain and chisel relief are procedural.

## Files and scale

- `public/sculpture/couple.glb` is the standalone glTF 2.0 gallery edition. It contains one mesh with 174,000 triangles and one material. The embedded color and normal maps combine with vertex tint and short-range occlusion. Preserve the material and vertex colors on import.
- `.local/sculpture/Couple.blend` is the high-resolution master. Its single sculpture object is separate from the Studio collection. The limestone shader uses metric object coordinates and needs no external images.
- `.local/sculpture/Couple.png` is a 1,800 × 2,520, 16-bit Cycles portrait.

The artwork includes the carved block. The museum pedestal is separate. In glTF, the front faces +Z, the underside sits on Y = 0 and the full bounding box measures 0.30 × 0.80 × 0.30 m along XYZ. Place the scene origin at the center of the pedestal top with unit scale. In Blender the front faces −Y and Z points up.

## Rebuild

Use Blender 5.3.1, Python 3.12 and uv. From the repository root, run `bash tools/sculpture/build.sh`. It recreates the GLB, Blender file and portrait. Use `PYTHON=python3.12` to select a particular Python executable. The helper libraries, scratch meshes and draft renders stay under `.local/sculpture/temp`.

1. `carve.py` lofts hand-drawn sections and sweeps the arms into a single distance field. The marching-cubes interval is 0.40 in the drawing coordinates.
2. `stone.py` isolates the outer surface and cuts different tool marks on the broken ledges and triangular facets.
3. `reduce.py` runs in Blender and simplifies the mesh for real-time display.
4. `gallery.py` bakes the stone tint and contact shading, generates tileable textures and writes a single binary glTF. UV seams are split during packing.
5. `audit.py` produces a front, side and rear inspection sheet. `studio.py` reimports the GLB for a proof, then builds the master from the full mesh and renders it with Cycles. Set `ANGLE` in degrees to change the studio camera azimuth. The default portrait is six degrees to the right of the first photograph.

With the scratch meshes available, use `blender -b --factory-startup -P tools/sculpture/studio.py -- draft` for a quick studio proof, or replace `draft` with `web` to inspect the GLB.
