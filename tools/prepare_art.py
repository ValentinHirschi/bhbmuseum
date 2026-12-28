"""Prépare les copies locales d'une sélection autorisée, sans identifiants du catalogue.

python3 tools/prepare_art.py [works|garden|music|jewel|ramp ...]
Les salles 1 et 2 et la rampe utilisent la sélection du catalogue local, les autres salles .local/art/<liste>.json.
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


# Salle 2, même principe. Quatre coins (haut gauche, bas gauche, bas droite, haut droite)
# redressent une photo prise de biais. La hauteur d'exposition garde l'échelle entre les
# tirages d'une même plaque ; elle ne donne pas les dimensions de l'œuvre.
sculpture_windows = {
    "2026-200": ((11.5, 3.4, 87.5, 96.9), .973),
    "2026-201": ((22.5, 8.6, 76.9, 91.4), .973),
    "2026-202": ((18.4, 4.2, 80.4, 94.8), .973),
    "2026-203": ((7.6, 2.9, 91.7, 96.8), .973),
    "2026-204": ((24.3, 8.1, 79.0, 91.5), .973),
    "2026-205": ((21.2, 4.1, 82.0, 98.7), .973),
    "2026-355": ((2, 7, 96, 95), .81),
    "2026-357": ((.2, .6, 99.6, 98.3), .665),
    "2026-360": ((3.5, 7, 97, 94), .81),
    "2026-051": ((13, 12, 84, 90), .823),
    "2026-052": ((15, 11.5, 86, 89.5), .823),
    "2026-058": ((.8, 4.8, 98.6, 97.3), .98),
    "2026-142": (((3.1, 5.3), (4.5, 89.1), (96.7, 87.5), (96.3, 2.9)), .72),
    "2026-056": (((4, 7.3), (2.6, 90.5), (95.1, 92.4), (94.4, 7.3)), .8),
    "2026-057": ((15, 10.5, 86, 88), .823),
}
# Ces tirages montrent trop peu de papier : leur passe-partout reprend celui d'un tirage voisin.
paper_from = {"2026-357": "2026-360", "2026-142": "2026-058"}
# « Tu, Mio » : six tirages photographiés sous des lumières différentes. On les ramène au même
# papier, d'après leurs marges nues, sans toucher aux contrastes de l'encre.
relit = {"2026-200", "2026-201", "2026-202", "2026-203", "2026-204", "2026-205"}
rag = np.array([229, 225, 215.])


# Le long de la rampe, dans l'ordre de src/ramp-arrangement.json. Même principe que la salle 2 ;
# sans entrée ici, la photo entière est exposée à la hauteur habituelle.
ramp_windows = {}
ramp = [code for suite in json.loads((root / "src/ramp-arrangement.json").read_text()) for code in suite["works"]]


def relight(image):
    sheet = np.asarray(image, float)
    h, w = sheet.shape[:2]
    y, x = np.mgrid[:h, :w]
    ends, flanks = np.minimum(y, h - 1 - y) / h, np.minimum(x, w - 1 - x) / w
    margin = ((ends < .045) | (flanks < .13)) & (ends > .008) & (flanks > .03)
    x, y = 2 * x / (w - 1) - 1, 2 * y / (h - 1) - 1
    known, colour = np.stack([np.ones_like(x), x, y, y * y], -1), sheet
    fit = np.linalg.lstsq(known[margin], colour[margin], rcond=None)[0]
    return Image.fromarray(np.clip(sheet * rag / (known @ fit), 0, 255).round().astype(np.uint8))


def photo(code):
    with Image.open(root / ".local/catalogue/mini" / f"{code}.jpg") as original:
        return ImageOps.exif_transpose(original).convert("RGB")


def crop(image, window):
    if len(window) == 4 and not isinstance(window[0], tuple):
        return image.crop(tuple(round(n * image.size[i % 2] / 100) for i, n in enumerate(window)))
    corners = [(x * image.width / 100, y * image.height / 100) for x, y in window]
    (a, b), (c, d), (e, f), (g, h) = corners
    size = round((e - c + g - a) / 2), round((d - b + f - h) / 2)
    return image.transform(size, Image.Transform.QUAD, [n for point in corners for n in point], Image.Resampling.BICUBIC)


def catalogue_works(codes):
    catalogue = json.loads((root / ".local/catalogue/list.json").read_text())
    by_code = {item["code"]: item for item in catalogue}
    # Gabarit de présentation uniquement. Le catalogue abrégé ne donne pas les mesures.
    return [dict(code=code, title=by_code[code]["title"], id=by_code[code]["id"],
                 width=.88, height=.88, year="", medium="", kind="", support="", detail="", dimensions="")
            for code in codes]


for selection in sys.argv[1:] or ("works", "garden", "music", "jewel", "ramp"):
    windows = {"garden": garden_windows, "works": sculpture_windows,
               "ramp": {code: ramp_windows.get(code, ((0, 0, 100, 100), .9)) for code in ramp}}.get(selection)
    works = catalogue_works(windows) if windows else json.loads((source / f"{selection}.json").read_text())
    for work in works:
        file = work["code"] + ".webp"
        ready = source / file
        path = ready if ready.exists() else source / (work["code"] + ".src")
        if windows:
            path = root / ".local/catalogue/mini" / (work["code"] + ".jpg")
        with Image.open(path) as original:
            image = ImageOps.exif_transpose(original).convert("RGB")
            full = image
            if selection == "garden":
                image = crop(image, garden_windows[work["code"]])
            elif windows:
                window, work["height"] = windows[work["code"]]
                image = crop(image, window)
                if work["code"] in relit:
                    image = relight(image)
                work["width"] = round(work["height"] * image.width / image.height, 3)
            work["ratio"] = round(image.width / image.height, 6)
            if selection in ("garden", "jewel"):
                side = json.loads((root / f"src/{selection}-arrangement.json").read_text())["frame"]
            elif windows:  # Cadre rectangulaire : la feuille carrée du passe-partout le déborde.
                side = round(max(work["width"], work["height"]) + .4, 3)
                work["matSize"] = side
            else:
                side = None
            if side:
                other = paper_from.get(work["code"])
                sheet = crop(photo(other), windows[other][0]) if other else image
                shape = dict(work, ratio=sheet.width / sheet.height) if other else work
                mat(sheet, shape, side).save(destination / f"mat-{file}", method=6, quality=92)
            # La visionneuse reçoit la plus grande image disponible.
            if path == ready:
                (destination / file).write_bytes(ready.read_bytes())
            else:
                full.save(destination / file, method=6, quality=94 if windows else 88)
            for prefix, size, quality in (("wall", 1024, 90), ("thumb", 440, 84)):
                image.thumbnail((size, size), Image.Resampling.LANCZOS)
                image.save(destination / f"{prefix}-{file}", method=6, quality=quality)
    (destination / f"{selection}.json").write_text(json.dumps(works, ensure_ascii=False, indent=2) + "\n")
