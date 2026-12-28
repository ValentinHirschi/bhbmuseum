"""Master the weather sounds: .local/audio/*.wav -> public/weather/*.mp3

    python3 tools/audio/master.py [--ffmpeg PATH] [--source DIR]

Needs numpy, scipy and an ffmpeg with libmp3lame. The output is deterministic.

Each bed is made into a circular loop, then padded on both sides with its own
wrapped audio. The player loops [PAD, PAD + seconds) inside the decoded file, so
encoder delay and end padding never reach the ear. If you change PAD or a loop
length, change the matching constants in src/ambience.ts.
"""
import argparse, re, subprocess, tempfile
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from scipy.io import wavfile
from scipy.ndimage import gaussian_filter1d
from scipy.signal import butter, sosfiltfilt

ROOT = Path(__file__).resolve().parents[2]
RATE = 48000
PAD = .25
LOUDNESS = -20.   # LUFS, every bed; src/ambience.ts sets how loud each one plays
STRIKE = -2.5     # dBFS, thunder peak before encoding; leaves room for MP3 overshoot
# Multiples of .12 s: a whole number of MP3 frames, so both ends of the loop are
# encoded alike, and of samples at both 48 and 44.1 kHz.
LOOPS = {'rain': 19.44, 'wind': 17.04}
BITRATE = {'rain': '128k', 'wind': '80k', 'thunder': '96k'}

db = lambda x: 20 * np.log10(np.maximum(x, 1e-9))
amp = lambda x: 10 ** (x / 20)
rms = lambda x: np.sqrt(np.mean(np.square(x)))


def run(*args, data=None):
    return subprocess.run([str(a) for a in args], input=data, capture_output=True, check=True)


def load(path):
    rate, x = wavfile.read(path)
    assert rate == RATE and x.dtype == np.int16 and x.shape[1] == 2
    x = x / 32768
    return x - x.mean(0)


def band(x, low=None, high=None, order=2):
    # Zero phase, so the effective slope is twice the order.
    if low: x = sosfiltfilt(butter(order, low, 'high', fs=RATE, output='sos'), x, axis=0)
    if high: x = sosfiltfilt(butter(order, high, fs=RATE, output='sos'), x, axis=0)
    return x


def shelf(x, hz, low=0., high=0.):
    """Gentle zero-phase tilt: gains in dB well below and well above hz."""
    f = np.fft.rfftfreq(len(x), 1 / RATE)
    up = 1 / (1 + (hz / np.maximum(f, 1e-3)) ** 2)
    return np.fft.irfft(np.fft.rfft(x, axis=0) * amp(low + (high - low) * up)[:, None], len(x), axis=0)


