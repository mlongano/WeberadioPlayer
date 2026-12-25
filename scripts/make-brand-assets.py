"""Builds the launcher icons and the intro pieces from app/assets/logo.png (needs Pillow and NumPy)."""
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw

ASSETS = Path(__file__).resolve().parent.parent / 'app' / 'assets'
NAVY = (40, 51, 79)
ART = (60, 131, 708, 540)  # headphones and text, without the rounded square

src = np.array(Image.open(ASSETS / 'logo.png').convert('RGBA')).astype(float)


def solid(values, distance, steps=3):
    """Spreads the colour of the solid pixels over the antialiased edges."""
    for _ in range(steps):
        for axis in (0, 1):
            for shift in (1, -1):
                near = np.roll(distance, shift, axis)
                better = near > distance
                distance = np.where(better, near, distance)
                values = np.where(better[..., None], np.roll(values, shift, axis), values)
    return values, distance


def cut(box):
    """Removes the navy background from a part of the logo, keeping smooth edges."""
    x0, y0, x1, y1 = box
    rgb = src[y0:y1, x0:x1, :3]
    distance = np.abs(rgb - NAVY).sum(2)
    colour, full = solid(rgb, distance)
    alpha = np.where(full > 40, np.clip(distance / np.maximum(full, 1), 0, 1), 0)
    return Image.fromarray(np.dstack([colour, alpha * 255]).round().astype('uint8'), 'RGBA')


art = cut(ART)
text = Image.new('L', art.size, 0)
draw = ImageDraw.Draw(text)
for box in ((236, 296, 532, 384), (207, 401, 561, 540)):
    draw.rectangle([box[0] - ART[0], box[1] - ART[1], box[2] - ART[0], box[3] - ART[1]], fill=255)

out = ASSETS / 'splash'
out.mkdir(exist_ok=True)
arch = art.copy()
arch.paste((0, 0, 0, 0), mask=text)
arch.save(out / 'arch.png', optimize=True)
cut((236, 296, 532, 384)).save(out / 'webe.png', optimize=True)
for letter, (left, right) in zip(['r', 'a', 'd', 'i', 'o'], [(212, 282), (291, 358), (373, 440), (453, 474), (487, 556)]):
    cut((left, 401, right, 540)).save(out / f'{letter}.png', optimize=True)

# Launchers may crop Android icons to a circle: only its 66/108 is always visible.
CANVAS = 1024
ys, xs = np.nonzero(np.array(art)[..., 3] > 20)
cx, cy = (xs.min() + xs.max()) / 2, (ys.min() + ys.max()) / 2
radius = min(np.hypot(xs - cx, ys - y).max() for y in np.linspace(cy - 60, cy + 60, 61))
cy = min(np.linspace(cy - 60, cy + 60, 61), key=lambda y: np.hypot(xs - cx, ys - y).max())
scale = CANVAS * 33 / 108 / radius
small = art.resize([round(side * scale) for side in art.size], Image.LANCZOS)
icon = Image.new('RGBA', (CANVAS, CANVAS), (0, 0, 0, 0))
icon.alpha_composite(small, (round(CANVAS / 2 - cx * scale), round(CANVAS / 2 - cy * scale)))
icon.save(ASSETS / 'icon-android.png', optimize=True)
white = Image.new('RGBA', icon.size, (255, 255, 255, 0))
white.putalpha(icon.getchannel('A'))
white.save(ASSETS / 'icon-android-mono.png', optimize=True)

# First frame of the intro, shown by the system while the app loads. Keep in sync with Intro.tsx.
UNIT = 8
bars = Image.new('RGBA', (100 * UNIT, 100 * UNIT), (0, 0, 0, 0))
draw = ImageDraw.Draw(bars)
for index, height in enumerate([28, 58, 86, 58, 28]):
    left = 50 + (index - 2) * 18 - 4
    draw.rounded_rectangle([left * UNIT, (50 - height / 2) * UNIT, (left + 8) * UNIT - 1, (50 + height / 2) * UNIT - 1], 4 * UNIT, fill=(156, 194, 232, 255))
bars.save(ASSETS / 'splash' / 'bars.png', optimize=True)
