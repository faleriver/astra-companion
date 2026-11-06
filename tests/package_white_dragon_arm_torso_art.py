#!/usr/bin/env python3
"""Package the Rig Lab's PNG layer export as editable OpenRaster and optional PSD."""

import argparse
import io
import json
import re
import xml.etree.ElementTree as ET
from itertools import groupby
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile, ZipInfo

from PIL import Image, ImageChops


ART_SOURCE = Path(__file__).resolve().parents[1] / 'docs/white-dragon-arm-torso-v1a/art-source'
MIMETYPE = b'image/openraster'


def require(condition, message):
    if not condition:
        raise ValueError(message)


def decode_png(data):
    with Image.open(io.BytesIO(data)) as image:
        require(image.format == 'PNG' and image.mode == 'RGBA', 'Expected an RGBA PNG')
        return image.copy()


def encode_png(image):
    data = io.BytesIO()
    image.save(data, format='PNG')
    return data.getvalue()


def xml_bytes(element):
    ET.indent(element)
    return ET.tostring(element, encoding='utf-8', xml_declaration=True) + b'\n'


def layer_group(layer):
    if layer['kind'] == 'reference':
        return '原画参考'
    if layer['kind'] == 'plate':
        return '躯干与隐藏底图'
    if layer['kind'] == 'underlap':
        return '隐藏关节搭接'
    return {'left': '画面左手臂与袖', 'right': '画面右手臂与袖'}[layer['side']]


def layer_rect(layer):
    return [layer[key] for key in ('x', 'y', 'width', 'height')]


def archive_stack(layers, size):
    root = ET.Element('image', {'version': '0.0.6', 'name': 'Astra · Upper Body Articulation',
                                'w': str(size[0]), 'h': str(size[1])})
    stack = ET.SubElement(root, 'stack')
    # Rig Lab exports bottom first. OpenRaster stores the uppermost child first.
    for group, items in groupby(reversed(layers), layer_group):
        branch = ET.SubElement(stack, 'stack', {'name': group, 'isolation': 'isolate'})
        for layer in items:
            ET.SubElement(branch, 'layer', {
                'name': layer['label'], 'src': f'data/{layer["id"]}.png',
                'x': str(layer['x']), 'y': str(layer['y']), 'opacity': '1.0',
                'composite-op': 'svg:src-over',
                'visibility': 'visible' if layer['visible'] else 'hidden',
            })
    return xml_bytes(root)


def validate_archive(data, layers, pngs, reference):
    with ZipFile(io.BytesIO(data)) as archive:
        first = archive.infolist()[0]
        require(first.filename == 'mimetype' and first.compress_type == ZIP_STORED
                and archive.read(first) == MIMETYPE, 'Invalid OpenRaster mimetype')
        require(archive.testzip() is None, 'OpenRaster entry failed its CRC check')
        xml = ET.fromstring(archive.read('stack.xml'))
        size = tuple(int(xml.get(key)) for key in ('w', 'h'))
        require(xml.tag == 'image' and xml.get('version') == '0.0.6' and size == reference.size,
                'Invalid OpenRaster image dimensions or version')
        saved = list(xml.find('stack').iter('layer'))
        require(len(saved) == len(layers), 'Archive is missing source layers')
        merged = Image.new('RGBA', size)
        coverage = 0
        for node, layer in zip(reversed(saved), layers):
            image_id = layer['id']
            expected_visibility = 'visible' if layer['visible'] else 'hidden'
            require(node.get('src') == f'data/{image_id}.png' and node.get('visibility') == expected_visibility,
                    f'{image_id}: invalid archive order or visibility')
            require(node.get('composite-op') == 'svg:src-over' and node.get('opacity') == '1.0',
                    f'{image_id}: invalid blend mode or opacity')
            x, y = (int(node.get(key)) for key in ('x', 'y'))
            payload = archive.read(node.get('src'))
            require(payload == pngs[image_id], f'{image_id}: archived PNG differs from the source')
            part = decode_png(payload)
            require([x, y, *part.size] == layer_rect(layer), f'{image_id}: invalid archive offset or size')
            if layer['visible']:
                merged.alpha_composite(part, (x, y))
                coverage += sum(part.getchannel('A').histogram()[1:])
        require(merged.tobytes() == reference.tobytes(), 'Archive stack differs from the neutral reference')
        require(coverage == sum(reference.getchannel('A').histogram()[1:]), 'Visible layer pixels overlap')
        require(decode_png(archive.read('mergedimage.png')).tobytes() == merged.tobytes(),
                'Flattened OpenRaster image differs from its layer stack')
        thumbnail = archive.read('Thumbnails/thumbnail.png')
        require(max(decode_png(thumbnail).size) <= 256 and thumbnail[24] == 8 and thumbnail[28] == 0,
                'Invalid OpenRaster thumbnail')
    return coverage


