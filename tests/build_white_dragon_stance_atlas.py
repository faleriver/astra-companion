"""Pack the registered original-art retake layers for the standing-pose renderer."""
from io import BytesIO
from pathlib import Path
from xml.etree import ElementTree
from zipfile import ZipFile

from PIL import Image


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'docs/white-dragon-body-reconstruction/review/retake/white-dragon-body.ora'
DEST = ROOT / 'apps/desktop/src/renderer/src/assets/white-dragon-stance.png'
LEFT, TOP, WIDTH, HEIGHT = 274, 631, 270, 676
GROUPS = (
    ('lower-body-lower-rear-skirt', 'lower-body-lower-lining'),
    ('lower-body-lower-skin-hidden', 'lower-body-lower-skin-original',
     'lower-left-thigh-ornament', 'lower-left-anklet'),
    ('lower-right-skin',),
    ('lower-left-shoe', 'lower-right-shoe'),
    ('lower-body-lower-apron',),
)


def continue_lining(back, lining):
    """Continue the violet fold across the short medial opening behind the knee."""
    def ease(value):
        t = max(0, min(1, value))
        return t * t * (3 - 2 * t)

    for y in range(810, 1075):
        height = ease((y - 810) / 28) * ease((1074 - y) / 28)
        donors = [lining.getpixel((x, row)) for x in (382, 386, 390, 394, 398)
                  for row in range(y - 22, y + 23, 4)]
        colors = [p for p in donors if p[3] > 212 and p[2] - p[0] > 8 and 115 < p[0] < 208]
        if not colors:
            continue
        tone = tuple(round(sum(p[channel] for p in colors) / len(colors)) for channel in range(3)) + (255,)
        for x in range(391, 435):
            amount = height * ease((x - 391) / 10) * ease((434 - x) / 9)
            original = back.getpixel((x, y))
            weight = (1 - amount) * original[3] / 255
            alpha = weight + amount
            if alpha:
                color = tuple(round((a * weight + b * amount) / alpha) for a, b in zip(original[:3], tone))
                back.putpixel((x, y), color + (round(alpha * 255),))


def main():
    atlas = Image.new('RGBA', (WIDTH * len(GROUPS), HEIGHT))
    with ZipFile(SOURCE) as source:
        stack = ElementTree.fromstring(source.read('stack.xml'))
        assert (int(stack.attrib['w']), int(stack.attrib['h'])) == (903, 1379)
        layers = {Path(layer.attrib['src']).stem: layer for layer in stack.iter('layer')}
        def registered(group):
            plate = Image.new('RGBA', (903, 1379))
            for name in group:
                layer = layers[name]
                rgba = Image.open(BytesIO(source.read(layer.attrib['src']))).convert('RGBA')
                plate.alpha_composite(rgba, (int(layer.attrib['x']), int(layer.attrib['y'])))
            return plate

        for index, group in enumerate(GROUPS):
            plate = registered(group)
            if index == 0:
                continue_lining(plate, registered(('lower-body-lower-lining',)))
            crop = plate.crop((LEFT, TOP, LEFT + WIDTH, TOP + HEIGHT))
            atlas.paste(crop, (WIDTH * index, 0))
    DEST.parent.mkdir(parents=True, exist_ok=True)
    atlas.save(DEST, optimize=True)


if __name__ == '__main__':
    main()
