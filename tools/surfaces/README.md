# Museum surface maps

The material factory in [surfaces.ts](../../src/surfaces.ts) treats one UV unit as one metre. Each material uses the same UV transform for all its maps. Only the base color uses sRGB. The OpenGL tangent normals and roughness maps are non-color data. The colors below are approximate mean base colors before lighting and tone mapping.

| Material | Mean sRGB | Width × height per repeat | Finish |
| --- | --- | --- | --- |
| Floor | `#C0B9AE` | 2.65 × 2.15 m | Honed travertine, mean roughness 0.43, normal scale 0.28 |
| Wall | `#E8E5DD` | 1 × 1 m | Ivory lime plaster, roughness 0.90, normal scale 0.32 |
| Oak | `#C49B6B` | 1.83 × 1.83 m | Light honey oak, mean roughness 0.49, normal scale 0.65 |

The stone veins run along U. The floor has no grout or panel breaks. Align the oak's V axis with the length of a stile or rail to carry the grain along it.

## Sources and changes

All original maps are [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). See the [ambientCG license](https://docs.ambientcg.com/license/) and the [Poly Haven license](https://polyhaven.com/license).

- [Travertine 009](https://ambientcg.com/a/Travertine009) by ambientCG, 2K JPG color and roughness. The warm gray finish softens the long bands and introduces shallow, procedurally generated pores. The same pore field drives color, normals and roughness.
- [White Plaster 02](https://polyhaven.com/a/white_plaster_02) by Rob Tuytel for Poly Haven, 2K JPG diffuse and OpenGL normal. The ivory finish reduces broad staining and preserves fine grain.
- [Oak Veneer 01](https://polyhaven.com/a/oak_veneer_01) by Jenelle van Heerden for Poly Haven, 2K JPG diffuse, OpenGL normal and roughness. The color is lightened and the roughness range narrowed to simulate finished millwork.

## Regeneration

The eight local files in [public/surfaces](../../public/surfaces/) are ready to serve. To rebuild them, run `python3 tools/surfaces/prepare.py` from the project root. This optional preparation step downloads the source maps and uses curl, NumPy, SciPy and Pillow with WebP support. It requires network access only during regeneration. No image processing libraries are needed by the app.