def mask_svgs(layers, bindings, size):
    polygons = [(layer, bindings[layer['id']].get('outline')) for layer in layers]
    masks = {}
    for index, (layer, outline) in enumerate(polygons):
        if not outline:
            continue
        root = ET.Element('svg', {'xmlns': 'http://www.w3.org/2000/svg',
                                  'width': str(size[0]), 'height': str(size[1]),
                                  'viewBox': f'0 0 {size[0]} {size[1]}'})
        ET.SubElement(root, 'title').text = layer['label']
        ET.SubElement(root, 'desc').text = ('原图裁切坐标中的可编辑 Alpha 轮廓，黑色实形内保留像素。'
                                         '后绘制的交叠轮廓从本件扣除，原画透明度和采样边缘以对应的 parts PNG 为准。')
        definitions = ET.SubElement(root, 'defs')
        mask = ET.SubElement(definitions, 'mask', {'id': 'ownership', 'maskUnits': 'userSpaceOnUse',
                                                   'x': '0', 'y': '0', 'width': str(size[0]),
                                                   'height': str(size[1])})
        ET.SubElement(mask, 'rect', {'width': str(size[0]), 'height': str(size[1]), 'fill': 'white'})
        x, y, width, height = layer_rect(layer)
        for later, path in polygons[index + 1:]:
            other_x, other_y, other_w, other_h = layer_rect(later)
            intersects = x < other_x + other_w and other_x < x + width and y < other_y + other_h and other_y < y + height
            if path and intersects:
                ET.SubElement(mask, 'polygon', {'id': f'exclude-{later["id"]}', 'fill': 'black',
                                                'points': ' '.join(f'{px},{py}' for px, py in path)})
        ET.SubElement(root, 'polygon', {'id': layer['id'], 'fill': 'black', 'mask': 'url(#ownership)',
                                        'points': ' '.join(f'{px},{py}' for px, py in outline)})
        masks[layer['id'] + '.svg'] = xml_bytes(root)
    return masks


def white_matte(image):
    result = Image.new('RGBA', image.size, 'white')
    result.alpha_composite(image)
    return result.convert('RGB')


def build_psd(layers, pngs, reference):
    from psd_tools import PSDImage
    from psd_tools.constants import Compression
    from psd_tools.psd import PSD

    project = PSDImage.new('RGBA', reference.size, depth=8, compression=Compression.RLE)
    for name, items in groupby(layers, layer_group):
        branch = project.create_group(name='Layer Group')
        branch.name = name
        for layer in items:
            image_id = layer['id']
            part = branch.create_pixel_layer(decode_png(pngs[image_id]), name=image_id,
                                             left=layer['x'], top=layer['y'], opacity=255)
            part.name = layer['label']
            part.visible = layer['visible']

    buffer = io.BytesIO()
    project.save(buffer)
    buffer.seek(0)
    document = PSD.read(buffer)
    # PSD marks the merged transparency channel with a negative layer count.
    # Save the verified neutral composite using Photoshop's white matte.
    info = document.layer_and_mask_information.layer_info
    info.layer_count = -abs(info.layer_count)
    matte = white_matte(reference)
    alpha = reference.getchannel('A')
    document.image_data.set_data([channel.tobytes() for channel in (*matte.split(), alpha)], document.header)
    result = io.BytesIO()
    document.write(result)

    result.seek(0)
    reopened = PSDImage.open(result)
    parts = [part for group in reopened for part in group]
    require(reopened.size == reference.size and reopened.depth == 8 and len(parts) == len(layers),
            'PSD reopen did not preserve the canvas or layer count')
    merged = Image.new('RGBA', reference.size)
    for part, layer in zip(parts, layers):
        image_id = layer['id']
        x, y, width, height = layer_rect(layer)
        rgba = part.topil()
        require(part.kind == 'pixel' and part.name == layer['label'] and part.visible == layer['visible']
                and part.bbox == (x, y, x + width, y + height) and part.opacity == 255
                and rgba.mode == 'RGBA' and rgba.tobytes() == decode_png(pngs[image_id]).tobytes(),
                f'{image_id}: PSD reopen did not preserve pixels or placement')
        if part.visible:
            merged.alpha_composite(rgba, (x, y))
    require(merged.tobytes() == reference.tobytes(), 'Reopened PSD layers differ from the neutral reference')
    preview = reopened.topil()
    require(preview.mode == 'RGBA' and preview.getchannel('A').tobytes() == alpha.tobytes(),
            'PSD merged preview lost transparency')
    preview_difference = ImageChops.difference(white_matte(preview), matte)
    require(max(high for _, high in preview_difference.getextrema()) <= 1,
            'PSD merged preview exceeds 8-bit matte rounding tolerance')
    return result.getvalue()