def level(x, amount, seconds=1.5):
    """Undo part of the slow level drift. Far too slow to pump."""
    block = RATE // 100
    power = np.mean(x[:len(x) // block * block].reshape(-1, block, 2) ** 2, 1)
    power = gaussian_filter1d(power, seconds * 100, axis=0, mode='nearest')
    power = np.stack([np.interp(np.arange(len(x)) / block - .5, np.arange(len(p)), p) for p in power.T], 1)
    return x * (np.mean(power) / power) ** (amount / 2)


def circular(x, seconds, fade):
    """Loop of the given length whose end runs on into its own start."""
    n, f = round(seconds * RATE), round(fade * RATE)
    assert len(x) >= n + f, (len(x) / RATE, seconds + fade)
    t = np.linspace(0, np.pi / 2, f)[:, None]
    out = x[:n].copy()
    out[:f] = x[:f] * np.sin(t) + x[n:n + f] * np.cos(t)
    return out


def loudness(ffmpeg, x):
    raw = x.astype('<f4').tobytes()
    log = run(ffmpeg, '-hide_banner', '-nostats', '-f', 'f32le', '-ar', RATE, '-ac', 2, '-i', '-',
              '-af', 'ebur128', '-f', 'null', '-', data=raw).stderr.decode()
    return float(re.findall(r'I:\s+(-?[\d.]+) LUFS', log)[-1])


def rain(x):
    x = level(band(x[round(.15 * RATE):-round(.1 * RATE)], 90, 13000), .8)
    return circular(x, LOOPS['rain'], 3)


def wind(x):
    # Above about 2 kHz the source is steady hiss, not wind. The last second is
    # a fade-out. Keep some of the swell, but not enough to hear it come round.
    x = band(x[round(.15 * RATE):round(20.45 * RATE)], 55, 1900)
    x = level(shelf(x, 220, low=-5), .6)
    return circular(x, LOOPS['wind'], 3.2)


def thunder(x):
    # The strike is at 4.3 s. The source is nearly all below 250 Hz, which small
    # speakers cannot play, so tilt it up and add a little saturation.
    x = band(x[round(4.24 * RATE):], 38, 2600)
    x = shelf(x, 420, low=-3, high=9)
    x = np.tanh(2.2 * x / np.abs(x).max())
    fade_in, fade_out = round(.03 * RATE), round(2.6 * RATE)
    x[:fade_in] *= np.sin(np.linspace(0, np.pi / 2, fade_in))[:, None] ** 2
    x[-fade_out:] *= np.cos(np.linspace(0, np.pi / 2, fade_out))[:, None] ** 2
    return x - x.mean(0) * np.hanning(len(x))[:, None] * 2


def report(name, y, period):
    """Measure the decoded file, and for a bed the join the player will make."""
    lines = []
    lines.append(f'{name}: {len(y) / RATE:.3f} s  peak {db(np.abs(y).max()):.1f} dBFS  '
          f'rms {db(rms(y)):.1f}  dc {np.abs(y.mean(0)).max():.1e}  clipped {(np.abs(y) >= .999).sum()}')
    assert db(np.abs(y).max()) <= -1.5
    if not period: return lines
    a, n, w = round(PAD * RATE), round(period * RATE), round(.05 * RATE)
    b = a + n
    looped = np.concatenate([y[a:b], y[a:a + 2 * RATE]])
    step = np.abs(np.diff(looped, axis=0)).max(1)
    curve = np.abs(np.diff(looped, 2, axis=0)).max(1)
    match = np.corrcoef(y[a - w:a + w].ravel(), y[b - w:b + w].ravel())[0, 1]
    error = db(rms(y[a - w:a + w] - y[b - w:b + w]) / rms(y[b - w:b + w]))
    around = [round(float(db(rms(looped[n + i * w:n + (i + 1) * w]))), 1) for i in range(-3, 3)]
    blocks = looped[:n // w * w].reshape(-1, w, 2)
    levels = db(np.sqrt((blocks ** 2).mean((1, 2))))
    lines.append(f'  seam step {step[n - 1]:.5f} ({(step < step[n - 1]).mean():.0%} percentile, max {step.max():.5f}), '
          f'curvature {(curve < curve[n - 2:n].max()).mean():.0%} percentile')
    lines.append(f'  audio either side of loopStart and loopEnd: correlation {match:.5f}, difference {error:.1f} dB')
    lines.append(f'  50 ms levels across seam {around}; whole loop {levels.min():.1f}..{levels.max():.1f}')
    assert match > .98 and step[n - 1] <= step.max()
    return lines


def master(name, source, ffmpeg):
    x = {'rain': rain, 'wind': wind, 'thunder': thunder}[name](load(source / f'{name}.wav'))
    period = LOOPS.get(name)
    if period:
        x *= amp(LOUDNESS - loudness(ffmpeg, np.tile(x, (2, 1))))
    else:
        x *= amp(STRIKE) / np.abs(x).max()
    lufs = loudness(ffmpeg, x)
    if period:
        pad = round(PAD * RATE)
        x = np.concatenate([x[-pad:], x, x[:pad]])
    path = ROOT / f'public/weather/{name}.mp3'
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as temp:
        wavfile.write(f'{temp}/in.wav', RATE, x.astype(np.float32))
        run(ffmpeg, '-y', '-i', f'{temp}/in.wav', '-map_metadata', '-1', '-c:a', 'libmp3lame', '-b:a', BITRATE[name],
            '-reservoir', 0, '-id3v2_version', 0, '-fflags', '+bitexact', '-flags:a', '+bitexact', path)
    decoded = run(ffmpeg, '-i', path, '-f', 'f32le', '-ac', 2, '-ar', RATE, '-').stdout
    size = path.stat().st_size
    head = f'\n{path.relative_to(ROOT)} {size / 1000:.0f} kB  {lufs:.1f} LUFS'
    return size, '\n'.join([head, *report(name, np.frombuffer(decoded, '<f4').reshape(-1, 2), period)])


def main():
    args = argparse.ArgumentParser()
    args.add_argument('--source', type=Path, default=ROOT / '.local/audio')
    args.add_argument('--ffmpeg', default=ROOT / '.local/fftools/imageio_ffmpeg/binaries/ffmpeg-macos-aarch64-v9.0')
    args = args.parse_args()
    with ProcessPoolExecutor(4) as pool:
        jobs = [pool.submit(master, name, args.source, args.ffmpeg) for name in BITRATE]
        results = [job.result() for job in jobs]
    print(*(text for _, text in results), sep='\n')
    print(f'\ntotal {sum(size for size, _ in results) / 1000:.0f} kB')


if __name__ == '__main__':
    main()
