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
from scipy.interpolate import RBFInterpolator

root = Path(__file__).resolve().parents[1]
source = root / ".local/art"
destination = root / "public/collection"
destination.mkdir(parents=True, exist_ok=True)


def paper(tone, work, size):
    grain = gaussian_filter(np.random.default_rng(work["id"]).normal(0, 1, (size, size)), .8)
    return Image.fromarray(np.clip(tone + 3 * grain[..., None], 0, 255).round().astype(np.uint8))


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
    return paper(soft, work, size)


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


# Rampe, dans l'ordre de src/ramp-arrangement.json. Pour les sept formats connus,
# les hauteurs tiennent compte du même agrandissement de 5 %.
ramp_windows = {
    # Mer
    "2026-176": ((9.38, 8.99, 94.38, 74.96), .714),
    "2026-107": (((6.48, 2.91), (6.95, 97.55), (94.06, 96.74), (94.3, 1.86)), .59325),
    "2026-106": (((6.45, 2.95), (6.33, 91.54), (94.53, 89.47), (93.2, 1.53)), .59325),
    "2026-108": (((4.3, 5.64), (3.67, 95.25), (91.52, 95.14), (91.09, 5.52)), .59325),
    "2026-014": (((6.58, 6.64), (7.11, 95.31), (93.77, 94.14), (91.57, 5.39)), .75),
    "2026-015": (((1.22, 1.05), (0.25, 99.22), (98.88, 99.18), (97.66, 1.56)), .96075),
    # Bleus
    "2026-086": (((0.59, 4.13), (0.62, 98.02), (98.05, 97.03), (97.46, 2.97)), .57225),
    "2026-019": ((5.17, 4.57, 93.78, 92.46), .91875),
    "2026-018": (((4.99, 5.23), (3.51, 93.44), (92.63, 94.92), (94.28, 5.9)), 1.0815),
    "2026-122": (((3.6, 7.01), (3.49, 94.23), (97.64, 95.14), (96.85, 5.2)), .737),
    "2026-129": (((5.64, 3.87), (5.64, 97.68), (96.75, 95.88), (96.07, 5.67)), .85),
    "2026-099": ((0, 0, 100, 100), .84),
    # Rythmes
    "2026-231": (((0.17, 0.62), (0, 99.3), (100, 98.52), (98.75, 0)), .88),
    "2026-259": (((0.31, 2.35), (0.62, 95.29), (99.69, 95.39), (99.14, 4.12)), .78),
    "2026-258": (((0, 1.29), (0, 99.8), (100, 100), (100, 2.49)), .807),
    "2026-273": (((1.77, 9.69), (3.07, 90.23), (100, 88.67), (97.05, 8.28)), .92),
    "2026-010": (((3.2, 3.67), (2.26, 96.56), (98.31, 99.69), (98.4, 2.03)), 1.03),
    "2026-008": (((0.94, 2.28), (0.94, 100), (99.53, 100), (98.91, 0.8)), .78),
    # Couleurs
    "2026-023": (((1.15, 9.69), (3.46, 90.31), (99.54, 88.98), (98.73, 8.91)), 1.062),
    "2026-022": (((0.35, 2.42), (0.23, 82.11), (97.33, 82.5), (96.28, 1.64)), 1.056),
    "2026-305": (((1.21, 2.27), (2.42, 85.23), (99.56, 83.28), (96.37, 1.09)), 1.058),
    "2026-302": (((2.63, 4.3), (0, 86.56), (97.15, 86.88), (95.94, 4.22)), 1.046),
    "2026-198": (((3.83, 1.96), (4.06, 98.98), (97.27, 98.12), (97.27, 1.41)), .82),
    "2026-071": (((2.27, 3.51), (2.5, 100), (98.67, 100), (97.58, 1.43)), .88),
    # Nuit
    "2026-117": (((4.84, 8.28), (5.55, 93.98), (82.5, 92.9), (83.12, 8.28)), .829),
    "2026-115": (((8.2, 4.16), (8.59, 96.86), (95.63, 97.57), (95.63, 4.06)), .821),
    "2026-284": (((2.24, 2.42), (3.23, 98.05), (94.45, 98.44), (94.29, 0.78)), .899),
    "2026-276": (((2.73, 4.36), (2.19, 95), (95.78, 98.46), (95.55, 4.62)), .707),
    "2026-101": (((7.89, 6.42), (6.25, 92.11), (93.44, 92.52), (92.97, 6.1)), 1.002),
    "2026-195": (((0.39, 2.28), (1.56, 98.55), (98.83, 98.24), (97.66, 0.1)), .855),
    # Visages
    "2026-068": ((0, 0.08, 99.84, 99.84), .975),
    "2026-075": (((3.83, 3.63), (2.66, 96.29), (97.19, 97.79), (96.48, 1.82)), .86),
    "2026-255": ((0, 0, 100, 100), .676),
    "2026-222": (((10, 7.9), (9.06, 91.86), (90.7, 93.15), (91.72, 7.82)), .754),
    "2026-435": ((0, 0, 99.66, 100), .922),
    "2026-228": (((13.67, 10), (14.24, 86.56), (84.89, 86.48), (85.18, 9.84)), .716),
    # Envol
    "2026-039": (((2.34, 7.5), (2.67, 98.83), (96.74, 99.14), (96.41, 6.88)), .937),
    "2026-001": (((1, 1.5), (1.4, 97), (98.6, 97), (97.4, 1.5)), 1.04),
    "2026-295": (((0.25, 0), (0.08, 100), (99.43, 100), (99.01, 0)), .845),
    "2026-293": ((0, 0, 99.76, 100), .85),
    "2026-407": ((0, 0.13, 100, 100), .72975),
    "2026-406": ((0.28, 0, 100, 100), 1.3125),
}
ramp = [code for suite in json.loads((root / "src/ramp-arrangement.json").read_text()) for code in suite["works"]]


