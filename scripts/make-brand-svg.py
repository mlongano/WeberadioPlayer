# /// script
# dependencies = ["skia-pathops", "fonttools", "pillow"]
# ///
"""Builds the SVG icons in app/assets/svg from logo-originale.svg. Run: uv run scripts/make-brand-svg.py

Shapes and colours follow make-brand-assets.py, which makes the PNG icons used by the app: run that one first.
"""
import re
from pathlib import Path

import pathops
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.svgLib.path import parse_path
from PIL import Image

ASSETS = Path(__file__).resolve().parent.parent / 'app' / 'assets'
OUT = ASSETS / 'svg'
LOGO = (OUT / 'logo-originale.svg').read_text()


def number(value):
    return f'{value:.2f}'.rstrip('0').rstrip('.')


def read(element):
    """All the shapes of an element of the logo, as one path."""
    block = re.search(rf'<g id="{element}".*?</g>|<path id="{element}".*?/>', LOGO, re.S).group(0)
    path = pathops.Path()
    for data in re.findall(r' d="([^"]+)"', block):
        shape = pathops.Path(fillType=pathops.FillType.EVEN_ODD)
        parse_path(data, shape.getPen())
        path = join(path, shape)
    return path


def join(*paths, how=pathops.PathOp.UNION):
    result = paths[0]
    for path in paths[1:]:
        result = pathops.op(result, path, how)
    return result


def polygon(*points):
    path = pathops.Path()
    pen = path.getPen()
    pen.moveTo(points[0])
    for point in points[1:]:
        pen.lineTo(point)
    pen.closePath()
    return path


def box(x0, y0, x1, y1):
    return polygon((x0, y0), (x1, y0), (x1, y1), (x0, y1))


def dome(cx, spring, rx, ry, bottom):
    """Half ellipse with straight sides down to `bottom`."""
    k = .5522847
    path = pathops.Path()
    pen = path.getPen()
    pen.moveTo((cx - rx, bottom))
    pen.lineTo((cx - rx, spring))
    pen.curveTo((cx - rx, spring - k * ry), (cx - k * rx, spring - ry), (cx, spring - ry))
    pen.curveTo((cx + k * rx, spring - ry), (cx + rx, spring - k * ry), (cx + rx, spring))
    pen.lineTo((cx + rx, bottom))
    pen.closePath()
    return path


def band(cx, spring, outer, inner, bottom):
    return join(dome(cx, spring, *outer, bottom), dome(cx, spring, *inner, bottom), how=pathops.PathOp.DIFFERENCE)


def outline(path, width):
    line = pathops.Path(path)
    line.stroke(width, pathops.LineCap.ROUND_CAP, pathops.LineJoin.ROUND_JOIN, 4)
    line.convertConicsToQuads()
    line.simplify()
    return line


def move(path, matrix):
    moved = pathops.Path()
    path.draw(TransformPen(moved.getPen(), matrix))
    return moved


def data(path):
    pen = SVGPathPen(None, ntos=number)
    path.draw(pen)
    return pen.getCommands()


# The logo for small sizes, in the coordinates of the logo (768 x 768).
original = read('cuffie')
waves = join(original, join(box(100, 393, 668, 768), box(0, 461, 768, 768)), how=pathops.PathOp.INTERSECTION)
headphones = join(waves, band(384, 409, (320, 320), (306.5, 284), 467))
headphones = join(headphones, outline(headphones, 5))
radio = read('radio')
radio = join(radio, outline(radio, 5))
webe = move(read('webe'), (1.12, 0, 0, 1.12, 384 * -.12, 384 * -.12))
bounds = join(headphones, radio, webe).bounds

GRADIENTS = '''    <linearGradient id="cuffie" gradientUnits="userSpaceOnUse" x1="60" y1="0" x2="708" y2="0">
      <stop offset=".065" stop-color="#92c6f6"/>
      <stop offset=".44" stop-color="#fff"/>
      <stop offset=".56" stop-color="#fff"/>
      <stop offset=".935" stop-color="#92c6f6"/>
    </linearGradient>
    <linearGradient id="radio" gradientUnits="userSpaceOnUse" x1="0" y1="394" x2="0" y2="516">
      <stop offset="0" stop-color="#d5e9fb"/>
      <stop offset="1" stop-color="#acd3f7"/>
    </linearGradient>'''
