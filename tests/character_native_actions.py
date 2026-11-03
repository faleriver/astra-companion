"""Explicit local gesture-menu check on the exact owned Astra X11 window.

Default is a read-only plan. --run sends mouse events only to the collapsed
Astra pet, captures that owned window, and never requests AI/audio/Core actions.
The first menu item's logical coordinates can be overridden after visual review.
"""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
import time

from pet_gui_live import OwnWindow, status, until
from polish_native_capture import ROOT, OwnedX11, owned_state, difference


def menu_roi(size, logical_size):
    """Broad visible menu area, including the existing narrow-window rule."""
    width, height = logical_size
    right = 12 if width <= 340 else 38
    sx, sy = size[0] / width, size[1] / height
    return tuple(round(value) for value in (
        max(0, width - right - 244) * sx, max(0, height - 380) * sy,
        (width - right) * sx, (height - 54) * sy))


def run(args):
    from PIL import ImageChops
    initial = until(lambda value: value.get('ready') and value.get('live2d_first_frame'))
    assert initial['pet']['mode'] == 'pet' and not initial['pet']['chatOpen'], 'COLLAPSED_PET_REQUIRED'
    state, identity = owned_state()
    x11 = OwnedX11(identity)
    mouse = OwnWindow()
    assert mouse.pid == identity[0] and mouse.window == identity[1], 'INPUT_CAPTURE_IDENTITY_MISMATCH'
    bounds = state['pet']['actual_bounds']; width, height = bounds['width'], bounds['height']
    trigger = (width - 184, height - 26)
    # With the current 244px menu and natural mode, the first row is near y=165
    # in a 460px pet. It is parameterized because fonts can alter menu height.
    first = (args.first_item_x if args.first_item_x is not None else width / 2,
             args.first_item_y if args.first_item_y is not None else height - 295)
    assert 0 <= first[0] < width and 0 <= first[1] < height, 'ITEM_COORDINATES_OUT_OF_BOUNDS'
    menu_open = False
    try:
        before, _ = x11.capture()
        mouse.click(*trigger); menu_open = True; time.sleep(.2)
        assert not status()['pet']['chatOpen'], 'MENU_TRIGGER_OPENED_CHAT'
        menu, menu_metadata = x11.capture()
        roi = menu_roi(menu.size, (width, height))
        opening = difference(before, menu, roi)
        newly_opaque = ImageChops.multiply(
            before.getchannel('A').crop(roi).point(lambda value: 255 if value < 16 else 0),
            menu.getchannel('A').crop(roi).point(lambda value: 255 if value > 200 else 0))
        menu_pixels = newly_opaque.histogram()[255]
        assert menu_pixels > 1000, 'MENU_NOT_OBSERVED'
        menu_path = ROOT / 'tests/character_actions_menu.png'; menu.save(menu_path)
        mouse.click(*first); time.sleep(.1)
        assert not status()['pet']['chatOpen'], 'ACTION_CLICK_OPENED_CHAT'
        first_frame, first_metadata = x11.capture()
        closing = difference(menu, first_frame, roi)
        removed = ImageChops.multiply(newly_opaque, first_frame.getchannel('A').crop(roi).point(
            lambda value: 255 if value < 32 else 0)).histogram()[255]
        assert removed > menu_pixels * .6, 'MENU_DID_NOT_CLOSE_AFTER_SELECTION'
        menu_open = False
        frames = [first_frame]; metadata = [first_metadata]; times = [time.monotonic()]
        for _ in range(2):
            time.sleep(.6)
            frame, info = x11.capture(); assert frame.size == first_frame.size, 'WINDOW_SIZE_CHANGED'
            frames.append(frame); metadata.append(info); times.append(time.monotonic())
        records = []
        for index, (frame, info) in enumerate(zip(frames, metadata), 1):
            path = ROOT / 'tests' / f'character_action_frame_{index}.png'; frame.save(path)
            records.append({'file': str(path.relative_to(ROOT)), **info})
        pixel_width, pixel_height = first_frame.size
        character_roi = (round(pixel_width * .15), round(pixel_height * .14),
                         round(pixel_width * .85), round(pixel_height * .89))
        changes = [difference(frames[index - 1], frames[index], character_roi)
                   for index in range(1, len(frames))]
        owned_state(identity)
        result = {
            'passed': True, 'timestamp_utc': datetime.now(timezone.utc).isoformat(),
            'pid': identity[0], 'native_window_id': identity[1],
            'trigger_logical_coordinates': list(trigger), 'first_item_logical_coordinates': list(first),
            'menu_screenshot': str(menu_path.relative_to(ROOT)), 'menu_metadata': menu_metadata,
            'menu_open_observed': opening, 'menu_close_observed': closing,
            'newly_opaque_menu_pixels': menu_pixels, 'removed_menu_pixels_after_selection': removed,
            'chat_remained_collapsed': True, 'configured_menu_action_count': 4,
            'selected_action': 'greet', 'frames': records, 'character_roi': list(character_roi),
            'frame_intervals_seconds': [round(times[index] - times[index - 1], 3)
                                        for index in range(1, len(times))],
            'changes': changes, 'motion_observed': any(row['changed_pixels_threshold_8'] > 100 for row in changes),
            'scope': 'XSendEvent and XGetImage only on the exact owned collapsed Astra window. No screen/root/other window, clipboard, AI, Core, microphone, audio or permission requests.',
            'limitations': 'The menu screenshot requires visual review of all four labels. Pixel changes establish rendered movement only, not semantic correctness of every gesture or physical human acceptance. Off/reduced-motion modes intentionally disable selection.'}
        (ROOT / 'tests/character_native_actions_results.json').write_text(json.dumps(result, indent=2) + '\n')
        print(json.dumps(result, indent=2))
    finally:
        if menu_open:
            # Best-effort dismissal uses the same owned menu toggle, never a
            # shortcut or click on another application.
            try:
                owned_state(identity); mouse.click(*trigger)
            except Exception:
                pass
        x11.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--run', action='store_true')
    parser.add_argument('--first-item-x', type=float, help='First action logical x inside the owned window')
    parser.add_argument('--first-item-y', type=float, help='First action logical y inside the owned window')
    arguments = parser.parse_args()
    if arguments.run:
        run(arguments)
    else:
        print('Read-only plan: --run opens the owned collapsed Astra gesture menu, saves its screenshot, clicks the first action at parameterized coordinates, asserts chat stays closed, and records three owned character frames. No other windows, clipboard, Core, AI or audio requests.')
