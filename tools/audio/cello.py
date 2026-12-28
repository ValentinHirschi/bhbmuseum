"""Prépare les notes pincées du violoncelle : .local/cello-doux/*.aif -> public/cello/pizz-*.mp3

    python3 tools/audio/cello.py [--ffmpeg CHEMIN] [--source DOSSIER] [--fetch]

Demande numpy, scipy et un ffmpeg avec libmp3lame. Le résultat est déterministe.
--fetch télécharge d'abord les enregistrements manquants (environ 70 Mo).

Chaque fichier porte le numéro MIDI de sa note. La gamme de do majeur et
le mi bémol de la phrase sont enregistrés note par note ; ailleurs, une note sur trois demi-tons environ, que
src/ambience.ts transpose. Il retrouve l'attaque lui-même.

La source est jouée mezzo forte, par gammes chromatiques corde par corde. Le
pincement voulu est ample et rond : attaque adoucie, aigus voilés, et résonance
allongée en ralentissant la décroissance naturelle de la corde.
"""
import argparse, urllib.request, subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import quote

import numpy as np
from scipy.interpolate import CubicSpline
from scipy.io import wavfile
from scipy.ndimage import maximum_filter1d
from scipy.signal import butter, lfilter, sosfilt, sosfiltfilt

ROOT = Path(__file__).resolve().parents[2]
RATE = 48000
SOURCE = 'https://theremin.music.uiowa.edu/' + quote('sound files/MIS/Strings/cello2012/')
NOTES = [36, 39, 42, 45, 48, 50, 51, 52, 53, 55, 57, 59, 62, 65, 68, 71, 74, 77, 81]
NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']
STRINGS = [(57, 'A'), (50, 'D'), (43, 'G'), (36, 'C')]
ONSET = .03       # l'attaque commence à cette fraction de la crête
LEAD = .003       # secondes gardées avant l'attaque, en fondu
LONGEST = 3.4     # secondes
RELEASE = .9      # fondu final
SWELL = .014      # secondes : la pulpe du doigt quitte la corde sans claquer
LIFT = 24         # dB, plus forte correction de la décroissance
EVEN = .85        # part des écarts de niveau entre notes qui est corrigée
PEAK = -2.        # dBFS, crête la plus haute de toute la série

hertz = lambda midi: 440 * 2 ** ((midi - 69) / 12)
db = lambda x: 20 * np.log10(np.maximum(x, 1e-9))
amp = lambda x: 10 ** (x / 20)
rms = lambda x: np.sqrt(np.mean(np.square(x)))


def scale(midi):
    """Fichier de la gamme qui contient la note, et son rang dans cette gamme."""
    lowest, letter = next(string for string in STRINGS if midi >= string[0])
    first = lowest + (12 if midi >= lowest + 12 else 0)
    last = first + (11 if first == lowest else 12)
    label = lambda m: f'{NAMES[m % 12]}{m // 12 - 1}'
    return f'Cello.pizz.mf.sul{letter}.{label(first)}{label(last)}.stereo.aif', midi - first, last - first + 1


def run(*args):
    return subprocess.run([str(a) for a in args], capture_output=True, check=True).stdout


def onset(x):
    return int(np.argmax(np.abs(x) > ONSET * np.abs(x).max()))


def cents(x, midi):
    """Écart au tempérament égal : barycentre du spectre autour des harmoniques, une fois la corde lâchée."""
    a = onset(x) + round(.06 * RATE)
    part = x[a:a + round((.9 if midi < 66 else .35) * RATE)]
    n = 1 << 19
    spectrum = np.abs(np.fft.rfft(part * np.hanning(len(part)), n)) ** 2
    gaps, weights = [], []
    for harmonic in (1, 2, 3, 4):
        centre = hertz(midi) * harmonic * n / RATE
        k = np.arange(round(centre * 2 ** (-.7 / 12)), round(centre * 2 ** (.7 / 12)))
        weight = spectrum[k]
        gaps.append(1200 * np.log2(np.sum(k * weight) / weight.sum() / centre))
        weights.append(np.sqrt(weight.sum()))
    return float(np.average(gaps, weights=weights))


