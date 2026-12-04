#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Astra Desktop-Pet Green-Screen MP4 -> Transparent VP9 WebM Converter
# ==============================================================================
# Usage:
#   # 1. Batch convert all non-boot videos in ./raw/ -> ./webm/
#   ./convert_greenscreen_to_webm.sh
#
#   # 2. Convert a single half-clip (e.g. idle -> heart) into a seamless ping-pong loop:
#   ./convert_greenscreen_to_webm.sh raw/action_heart.mp4 --pingpong --hold 0.4
#
#   # 3. Tune chroma-key thresholds if an AI video has uneven green or slight halo:
#   ./convert_greenscreen_to_webm.sh raw/idle_loop.mp4 --similarity 0.18 --blend 0.08 --despill 0.6
#
# Notes:
#   - Files named boot_*.mp4 are automatically skipped in batch mode because
#     boot videos use a 16:9 dark starry background (no chroma-key needed).
#   - By default, corner green color is auto-sampled per video so slight AI hue
#     shifts away from #00B140 are still keyed cleanly.
#   - Output WebM uses libvpx-vp9 + yuva420p (transparent alpha supported natively
#     by Chromium / Electron <video> elements).
# ==============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RAW_DIR="${SCRIPT_DIR}/raw"
OUT_DIR="${SCRIPT_DIR}/webm"

COLOR="auto"
SIMILARITY="0.16"
BLEND="0.08"
DESPILL_MIX="0.55"
DESPILL_EXPAND="0.20"
MAX_DIM="1280"
CRF="24"
PINGPONG=0
HOLD_SEC="0.0"
MAKE_PREVIEW=1
KEEP_AUDIO=0
KEEP_SIZE=0
INPUTS=()

usage() {
  cat <<'EOF'
Usage:
  convert_greenscreen_to_webm.sh [INPUT_FILE ...] [OPTIONS]

If no INPUT_FILE is given, batch-converts all *.mp4 / *.mov files in:
  video-production/raw/  (automatically skipping boot_* files)

Options:
  --pingpong            Play forward then smoothly reverse back to frame 0
                        (ideal for idle->heart / idle->bow / idle->wing_dance)
  --hold <sec>          Hold the final peak pose before reversing (default: 0.0,
                        recommended: 0.3~0.5 with --pingpong)
  --color <hex|auto>    Chroma key color, e.g. 0x00B140 or auto (default: auto)
  --similarity <float>  Chroma key similarity 0.01..1.0 (default: 0.16)
  --blend <float>       Chroma key edge softness 0.0..1.0 (default: 0.08)
  --despill <float>     Green spill suppression mix 0.0..1.0 (default: 0.55)
  --max-dim <px>        Limit longest side for fast Electron playback (default: 1280)
  --keep-size           Keep original input resolution (disables --max-dim)
  --crf <int>           VP9 quality 15..35, lower=sharper/larger (default: 24)
  --out-dir <dir>       Output directory (default: video-production/webm)
  --no-preview          Skip generating checkerboard alpha inspection PNG
  --keep-audio          Preserve audio track (default: strip audio for pet loops)
  -h, --help            Show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --pingpong)    PINGPONG=1; shift ;;
    --hold)        HOLD_SEC="$2"; shift 2 ;;
    --color)       COLOR="$2"; shift 2 ;;
    --similarity)  SIMILARITY="$2"; shift 2 ;;
    --blend)       BLEND="$2"; shift 2 ;;
    --despill)     DESPILL_MIX="$2"; shift 2 ;;
    --max-dim)     MAX_DIM="$2"; shift 2 ;;
    --keep-size)   KEEP_SIZE=1; shift ;;
    --crf)         CRF="$2"; shift 2 ;;
    --out-dir)     OUT_DIR="$2"; shift 2 ;;
    --no-preview)  MAKE_PREVIEW=0; shift ;;
    --keep-audio)  KEEP_AUDIO=1; shift ;;
    -h|--help)     usage; exit 0 ;;
    -*)            echo "Unknown option: $1" >&2; usage; exit 1 ;;
    *)             INPUTS+=("$1"); shift ;;
  esac
done

command -v ffmpeg >/dev/null 2>&1 || { echo "Error: ffmpeg not found." >&2; exit 1; }
command -v ffprobe >/dev/null 2>&1 || { echo "Error: ffprobe not found." >&2; exit 1; }
mkdir -p "$OUT_DIR"

# Auto-sample average top-left 16x16 corner color from frame 0 as 0xRRGGBB
sample_corner_color() {
  local src="$1"
  local hex
  hex="$(python3 - "$src" <<'PY'
import subprocess, sys
src = sys.argv[1]
try:
    raw = subprocess.check_output([
        "ffmpeg", "-v", "error", "-i", src,
        "-vf", "crop=16:16:8:8,scale=1:1:flags=area",
        "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"
    ])
    if len(raw) >= 3:
        r, g, b = raw[0], raw[1], raw[2]
        # Sanity check: must actually be greenish (G > R + 30 and G > B + 30)
        if g > r + 30 and g > b + 30:
            print(f"0x{r:02X}{g:02X}{b:02X}")
            sys.exit(0)
except Exception:
    pass
print("0x00B140")
PY
)"
  echo "$hex"
}

