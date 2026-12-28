"""Prépare les copies locales d'une sélection autorisée, sans identifiants du catalogue.

python3 tools/prepare_art.py [works|garden|music|jewel ...]
Le Jardin utilise la sélection du catalogue local, les autres salles .local/art/<liste>.json.
"""
import json
import sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageOps
from scipy.ndimage import gaussian_filter

root = Path(__file__).resolve().parents[1]
source = root / ".local/art"
destination = root / "public/collection"
destination.mkdir(parents=True, exist_ok=True)


def mat(image, work, side, size=900):
    """Le passe-partout : le papier de l'estampe, prolongé depuis ses marges jusqu'au cadre."""
    wide = min(work["width"], work["height"] * work["ratio"])
    w, h = round(wide / side * size), round(wide / work["ratio"] / side * size)
    sheet = np.asarray(image.resize((w, h), Image.Resampling.LANCZOS), float)
    # Papier nu : au bord de la feuille, et proche de la teinte des marges du haut et du bas.
    y, x = np.mgrid[:h, :w]
    ends, flanks = np.minimum(y, h - 1 - y), np.minimum(x, w - 1 - x)
    margin = (ends > 4) & (ends < .03 * h) & (flanks > .04 * w)
    tone = np.median(sheet[margin], 0)
    away = np.linalg.norm(sheet - tone, axis=2)
    rough = np.percentile(away[margin], 60)
    near = away < max(14, 1.5 * rough)
    side = (flanks > 4) & (flanks < .03 * w) & (ends > .04 * h)
    # Imprimée ou peinte jusqu'aux flancs, la feuille ne montre son papier qu'en haut et en bas.
    # Sur un papier fibreux, trop de teintes se ressemblent pour en juger : même prudence.
    whole = rough < 10 and near[side].mean() > .5
    bare = near & (margin | side if whole else margin)

    def basis(x, y):
        x, y = 2 * x / (w - 1) - 1, 2 * y / (h - 1) - 1
        return np.stack([np.ones_like(x), y, x, x * x, y * y, x * y] if whole else [np.ones_like(x), y], -1)

    # Une teinte qui varie doucement, comme la lumière sur la feuille ; ni taches ni fibres.
    known, colour = basis(x[bare], y[bare]), sheet[bare]
    for _ in range(3):
        fit = np.linalg.lstsq(known, colour, rcond=None)[0]
        gap = np.linalg.norm(colour - known @ fit, axis=1)
        keep = gap <= np.percentile(gap, 90)
        known, colour = known[keep], colour[keep]
    top, left = (size - h) // 2, (size - w) // 2
    Y, X = np.mgrid[:size, :size].astype(float)
    soft = basis(np.clip(X - left, 0, w - 1), np.clip(Y - top, 0, h - 1)) @ fit
    soft = gaussian_filter(soft, (10, 10, 0), mode="nearest")
    grain = gaussian_filter(np.random.default_rng(work["id"]).normal(0, 1, (size, size)), .8)
    return Image.fromarray(np.clip(soft + 3 * grain[..., None], 0, 255).round().astype(np.uint8))


# Fenêtres du Jardin en % des photos (gauche, haut, droite, bas).
# Écarter les bords de table et les feuilles voisines en gardant les signatures.
garden_windows = {
    "2026-193": (10, 9, 90, 88),
    "2026-192": (10, 9, 91, 94),
    "2026-191": (10, 9, 90, 94),
    "2026-187": (12, 9, 92, 94),
    "2026-186": (10, 9, 89, 94),
    "2026-185": (9, 8, 90, 87),
    "2026-183": (8, 7, 90, 89),
    "2026-181": (8, 8, 91, 87),
    "2026-190": (9, 8, 92, 94),
    "2026-189": (9, 7, 91, 90),
    "2026-188": (12, 8, 92, 94),
}


def garden_works():
    catalogue = json.loads((root / ".local/catalogue/list.json").read_text())
    by_code = {item["code"]: item for item in catalogue}
    # Gabarit de présentation uniquement. Le catalogue abrégé ne donne pas les mesures.
    return [dict(code=code, title=by_code[code]["title"], id=by_code[code]["id"],
                 width=.88, height=.88, year="", medium="", kind="", support="", detail="", dimensions="")
            for code in garden_windows]


for selection in sys.argv[1:] or ("works", "garden", "music", "jewel"):
    works = garden_works() if selection == "garden" else json.loads((source / f"{selection}.json").read_text())
    for work in works:
        file = work["code"] + ".webp"
        ready = source / file
        path = ready if ready.exists() else source / (work["code"] + ".src")
        if selection == "garden":
            path = root / ".local/catalogue/mini" / (work["code"] + ".jpg")
        with Image.open(path) as original:
            image = ImageOps.exif_transpose(original).convert("RGB")
            full = image
            if selection == "garden":
                box = garden_windows[work["code"]]
                image = image.crop(tuple(round(n * image.size[i % 2] / 100) for i, n in enumerate(box)))
            work["ratio"] = round(image.width / image.height, 6)
            if selection in ("garden", "jewel"):
                side = json.loads((root / f"src/{selection}-arrangement.json").read_text())["frame"]
            elif work["code"] == "2026-011":  # Storm : conserver le cadre rectangulaire.
                side = round(work["width"] + .4, 3)
                work["matSize"] = side
            else:
                side = None
            if side:
                mat(image, work, side).save(destination / f"mat-{file}", method=6, quality=92)
            # La visionneuse reçoit la plus grande image disponible.
            if path == ready:
                (destination / file).write_bytes(ready.read_bytes())
            else:
                full.save(destination / file, method=6, quality=94 if selection == 'garden' else 88)
            for prefix, size, quality in (("wall", 1024, 90), ("thumb", 440, 84)):
                image.thumbnail((size, size), Image.Resampling.LANCZOS)
                image.save(destination / f"{prefix}-{file}", method=6, quality=quality)
    (destination / f"{selection}.json").write_text(json.dumps(works, ensure_ascii=False, indent=2) + "\n")