def loudness(x):
    """Niveau de la première demi-seconde, pondération K (UIT-R BS.1770)."""
    x = lfilter([1.53512485958697, -2.69169618940638, 1.19839281085285], [1, -1.69065929318241, .73248077421585], x)
    x = lfilter([1, -2, 1], [1, -1.99004745483398, .99007225036621], x)
    a = onset(x)
    return db(rms(x[a:a + RATE // 2]))


def decode(ffmpeg, path, *filters):
    return np.frombuffer(run(ffmpeg, '-v', 'error', '-i', path, *filters, '-f', 'f32le', '-ar', RATE, '-'), '<f4')


def cut(x, rank, count):
    """La note de ce rang : chaque pincement dépasse nettement le silence qui le précède."""
    block = RATE // 100
    level = db(np.sqrt(np.mean(x[:len(x) // block * block].reshape(-1, block) ** 2, 1)))
    top, starts, i = np.percentile(level, 99.5), [], 5
    while i < len(level) - 20:
        now = level[i:i + 4].max()
        if now > top - 22 and now - level[i - 5:i - 1].mean() > 12:
            starts.append(i)
            i += 50
        else:
            i += 1
    assert len(starts) == count, (len(starts), count)
    ends = starts[1:] + [len(level)]
    return x[(starts[rank] - 4) * block:(ends[rank] - 8) * block]


def ring(midi):
    """Temps, en secondes, que met la résonance à perdre 20 dB."""
    return float(np.interp(midi, [36, 48, 57, 69, 81], [2.3, 1.9, 1.6, .9, .5]))


def soften(x, midi):
    """Arrondit l'attaque et étire la résonance, à partir de l'attaque trouvée."""
    start = onset(x)
    # Voile les aigus, surtout le bruit du doigt au premier instant.
    warm = sosfilt(butter(1, max(3200, 9 * hertz(midi)), fs=RATE, output='sos'), x)
    round_ = sosfilt(butter(1, max(900, 3.2 * hertz(midi)), fs=RATE, output='sos'), x)
    t = np.maximum(0, np.arange(len(x)) - start) / RATE
    veil = .85 * np.exp(-t / .05)
    x = warm * (1 - veil) + round_ * veil
    pure = np.zeros_like(x)
    for harmonic in range(1, 6):
        centre = harmonic * hertz(midi)
        half = max(9, .03 * centre)
        pure += sosfiltfilt(butter(2, [centre - half, centre + half], 'band', fs=RATE, output='sos'), x)
    width = np.hanning(round(max(.05, 5 / hertz(midi)) * RATE))
    power = lambda y: np.sqrt(np.convolve(y ** 2, width / width.sum(), 'same')) + 1e-9
    level = power(np.where(t > .15, pure, x))
    level /= level[start:start + RATE // 4].max()
    # Le pincement s'entend encore : un premier recul rapide, puis une longue traîne.
    wanted = (.3 * np.exp(-t / .09) + .7) * 10 ** (-t / ring(midi))
    gain = np.clip(wanted / level, amp(-9), amp(LIFT))
    slow = np.hanning(round(.06 * RATE))
    gain = np.exp(np.convolve(np.log(np.pad(gain, len(slow) // 2, 'edge')), slow / slow.sum(), 'same'))[len(slow) // 2:][:len(x)]
    # Là où la traîne est relevée, seules les harmoniques de la note restent : ni souffle ni salle.
    lifted = np.clip((db(gain) - 3) / 9, 0, 1)
    x = (x * (1 - lifted) + pure * lifted) * gain
    # La pointe du départ ne dépasse guère le corps de la note.
    fast = maximum_filter1d(np.abs(x), round(max(.008, 1.1 / hertz(midi)) * RATE))
    body = np.median((fast / wanted)[start + round(.08 * RATE):start + round(.45 * RATE)])
    hold = np.minimum(1, (.85 + .25 * np.minimum(1, t / .1)) * body * wanted / np.maximum(fast, 1e-9))
    brief = np.hanning(round(.006 * RATE))
    x = x * np.convolve(np.pad(hold, len(brief) // 2, 'edge'), brief / brief.sum(), 'same')[len(brief) // 2:][:len(x)]
    rise = np.clip((np.arange(len(x)) - start) / (SWELL * RATE) + .12, 0, 1)
    return x * np.sin(rise * np.pi / 2) ** 2


def prepare(midi, source, ffmpeg):
    # Un seul micro : la somme des deux creuserait certaines harmoniques.
    file, rank, count = scale(midi)
    raw = cut(decode(ffmpeg, source / file, '-af', 'pan=mono|c0=c0,highpass=f=30'), rank, count)
    raw = sosfilt(butter(4, .75 * hertz(midi), 'high', fs=RATE, output='sos'), raw)
    was = cents(soften(raw, midi), midi)
    ratio = 2 ** (-was / 1200)
    at = np.arange(int((len(raw) - 4) / ratio)) * ratio
    x = CubicSpline(np.arange(len(raw)), raw)(at)
    x = soften(x, midi)
    lead, start = round(LEAD * RATE), max(0, onset(x) - round(LEAD * RATE))
    x = x[start:start + round(LONGEST * RATE)].copy()
    x[:lead] *= np.sin(np.linspace(0, np.pi / 2, lead)) ** 2
    tail = round(RELEASE * RATE)
    x[-tail:] *= np.cos(np.linspace(0, np.pi / 2, tail)) ** 2
    return x, was


def encode(x, path, ffmpeg):
    wav = path.with_suffix('.wav')
    try:
        wavfile.write(wav, RATE, x.astype(np.float32))
        run(ffmpeg, '-y', '-i', wav, '-map_metadata', '-1', '-c:a', 'libmp3lame', '-q:a', 3,
            '-id3v2_version', 0, '-fflags', '+bitexact', '-flags:a', '+bitexact', path)
    finally:
        wav.unlink(missing_ok=True)


def main():
    args = argparse.ArgumentParser()
    args.add_argument('--source', type=Path, default=ROOT / '.local/cello-doux')
    args.add_argument('--ffmpeg', default=ROOT / '.local/fftools/imageio_ffmpeg/binaries/ffmpeg-macos-aarch64-v9.0')
    args.add_argument('--fetch', action='store_true')
    args = args.parse_args()

    def fetch(file):
        path = args.source / file
        if not path.exists():
            urllib.request.urlretrieve(SOURCE + quote(file), path)

    with ThreadPoolExecutor(6) as pool:
        if args.fetch:
            args.source.mkdir(parents=True, exist_ok=True)
            list(pool.map(fetch, sorted({scale(midi)[0] for midi in NOTES})))
        prepared = list(pool.map(lambda midi: prepare(midi, args.source, args.ffmpeg), NOTES))
    levels = np.array([loudness(x) for x, _ in prepared])
    gains = EVEN * (levels.mean() - levels)
    gains += PEAK - max(db(np.abs(x).max()) + gain for (x, _), gain in zip(prepared, gains))

    folder = ROOT / 'public/cello'
    folder.mkdir(parents=True, exist_ok=True)
    total = 0
    print('midi durée    ko  gain  niveau K  crête  attaque  cents avant -> après')
    for midi, (x, was), gain in zip(NOTES, prepared, gains):
        path = folder / f'pizz-{midi}.mp3'
        encode(x * amp(gain), path, args.ffmpeg)
        y = decode(args.ffmpeg, path)
        size, peak, now = path.stat().st_size, db(np.abs(y).max()), cents(y, midi)
        total += size
        print(f'{midi:4} {len(y) / RATE:5.2f} {size / 1000:5.1f} {gain:5.1f} {loudness(y):9.1f} {peak:6.1f} '
              f'{onset(y) / RATE * 1000:5.1f} ms {was:+7.1f} -> {now:+.1f}')
        assert peak < -.5 and abs(now) < 6, midi
    print(f'total {total / 1000:.0f} ko')
    assert total < 1.5e6


if __name__ == '__main__':
    main()