# Ces images vont jusqu'au bord. Aucune référence de blanc sur laquelle se régler.
full_bleed = {
    "2026-122", "2026-129", "2026-099", "2026-195", "2026-068", "2026-255",
    "2026-435", "2026-295", "2026-293", "2026-407", "2026-406",
}


def ramp_light(image, code):
    """Mesurer la lumière sur le papier nu, même quand il ne reste que quelques mm."""
    sheet = np.asarray(image)
    h, w = sheet.shape[:2]
    # De fines bandes de papier. Exclure les côtés ou les portions que l'encre atteint.
    n = 48
    t = (np.arange(n) + .5) / n
    across = sheet.transpose(1, 0, 2)
    samples = []
    for edge, strip in enumerate((sheet, sheet[::-1], across, across[::-1])):
        step = max(1, round(strip.shape[0] * .002))
        # Métamorphose : éviter le filet vertical de la plaque.
        start = 6 * step if code == "2026-231" and edge == 3 else step
        band = strip[start:start + 2 * step]
        samples.extend(np.median(block, axis=(0, 1)) for block in np.array_split(band, n, axis=1))
    bare = np.ones((4, n), bool)
    if code == "2026-086":
        bare[2] = (t < .21) | (t > .8)
    elif code == "2026-259":
        bare[2] = False
    elif code == "2026-258":
        bare[2:] = False
    elif code == "2026-071":
        bare[1] = (t < .22) | (t > .75)

    # Surface lisse de faible courbure, ramenée au même papier que « Tu, Mio ».
    low, high = np.zeros(n), np.ones(n)
    points = np.column_stack((np.r_[t, t, low, high], np.r_[low, high, t, t]))
    mask = bare.ravel()
    light = RBFInterpolator(points[mask], np.array(samples)[mask], smoothing=.004)
    y, x = np.mgrid[0:1:81j, 0:1:81j]
    field = light(np.column_stack((x.ravel(), y.ravel()))).reshape(*x.shape, 3)
    result = np.empty_like(sheet)
    for channel in range(3):
        plane = Image.fromarray(field[:, :, channel].astype(np.float32)).resize((w, h), Image.Resampling.BILINEAR)
        gain = np.float32(rag[channel]) / np.asarray(plane)
        result[:, :, channel] = np.clip(sheet[:, :, channel] * gain, 0, 255).round()
    return Image.fromarray(result)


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


