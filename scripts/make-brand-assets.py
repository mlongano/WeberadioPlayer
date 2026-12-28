"""Builds the launcher icons and the intro pieces from app/assets/logo.png (needs Pillow and NumPy)."""
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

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

# App icons: the logo with lighter colours and slightly thicker lines, readable at small sizes.
WHITE = (255, 255, 255)
SIDES = (146, 198, 246)  # headphones, away from the centre
RADIO = (172, 211, 247)
TOP, BOTTOM = (37, 85, 154), (26, 52, 98)
WIDE = 1560


def blend(first, second, amount):
    amount = np.clip(amount, 0, 1)[..., None]
    return np.array(first) * (1 - amount) + np.array(second) * amount


def icon_art():
    alpha = art.getchannel('A')
    alpha = alpha.crop(alpha.point(lambda value: 255 * (value > 20)).getbbox())
    alpha = alpha.resize((WIDE, round(alpha.height * WIDE / alpha.width)), Image.LANCZOS)
    pad = 12
    plain = Image.new('L', (alpha.width + 2 * pad, alpha.height + 2 * pad), 0)
    plain.paste(alpha, (pad, pad))
    thick = plain.filter(ImageFilter.MaxFilter(13))
    y, x = np.mgrid[:plain.height, :plain.width]
    u, v = (x - pad) / alpha.width, (y - pad) / alpha.height
    webe = (v > .37) & (v < .64) & (u > .25) & (u < .75)
    radio = (v > .64) & (u > .232) & (u < .772)
    colour = blend(WHITE, SIDES, (np.abs(u - .5) * 2 - .12) / .75)
    colour[radio] = blend((np.array(RADIO) + WHITE) / 2, RADIO, (v - .64) / .3)[radio]
    colour[webe] = WHITE
    # The small letters of "WeBe" would fill up if thickened.
    opacity = np.where(webe, np.array(plain), np.array(thick))
    return Image.fromarray(np.dstack([colour, opacity]).round().astype('uint8'), 'RGBA')


def background(size, inset=0):
    """Vertical gradient with a slight glow; launchers hide `inset` pixels on each side."""
    y, x = np.mgrid[:size, :size]
    u, v = ((axis - inset) / (size - 2 * inset) for axis in (x, y))
    glow = 6 * np.exp(-(((u - .5) / .45) ** 2 + ((v - .2) / .4) ** 2))[..., None]
    return Image.fromarray((blend(TOP, BOTTOM, v) + glow * (.6, .9, 1.2)).round().astype('uint8'), 'RGB')


def centred(size, scale, cx, cy):
    small = shaded.resize([round(side * scale) for side in shaded.size], Image.LANCZOS)
    layer = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    layer.alpha_composite(small, (round(size / 2 - cx * scale), round(size / 2 - cy * scale)))
    return layer


CANVAS = 1024
shaded = icon_art()
ys, xs = np.nonzero(np.array(shaded)[..., 3] > 20)
cx, middle = (xs.min() + xs.max()) / 2, (ys.min() + ys.max()) / 2
reach = {y: np.hypot(xs - cx, ys - y).max() for y in np.linspace(middle - 150, middle + 150, 61)}
cy = min(reach, key=reach.get)

# Launchers may crop Android icons to a circle: only its 66/108 is always visible.
icon = centred(CANVAS, CANVAS * 33 / 108 / reach[cy], cx, cy)
icon.save(ASSETS / 'icon-android.png', optimize=True)
background(CANVAS, CANVAS * 18 / 108).save(ASSETS / 'icon-android-background.png', optimize=True)
white = Image.new('RGBA', icon.size, WHITE + (0,))
white.putalpha(icon.getchannel('A'))
white.save(ASSETS / 'icon-android-mono.png', optimize=True)

# iOS rounds the corners by itself and wants no transparency.
ios = background(CANVAS)
layer = centred(CANVAS, CANVAS * .82 / WIDE, cx, middle)
ios.paste(layer, mask=layer)
ios.save(ASSETS / 'icon-ios.png', optimize=True)

# Google Play page: uploaded by hand in the Play Console, which rounds the corners.
store = ASSETS.parent.parent / 'store-assets'
store.mkdir(exist_ok=True)
ios.resize((512, 512), Image.LANCZOS).convert('RGBA').save(store / 'play-icon-512.png', optimize=True)

# Android notifications use only the shape, about 24 px wide: the headphones of the logo, redrawn with larger waves.
GRID, FINE = 24, 80
mark = Image.new('L', (GRID * FINE, GRID * FINE), 0)
draw = ImageDraw.Draw(mark)
HALF = GRID * FINE // 2
for (rx, top), fill in (((11.4, 3.4), 255), ((10.2, 5.4), 0)):
    draw.ellipse([(12 - rx) * FINE, top * FINE, (12 + rx) * FINE, (27.6 - top) * FINE], fill=fill)
draw.rectangle([0, 13.8 * FINE, GRID * FINE, GRID * FINE], fill=0)
WAVE = [(1.2, 13.6), (1.1, 16.9), (3.3, 16.9), (4, 12.8), (5.1, 20.2), (6.2, 12.8), (7.3, 20.2), (8.4, 12.8)]
points = [(x * FINE, y * FINE) for x, y in WAVE]
draw.line(points, fill=255, width=round(1.15 * FINE), joint='curve')
for x, y in points:
    draw.circle((x, y), .575 * FINE, fill=255)
left = mark.crop((0, 0, HALF, GRID * FINE))
mark.paste(left.transpose(Image.Transpose.FLIP_LEFT_RIGHT), (HALF, 0))
mark = mark.resize((96, 96), Image.LANCZOS)
notification = Image.new('RGBA', mark.size, WHITE + (0,))
notification.putalpha(mark)
notification.save(ASSETS / 'icon-notification.png', optimize=True)
# expo-audio always shows Media3's play symbol while playing: a drawable of the app with the same name replaces it.
for name in ('ic_auto_notification', 'media3_icon_circular_play'):
    notification.save(ASSETS.parent.parent / 'plugins' / 'android-auto' / 'drawable' / f'{name}.png', optimize=True)

# First frame of the intro, shown by the system while the app loads. Keep in sync with Intro.tsx.
UNIT = 8
bars = Image.new('RGBA', (100 * UNIT, 100 * UNIT), (0, 0, 0, 0))
draw = ImageDraw.Draw(bars)
for index, height in enumerate([28, 58, 86, 58, 28]):
    left = 50 + (index - 2) * 18 - 4
    draw.rounded_rectangle([left * UNIT, (50 - height / 2) * UNIT, (left + 8) * UNIT - 1, (50 + height / 2) * UNIT - 1], 4 * UNIT, fill=(156, 194, 232, 255))
bars.save(ASSETS / 'splash' / 'bars.png', optimize=True)