BACKGROUND = '''    <linearGradient id="sfondo" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#28599e"/>
      <stop offset="1" stop-color="#1a3462"/>
    </linearGradient>'''
GREY = GRADIENTS.replace('#92c6f6', '#bebebe').replace('#d5e9fb', '#e6e6e6').replace('#acd3f7', '#cdcdcd')


def art(png, colours=('url(#cuffie)', '#fff', 'url(#radio)')):
    """The logo placed as in the PNG icon with a transparent background."""
    x0, y0, x1, y1 = Image.open(ASSETS / png).getchannel('A').point(lambda value: 255 * (value > 127)).getbbox()
    scale = (x1 - x0) / (bounds[2] - bounds[0])
    x = (x0 + x1) / 2 - scale * (bounds[0] + bounds[2]) / 2
    y = (y0 + y1) / 2 - scale * (bounds[1] + bounds[3]) / 2
    shapes = ''.join(f'\n    <path fill="{colour}" d="{data(path)}"/>' for path, colour in zip((headphones, webe, radio), colours))
    return f'  <g transform="translate({number(x)} {number(y)}) scale({scale:.4f})">{shapes}\n  </g>\n'


def save(name, title, body, defs='', view='0 0 1024 1024'):
    defs = f'  <defs>\n{defs}\n  </defs>\n' if defs else ''
    (OUT / name).write_text(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{view}">\n  <title>{title}</title>\n{defs}{body}</svg>\n')


square = '  <rect width="1024" height="1024" fill="{}"/>\n'
both = f'{BACKGROUND}\n{GRADIENTS}'
save('icona-iphone-ipad.svg', 'WeBe Radio, iPhone e iPad', square.format('url(#sfondo)') + art('icon-ios-dark.png'), both)
save('icona-iphone-ipad-scura.svg', 'WeBe Radio, iPhone e iPad, Home scura', art('icon-ios-dark.png'), GRADIENTS)
save('icona-iphone-ipad-colorata.svg', 'WeBe Radio, iPhone e iPad, Home colorata', square.format('#000') + art('icon-ios-dark.png'), GREY)
save('icona-google-play.svg', 'WeBe Radio, pagina di Google Play', square.format('url(#sfondo)') + art('icon-ios-dark.png'), both)

# Android shows the central 72/108 of its layers, cut by the launcher (here a circle).
edge = 1024 * 18 / 108
seen = 1024 - 2 * edge
circle = f'  <circle cx="512" cy="512" r="{number(seen / 2)}" fill="url(#sfondo)"/>\n'
save('icona-android.svg', 'WeBe Radio, Android', circle + art('icon-android.png'), both, ' '.join(map(number, (edge, edge, seen, seen))))
save(
    'icona-android-sfondo.svg', 'WeBe Radio, Android, livello di sfondo', square.format('url(#sfondo)'),
    BACKGROUND.replace('x1="0" y1="0" x2="0" y2="1"', f'gradientUnits="userSpaceOnUse" x1="0" y1="{number(edge)}" x2="0" y2="{number(edge + seen)}"'),
)
save('icona-android-primo-piano.svg', 'WeBe Radio, Android, livello del logo', art('icon-android.png'), GRADIENTS)
save('icona-android-un-colore.svg', 'WeBe Radio, Android, un colore', art('icon-android-mono.png', ('#000',) * 3))

# Notifications: same shape as in make-brand-assets.py, on a 24 x 24 grid.
WAVE = [(1.2, 13.6), (1.1, 16.9), (3.3, 16.9), (4, 12.8), (5.1, 20.2), (6.2, 12.8), (7.3, 20.2), (8.4, 12.8)]
shape = band(12, 13.8, (11.4, 11.4), (10.2, 9.4), 13.81)
for side in (lambda x: x, lambda x: 24 - x):
    wave = pathops.Path()
    pen = wave.getPen()
    pen.moveTo((side(WAVE[0][0]), WAVE[0][1]))
    for x, y in WAVE[1:]:
        pen.lineTo((side(x), y))
    pen.endPath()
    shape = join(shape, outline(wave, 1.15))
save('icona-notifiche.svg', 'WeBe Radio, notifiche', f'  <path fill="#000" d="{data(shape)}"/>\n', view='0 0 24 24')
