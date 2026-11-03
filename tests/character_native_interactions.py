"""Opt-in mouse regression on the exact owned Astra window, without tools/audio."""
import argparse
import json
import time
from pet_gui_live import OwnWindow, status, until, ROOT


def capture(name):
    from polish_native_capture import OwnedX11, owned_state, process_identity
    from character_native_emoji_capture import OwnChat
    time.sleep(.9)
    target = ROOT / 'tests' / name
    current = status(); pid = current['pid']; window = current['pet']['native_window_id']
    if current['pet']['chatOpen']:
        reader = OwnChat((pid, window, process_identity(pid)))
    else:
        _, identity = owned_state(); reader = OwnedX11(identity)
    try:
        pixels, _ = reader.capture(); pixels.save(target)
    finally:
        reader.close()
    histogram = pixels.getchannel('A').histogram()
    assert sum(histogram[:8]) > pixels.width * pixels.height * .1
    return {'file': str(target.relative_to(ROOT)), 'size': list(pixels.size),
            'transparent_pixels': sum(histogram[:8])}


def run():
    initial = until(lambda s: s['ready'] and s['live2d_first_frame'])
    assert initial['pet']['mode'] == 'pet' and not initial['pet']['chatOpen']
    window = OwnWindow(); records = []
    records.append({'case': 'transparent_character_and_vector_toolbar', 'passed': True,
                    **capture('character_collapsed.png')})
    window.click(10, 220); assert not status()['pet']['chatOpen']
    records.append({'case': 'transparent_pixel_does_not_open_chat', 'passed': True})
    window.click(160, 240); expanded = until(lambda s: s['pet']['chatOpen'])
    assert expanded['pid'] == initial['pid']
    records.append({'case': 'character_opens_same_session_and_compact_chat', 'passed': True,
                    **capture('character_chat.png')})
    size = expanded['pet']['actual_bounds']
    window.click(size['width'] - 225, size['height'] - 26)
    until(lambda s: not s['pet']['chatOpen'])
    before = status()['pet']['actual_bounds']; left, top, sx, sy = window.geometry()
    window.send(4, 160, 240, delay=0)
    window.send(6, 140, 230, root_point=(left + 140 * sx, top + 230 * sy), delay=0)
    window.send(5, 140, 230, root_point=(left + 140 * sx, top + 230 * sy), delay=0)
    moved = until(lambda s: s['pet']['actual_bounds']['x'] != before['x'])
    after = moved['pet']['actual_bounds']
    assert abs(after['x'] - (before['x'] - 20)) < 3
    assert abs(after['y'] - (before['y'] - 10)) < 3
    assert not moved['pet']['chatOpen']
    records.append({'case': 'drag_moves_native_window_without_opening_chat', 'passed': True,
                    'before': before, 'after': after})
    result = {'passed': True, 'cases': len(records), 'records': records,
              'scope': 'XSendEvent only to owned native Astra window; same-session open/close, real alpha and drag. No production memory, microphone, voice setting or command approval changed. Not physical human input acceptance.'}
    (ROOT / 'tests/character_native_interactions_results.json').write_text(json.dumps(result, indent=2) + '\n')
    print(json.dumps(result))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__); parser.add_argument('--run', action='store_true')
    if parser.parse_args().run: run()
    else: print('Read-only plan; --run clicks and drags only the owned Astra pet and captures only that owned native window.')
