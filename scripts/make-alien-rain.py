#!/usr/bin/env python3
"""Makes what falls on other worlds sound of there, out of home's rain and thunder in public/sfx (gen-sfx.mjs): no credits.

Needs Spotify's Pedalboard (GPLv3; a tool only, nothing of it ships) and numpy, in an environment of its own:
  python3 -m venv /tmp/pb && /tmp/pb/bin/pip install pedalboard numpy
  /tmp/pb/bin/python scripts/make-alien-rain.py [id ...]
Then `node scripts/gen-sfx.mjs --dry-run` writes them into public/sfx/index.json.
"""
import sys
from pathlib import Path

import numpy as np
from pedalboard import (
    Chorus, Delay, HighpassFilter, LadderFilter, LowpassFilter, Pedalboard, Phaser, PitchShift, Reverb,
)
from pedalboard.io import AudioFile

SFX = Path(__file__).resolve().parent.parent / "public/sfx"


def db(x):
    return 20 * np.log10(np.sqrt(np.mean(x**2)) + 1e-12)


def wide(k):
    """Stereo width: the difference of the two sides, times k."""
    def f(x, sr):
        m, s = (x[0] + x[1]) / 2, (x[0] - x[1]) / 2 * k
        return np.stack([m + s, m - s])
    return f


def drift(rate, much):
    """Wanders slowly from ear to ear."""
    def f(x, sr):
        p = much * np.sin(2 * np.pi * rate * np.arange(x.shape[1]) / sr)
        return np.stack([x[0] * np.sqrt(1 - p), x[1] * np.sqrt(1 + p)])
    return f


def wah(rate, lo, hi, wet, resonance=0.55):
    """A band that sweeps up and down, a little apart in the two ears."""
    def f(x, sr):
        out = np.empty_like(x)
        n = 256
        for ch in range(2):
            band = LadderFilter(LadderFilter.Mode.BPF12, cutoff_hz=lo, resonance=resonance)
            for i in range(0, x.shape[1], n):
                u = 0.5 - 0.5 * np.cos(2 * np.pi * rate * i / sr + ch * 0.9)
                band.cutoff_hz = float(lo * (hi / lo) ** u)
                out[ch, i : i + n] = band(x[ch : ch + 1, i : i + n], sr, reset=False)[0]
        return x * (1 - wet) + out * wet * 2
    return f


def pingpong(sec, feedback, wet):
    """Echoes that go from ear to ear."""
    def f(x, sr):
        d, out = int(sec * sr), x.copy()
        e = x.mean(0)
        for k in range(1, 7):
            if d * k >= x.shape[1]:
                break
            out[k % 2, d * k :] += e[: -d * k] * wet * feedback ** (k - 1)
        return out
    return f


def flanger(rate, wet=0.5, feedback=0.6):
    return Chorus(rate_hz=rate, depth=0.35, centre_delay_ms=2.5, feedback=feedback, mix=wet)


def hall(wet, damping=0.5):
    return Reverb(room_size=0.92, damping=damping, wet_level=wet, dry_level=1 - wet, width=1)


# Warm air over an endless sea: home's rain, softened and set in a great space.
SEA = [Chorus(rate_hz=0.25, depth=0.3, centre_delay_ms=14, feedback=0.15, mix=0.45), hall(0.28), wide(1.05)]
# id: from, how loud (dB), what is done to it
MADE = {
    "nat_thalassa_rain_lo": ("nat_rain_lo", -34, SEA),
    "nat_thalassa_rain_hi": ("nat_rain_hi", -24, SEA),
    "nat_thalassa_rain_water_lo": ("nat_rain_water_lo", -34, SEA),
    "nat_thalassa_rain_water_hi": ("nat_rain_water_hi", -24, SEA),
    # Violet flakes sinking through very thick air: low, dull, turning in on itself.
    "nat_nimbus_fall": ("nat_rain_snow", -30, [
        PitchShift(-7), LowpassFilter(2200), flanger(0.1, 0.6, 0.7), hall(0.35, 0.8), drift(0.05, 0.35), wide(0.95)]),
    # Green flakes that fizz as they land: a slow wah, and echoes from ear to ear.
    "nat_nebula_fall": ("nat_rain_puddles", -30, [
        PitchShift(3), wah(0.15, 500, 4500, 0.75), pingpong(0.31, 0.5, 0.4), hall(0.25)]),
    # Dust sifting down in thin air: no low end, hollow, a short slap off the canyon walls.
    "nat_ochre_fall": ("nat_rain_sand", -32, [
        HighpassFilter(900), HighpassFilter(900), Phaser(rate_hz=0.12, depth=0.7, centre_frequency_hz=1800, feedback=0.4, mix=0.5),
        Delay(delay_seconds=0.17, feedback=0.25, mix=0.25), drift(0.1, 0.3)]),
    # Hard snow on ice: small, high and glassy, in a wide cold room.
    "nat_rime_fall": ("nat_rain_snow", -32, [
        PitchShift(7), HighpassFilter(1400), Chorus(rate_hz=0.6, depth=0.2, centre_delay_ms=8, mix=0.4), pingpong(0.23, 0.45, 0.3),
        hall(0.4, 0.1), wide(0.95)]),
    # Nebula's thunder: it swirls, and goes on and on.
    "nat_call_storm": ("nat_call_thunder", -28, [
        PitchShift(-3), flanger(0.35, 0.6, 0.75), wah(0.4, 90, 900, 0.5), pingpong(0.43, 0.55, 0.5), hall(0.4), wide(0.95)]),
}


def make(src, dest, level, steps):
    with AudioFile(str(src)) as a:
        x, sr = a.read(a.frames), a.samplerate
    if x.shape[0] == 1:
        x = np.repeat(x, 2, 0)
    n = x.shape[1]
    x = x * 10 ** ((-24 - db(x)) / 20)  # (the effects are set for one loudness)
    once = "call" in dest.name
    # A bed goes round: a second turn, so that it begins with the echoes of its end. A call has time for its echoes.
    x = np.concatenate([x, np.zeros((2, 3 * sr), x.dtype) if once else x], 1).astype(np.float32)
    for s in steps:
        x = (s(x, sr) if callable(s) and not hasattr(s, "process") else Pedalboard([s])(x, sr)).astype(np.float32)
    if once:
        x[:, -sr:] *= np.linspace(1, 0, sr, dtype=np.float32)
    else:
        x = x[:, n:]
    x *= 10 ** ((level - db(x)) / 20)
    x *= min(1, 0.95 / np.abs(x).max())
    with AudioFile(str(dest), "w", sr, 2, quality="96 kbps") as o:
        o.write(x)
    print(f"{dest.name}: {x.shape[1] / sr:.1f} s, {db(x):.0f} dB")


for id_, (src, level, steps) in MADE.items():
    if sys.argv[1:] and id_ not in sys.argv[1:]:
        continue
    if "call" in id_:
        for i in (1, 2, 3):
            make(SFX / f"{src}_{i}.mp3", SFX / f"{id_}_{i}.mp3", level, steps)
    else:
        make(SFX / f"{src}.mp3", SFX / f"{id_}.mp3", level, steps)