def package(art_source, export_psd=False):
    metadata = json.loads((art_source / 'manifest.json').read_text(encoding='utf-8'))
    size = metadata['width'], metadata['height']
    require(all(type(side) is int and side > 0 for side in size), 'Invalid canvas dimensions')
    layers = sorted(metadata['layers'], key=lambda layer: layer['order'])
    bindings = {layer['id']: layer for layer in metadata['manifest']['layers']}
    require([layer['order'] for layer in layers] == list(range(len(layers))), 'Nonsequential draw order')
    pngs = {}
    merged = Image.new('RGBA', size)
    for layer in layers:
        image_id = layer['id']
        require(re.fullmatch(r'[a-z0-9][a-z0-9._-]*', image_id) and image_id not in pngs, f'Invalid layer ID: {image_id}')
        x, y, width, height = layer_rect(layer)
        require(all(type(value) is int for value in (x, y, width, height))
                and x >= 0 and y >= 0 and width > 0 and height > 0
                and x + width <= size[0] and y + height <= size[1], f'{image_id}: out-of-canvas layer')
        expected_path = f'parts/{image_id}.png'
        require(layer['path'] == expected_path and bindings[image_id]['path'] == expected_path
                and bindings[image_id]['sourceRect'] == [x, y, width, height]
                and bindings[image_id]['z'] == layer['order'], f'{image_id}: layer and binding manifest disagree')
        require(type(layer['visible']) is bool and layer['visible'] == (not layer['generated'] and layer['kind'] != 'reference'),
                f'{image_id}: neutral visibility would expose hidden material or conceal source pixels')
        data = (art_source / expected_path).read_bytes()
        part = decode_png(data)
        require(part.size == (width, height) and part.getchannel('A').getbbox() is not None,
                f'{image_id}: empty layer or unexpected PNG dimensions')
        pngs[image_id] = data
        if layer['visible']:
            merged.alpha_composite(part, (x, y))

    reference = decode_png(pngs['reference'])
    thumb = merged.copy()
    thumb.thumbnail((256, 256), Image.Resampling.LANCZOS)
    data = io.BytesIO()
    with ZipFile(data, 'w') as archive:
        archive.writestr(ZipInfo('mimetype'), MIMETYPE, ZIP_STORED)
        archive.writestr(ZipInfo('stack.xml'), archive_stack(layers, size), ZIP_DEFLATED)
        for image_id, png in pngs.items():
            archive.writestr(ZipInfo(f'data/{image_id}.png'), png, ZIP_STORED)
        archive.writestr(ZipInfo('mergedimage.png'), encode_png(merged), ZIP_STORED)
        archive.writestr(ZipInfo('Thumbnails/thumbnail.png'), encode_png(thumb), ZIP_STORED)

    payload = data.getvalue()
    coverage = validate_archive(payload, layers, pngs, reference)
    masks = mask_svgs(layers, bindings, size)
    out = art_source / 'white-dragon-arm-torso.ora'
    out.write_bytes(payload)
    mask_dir = art_source / 'masks'
    mask_dir.mkdir(exist_ok=True)
    for filename, svg in masks.items():
        (mask_dir / filename).write_bytes(svg)
    print(f'{out}: {len(layers)} editable layers, {len(masks)} SVG masks, {coverage:,} disjoint visible pixels')
    print('Recomposited layer stack and mergedimage.png match parts/reference.png exactly.')
    if export_psd:
        psd = art_source / 'white-dragon-upperbody-separation.psd'
        psd.write_bytes(build_psd(layers, pngs, reference))
        print(f'{psd}: {len(layers)} reopened RGBA layers match the source and composite exactly.')
        print('PSD preview alpha is exact. RGB difference on white is at most 1/255 after matte round-trip.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('art_source', type=Path, default=ART_SOURCE, nargs='?')
    parser.add_argument('--psd', action='store_true', help='also export a layered PSD using psd-tools 1.26.0')
    args = parser.parse_args()
    package(args.art_source, args.psd)
