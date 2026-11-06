#!/usr/bin/env python3
"""Copy the measured Blender pose trace into the desktop preview's compact table."""
import argparse
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "docs/white-dragon-body-reconstruction/reference/projection.json"
OUTPUT = ROOT / "apps/desktop/src/renderer/src/utils/white-dragon-coordinated-leg-path.ts"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--verify", action="store_true")
    args = parser.parse_args()
    record = json.loads(SOURCE.read_text())
    samples = record["frontKneePath"]
    lift_off = record["stancePhases"]["nearLiftOff"]
    if len(samples) != 41 or any(abs(sample["amount"] - i / 40) > 1e-8 for i, sample in enumerate(samples)):
        raise ValueError("Expected 41 equally spaced Blender path samples")
    rows = []
    for sample in samples:
        near, far = sample["near"], sample["far"]
        row = [sample["transfer"], sample["lift"], sample["pelvis"], sample["pelvisRollDegrees"],
               near["hip"], near["knee"], near["ankle"], near["shoeRollDegrees"],
               far["hip"], far["knee"]]
        rows.append("  " + json.dumps(row, separators=(",", ":")) + ",")
    code = ("// Generated from the Blender reference by tests/project_white_dragon_leg_path.py.\n"
            "// Rows: transfer, lift, pelvis xyz, pelvis roll degrees, near hip/knee/ankle xyz,\n"
            "// near shoe roll degrees, far hip/knee xyz. The far shoe stays on the original sole.\n"
            f"export const coordinatedFrontLiftOff = {lift_off};\n"
            "export const coordinatedLegPath = [\n" + "\n".join(rows) + "\n] as const;\n")
    if args.verify:
        if OUTPUT.read_text() != code:
            raise ValueError("Desktop path differs from the recorded Blender path")
        print(f"Verified all {len(samples)} Blender projection samples")
    else:
        OUTPUT.write_text(code)


if __name__ == "__main__":
    main()