convert_one() {
  local src="$1"
  if [[ ! -f "$src" ]]; then
    echo "Error: file not found: $src" >&2
    return 1
  fi

  local base name out_webm preview_png
  base="$(basename "$src")"
  name="${base%.*}"
  out_webm="${OUT_DIR}/${name}.webm"
  preview_png="${OUT_DIR}/${name}_preview.png"

  local key_color="$COLOR"
  if [[ "$key_color" == "auto" ]]; then
    key_color="$(sample_corner_color "$src")"
  fi

  # Determine target scale filter (preserve aspect ratio, ensure even dimensions)
  local scale_filter=""
  if [[ "$KEEP_SIZE" -eq 0 ]]; then
    scale_filter="scale='if(gte(iw,ih),min(iw,${MAX_DIM}),-2)':'if(gt(ih,iw),min(ih,${MAX_DIM}),-2)':flags=lanczos,"
  fi

  # Core alpha keying + green spill removal (despill alpha=0 preserves keyed alpha untouched)
  local key_chain
  key_chain="${scale_filter}format=yuva444p,chromakey=color=${key_color}:similarity=${SIMILARITY}:blend=${BLEND},format=rgba,despill=type=green:mix=${DESPILL_MIX}:expand=${DESPILL_EXPAND}:alpha=0"

  local filter_complex
  if [[ "$PINGPONG" -eq 1 ]]; then
    # Forward + optional hold at end + reverse back to frame 0
    local hold_filter=""
    if python3 -c "import sys; sys.exit(0 if float('${HOLD_SEC}') > 0.001 else 1)"; then
      hold_filter=",tpad=stop_mode=clone:stop_duration=${HOLD_SEC}"
    fi
    filter_complex="[0:v]${key_chain}[keyed];[keyed]split=2[fwd_raw][rev_raw];[fwd_raw]setpts=PTS-STARTPTS${hold_filter}[fwd];[rev_raw]reverse,setpts=PTS-STARTPTS[rev];[fwd][rev]concat=n=2:v=1:a=0,format=yuva420p[vout]"
  else
    filter_complex="[0:v]${key_chain},format=yuva420p[vout]"
  fi

  local audio_args=("-an")
  if [[ "$KEEP_AUDIO" -eq 1 && "$PINGPONG" -eq 0 ]]; then
    audio_args=("-c:a" "libopus" "-b:a" "96k")
  fi

  echo ">>> Converting: ${base}"
  echo "    KeyColor=${key_color} Similarity=${SIMILARITY} Blend=${BLEND} Despill=${DESPILL_MIX} PingPong=${PINGPONG} Hold=${HOLD_SEC}s"

  ffmpeg -y -v warning -stats \
    -i "$src" \
    -filter_complex "$filter_complex" \
    -map "[vout]" \
    -c:v libvpx-vp9 \
    -pix_fmt yuva420p \
    -auto-alt-ref 0 \
    -b:v 0 \
    -crf "$CRF" \
    -deadline good \
    -cpu-used 2 \
    -row-mt 1 \
    "${audio_args[@]}" \
    "$out_webm"

  local size_kb
  size_kb="$(du -k "$out_webm" | awk '{print $1}')"
  echo "    OK -> ${out_webm} (${size_kb} KB)"

  if [[ "$MAKE_PREVIEW" -eq 1 ]]; then
    # Render midpoint frame over checkerboard to verify clean alpha cutout & zero green halo
    local dur mid
    dur="$(ffprobe -v error -show_entries format=duration -of default=nw=1:nk=1 "$out_webm" || echo "1.0")"
    mid="$(python3 -c "d=float('${dur}' or 1.0); print(f'{max(0.0, d*0.45):.3f}')")"
    ffmpeg -y -v error \
      -c:v libvpx-vp9 -ss "$mid" -i "$out_webm" \
      -filter_complex "
        [0:v]format=rgba,split=2[fg][bgsrc];
        [bgsrc]geq=r='if(eq(mod(floor(X/24)+floor(Y/24),2),0),42,66)':g='if(eq(mod(floor(X/24)+floor(Y/24),2),0),46,72)':b='if(eq(mod(floor(X/24)+floor(Y/24),2),0),58,86)':a='255'[bg];
        [bg][fg]overlay=0:0:format=auto
      " \
      -frames:v 1 "$preview_png"
    echo "    Preview -> ${preview_png}"
  fi
}

# Resolve batch vs explicit input list
if [[ ${#INPUTS[@]} -eq 0 ]]; then
  shopt -s nullglob
  found=0
  for f in "${RAW_DIR}"/*.mp4 "${RAW_DIR}"/*.MP4 "${RAW_DIR}"/*.mov "${RAW_DIR}"/*.MOV; do
    base="$(basename "$f")"
    if [[ "$base" == boot_* ]]; then
      echo "--- Skipping boot video (16:9 dark bg, no green-screen keying needed): ${base}"
      continue
    fi
    found=1
    convert_one "$f"
  done
  if [[ "$found" -eq 0 ]]; then
    echo "No green-screen videos found in ${RAW_DIR}."
    echo "Put your downloaded AI videos (e.g. idle_loop.mp4, action_heart.mp4) into:"
    echo "  ${RAW_DIR}"
    echo "and run this script again."
  fi
else
  for f in "${INPUTS[@]}"; do
    convert_one "$f"
  done
fi