def crop(image, window, ratio=None):
    if len(window) == 4 and not isinstance(window[0], tuple):
        if ratio is None:
            return image.crop(tuple(round(n * image.size[i % 2] / 100) for i, n in enumerate(window)))
        left, top, right, bottom = window
        window = ((left, top), (left, bottom), (right, bottom), (right, top))
    corners = [(x * image.width / 100, y * image.height / 100) for x, y in window]
    (a, b), (c, d), (e, f), (g, h) = corners
    height = round((d - b + f - h) / 2)
    size = (round(height * ratio) if ratio else round((e - c + g - a) / 2)), height
    return image.transform(size, Image.Transform.QUAD, [n for point in corners for n in point], Image.Resampling.BICUBIC)


def ramp_print(image, work, record):
    code = work["code"]
    window, height = ramp_windows[code]
    # Une seule interpolation pour la perspective et les proportions réelles du support.
    ratio = record["width"] / record["height"] if record else None
    image = crop(image, window, ratio)
    if record:
        for key in ("year", "kind", "medium", "support", "detail", "dimensions"):
            work[key] = record[key]
    work["height"] = height
    work["width"] = round(height * (ratio or image.width / image.height), 3)
    return image if code in full_bleed else ramp_light(image, code)


def catalogue_works(codes):
    catalogue = json.loads((root / ".local/catalogue/list.json").read_text())
    by_code = {item["code"]: item for item in catalogue}
    # Gabarit de présentation uniquement. Le catalogue abrégé ne donne pas les mesures.
    return [dict(code=code, title=by_code[code]["title"], id=by_code[code]["id"],
                 width=.88, height=.88, year="", medium="", kind="", support="", detail="", dimensions="")
            for code in codes]


for selection in sys.argv[1:] or ("works", "garden", "music", "jewel", "ramp"):
    windows = {"garden": garden_windows, "works": sculpture_windows, "ramp": ramp}.get(selection)
    works = catalogue_works(windows) if windows else json.loads((source / f"{selection}.json").read_text())
    if selection == "ramp":
        records = {item["code"]: item for item in json.loads((source / "works.json").read_text())}
    for work in works:
        code = work["code"]
        file = code + ".webp"
        ready = source / file
        path = ready if ready.exists() else source / (code + ".src")
        if windows and not (selection == "ramp" and ready.exists()):
            path = root / ".local/catalogue/mini" / (code + ".jpg")
        with Image.open(path) as original:
            image = ImageOps.exif_transpose(original).convert("RGB")
            full = image
            if selection == "garden":
                image = crop(image, garden_windows[code])
            elif selection == "ramp":
                image = full = ramp_print(image, work, records.get(code))
            elif windows:
                window, work["height"] = windows[code]
                image = crop(image, window)
                if code in relit:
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
            if selection == "ramp":
                paper(rag, work, 512).save(destination / f"mat-{file}", method=6, quality=92)
            elif side:
                other = paper_from.get(code)
                sheet = crop(photo(other), windows[other][0]) if other else image
                shape = dict(work, ratio=sheet.width / sheet.height) if other else work
                mat(sheet, shape, side).save(destination / f"mat-{file}", method=6, quality=92)
            # La visionneuse reçoit la plus grande image disponible.
            if path == ready and selection != "ramp":
                (destination / file).write_bytes(ready.read_bytes())
            else:
                full.save(destination / file, method=6, quality=94 if windows else 88)
            for prefix, size, quality in (("wall", 1024, 90), ("thumb", 440, 84)):
                image.thumbnail((size, size), Image.Resampling.LANCZOS)
                image.save(destination / f"{prefix}-{file}", method=6, quality=quality)
    (destination / f"{selection}.json").write_text(json.dumps(works, ensure_ascii=False, indent=2) + "\n")
