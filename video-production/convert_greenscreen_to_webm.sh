#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Astra Desktop-Pet Green-Screen MP4 -> Transparent VP9 WebM Converter
# ==============================================================================
# Usage:
#   # 1. Batch convert all non-boot videos in ./raw/ -> ./webm/
#   ./convert_greenscreen_to_webm.sh
#
#   # 2. Convert a single half-clip (e.g. 5s idle -> heart) into a snappy ~5.4s ping-pong loop:
#   ./convert_greenscreen_to_webm.sh raw/action_heart.mp4 --speed 2.0 --pingpong --hold 0.4
#
#   # 3. 2x anime AI upscale on GPU before keying (realesrgan-ncnn-vulkan):
#   ./convert_greenscreen_to_webm.sh raw/action_bow.mp4 --speed 1.75 --upscale 2 --max-dim 1080 --crf 18
#
#   # 4. Tune chroma-key thresholds if an AI video has uneven green or slight halo:
#   ./convert_greenscreen_to_webm.sh raw/idle_loop.mp4 --similarity 0.10 --blend 0.04 --despill 0.65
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
SIMILARITY="0.10"
BLEND="0.04"
DESPILL_MIX="0.65"
DESPILL_EXPAND="0.20"
MAX_DIM="1280"
CRF="27"
GOP="48"
ALPHA_FLOOR="2"
PRESET=""
SPEED="1.0"
TARGET_FPS="auto"
PINGPONG=0
HOLD_SEC="0.0"
MAKE_PREVIEW=1
KEEP_AUDIO=0
KEEP_SIZE=0
UPSCALE="off"
UPSCALE_MODEL="realesr-animevideov3"
UPSCALE_GPU="auto"
UPSCALE_BIN=""
UPSCALE_THREADS="2:2:4"
POLISH_ENABLED=0
POLISH_STRENGTH="1.0"
POLISH_PYTHON=""
INPUTS=()
TMP_DIRS=()

cleanup_tmp_dirs() {
  for d in "${TMP_DIRS[@]:-}"; do
    if [[ -n "$d" && -d "$d" ]]; then
      rm -rf "$d"
    fi
  done
}
trap cleanup_tmp_dirs EXIT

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
  --speed <float>       Playback speed multiplier before hold/pingpong (default: 1.0,
                        e.g. --speed 2.0 turns a 5s half-clip into 2.5s+hold+2.5s)
  --fps <num|auto>      Output frame rate (default: auto; keeps source fps when --speed != 1)
  --upscale <off|2|3|4> GPU anime AI upscale (realesrgan-ncnn-vulkan) on green-screen frames
                        before chroma-keying (default: off; recommended: 2 for 720p AI clips)
  --upscale-model <str> Real-ESRGAN model name (default: realesr-animevideov3;
                        also supports realesrgan-x4plus-anime / realesrgan-x4plus with --upscale 4)
  --upscale-gpu <id>    Vulkan GPU index or auto (default: auto)
  --upscale-bin <path>  Explicit path to realesrgan-ncnn-vulkan binary (default: auto-detect)
  --upscale-threads <s> Thread count load:proc:save (default: 2:2:4)
  --color <hex|auto>    Chroma key color, e.g. 0x00B140 or auto (default: auto)
  --similarity <float>  Chroma key similarity 0.01..1.0 (default: 0.10; keep <=0.11 for white/neutral art)
  --blend <float>       Chroma key edge softness 0.0..1.0 (default: 0.04)
  --despill <float>     Green spill suppression mix 0.0..1.0 (default: 0.65)
  --max-dim <px>        Limit longest side for fast Electron playback (default: 1280;
                        with --upscale, applied after keying for supersampled alpha edges)
  --keep-size           Keep original (or upscaled) resolution (disables --max-dim)
  --crf <int>           VP9 quality 15..35, lower=sharper/larger (default: 27; idle: 30~32, talk: 28~30)
  --gop <int>           Keyframe interval -g in frames (default: 48; recommended: 45 for 15fps idle, 48 for 24fps)
  --alpha-floor <int>   Hard-zero residual keyed alpha <= N before VP9 encode (default: 2; 0 disables)
  --preset <name>       One-shot Route A+ profile (explicit --fps/--crf/--gop after this override it):
                          idle   -> 15fps, CRF 31, GOP 45, alpha-floor 2, max-dim 1080
                          talk   -> 24fps, CRF 29, GOP 48, alpha-floor 2, max-dim 1080
                          action -> 24fps, CRF 27, GOP 48, alpha-floor 2, max-dim 1080
  --polish              Apply Plan B RGBA polish (strength=1.0: soft colored outline + S>0.62 compress +
                        gradient-gated LAB L hair/eye sharpen with V>0.92 highlight protect) after keying
  --polish-strength <f> Override polish strength 0.0..1.5 and enable --polish (default: 1.0 = Plan B)
  --polish-python <p>   Python binary with cv2/numpy/PIL for --polish (default: auto-detect)
  --out-dir <dir>       Output directory (default: video-production/webm)
  --no-preview          Skip generating checkerboard alpha inspection PNG
  --keep-audio          Preserve audio track (default: strip audio for pet loops)
  -h, --help            Show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --pingpong)        PINGPONG=1; shift ;;
    --hold)            HOLD_SEC="$2"; shift 2 ;;
    --speed)           SPEED="$2"; shift 2 ;;
    --fps)             TARGET_FPS="$2"; shift 2 ;;
    --upscale)         UPSCALE="$2"; shift 2 ;;
    --upscale-model)   UPSCALE_MODEL="$2"; shift 2 ;;
    --upscale-gpu)     UPSCALE_GPU="$2"; shift 2 ;;
    --upscale-bin)     UPSCALE_BIN="$2"; shift 2 ;;
    --upscale-threads) UPSCALE_THREADS="$2"; shift 2 ;;
    --color)           COLOR="$2"; shift 2 ;;
    --similarity)      SIMILARITY="$2"; shift 2 ;;
    --blend)           BLEND="$2"; shift 2 ;;
    --despill)         DESPILL_MIX="$2"; shift 2 ;;
    --max-dim)         MAX_DIM="$2"; shift 2 ;;
    --keep-size)       KEEP_SIZE=1; shift ;;
    --crf)             CRF="$2"; shift 2 ;;
    --gop)             GOP="$2"; shift 2 ;;
    --alpha-floor)     ALPHA_FLOOR="$2"; shift 2 ;;
    --preset)
      PRESET="$2"
      case "$PRESET" in
        idle)   TARGET_FPS="15"; CRF="31"; GOP="45"; ALPHA_FLOOR="2"; MAX_DIM="1080" ;;
        talk)   TARGET_FPS="24"; CRF="29"; GOP="48"; ALPHA_FLOOR="2"; MAX_DIM="1080" ;;
        action) TARGET_FPS="24"; CRF="27"; GOP="48"; ALPHA_FLOOR="2"; MAX_DIM="1080" ;;
        *) echo "Error: --preset must be idle, talk, or action (got: ${PRESET})" >&2; exit 1 ;;
      esac
      shift 2
      ;;
    --polish)          POLISH_ENABLED=1; shift ;;
    --polish-strength) POLISH_ENABLED=1; POLISH_STRENGTH="$2"; shift 2 ;;
    --polish-python)   POLISH_PYTHON="$2"; shift 2 ;;
    --out-dir)         OUT_DIR="$2"; shift 2 ;;
    --no-preview)      MAKE_PREVIEW=0; shift ;;
    --keep-audio)      KEEP_AUDIO=1; shift ;;
    -h|--help)         usage; exit 0 ;;
    -*)                echo "Unknown option: $1" >&2; usage; exit 1 ;;
    *)                 INPUTS+=("$1"); shift ;;
  esac
done

command -v ffmpeg >/dev/null 2>&1 || { echo "Error: ffmpeg not found." >&2; exit 1; }
command -v ffprobe >/dev/null 2>&1 || { echo "Error: ffprobe not found." >&2; exit 1; }
mkdir -p "$OUT_DIR"

# Resolve realesrgan-ncnn-vulkan binary and models directory when --upscale is active
RESOLVED_SR_BIN=""
RESOLVED_SR_MODELS=""
if [[ "$UPSCALE" != "off" && "$UPSCALE" != "0" && "$UPSCALE" != "1" ]]; then
  case "$UPSCALE" in
    2|3|4) ;;
    *) echo "Error: --upscale must be off, 2, 3, or 4 (got: ${UPSCALE})" >&2; exit 1 ;;
  esac
  if [[ -n "$UPSCALE_BIN" ]]; then
    RESOLVED_SR_BIN="$UPSCALE_BIN"
  elif command -v realesrgan-ncnn-vulkan >/dev/null 2>&1; then
    RESOLVED_SR_BIN="$(command -v realesrgan-ncnn-vulkan)"
  elif [[ -x "${HOME}/.local/bin/realesrgan-ncnn-vulkan" ]]; then
    RESOLVED_SR_BIN="${HOME}/.local/bin/realesrgan-ncnn-vulkan"
  elif [[ -x "${HOME}/.local/opt/realesrgan-ncnn-vulkan/realesrgan-ncnn-vulkan" ]]; then
    RESOLVED_SR_BIN="${HOME}/.local/opt/realesrgan-ncnn-vulkan/realesrgan-ncnn-vulkan"
  fi
  if [[ -z "$RESOLVED_SR_BIN" || ! -x "$RESOLVED_SR_BIN" ]]; then
    echo "Error: realesrgan-ncnn-vulkan not found. Install it into ~/.local/opt/realesrgan-ncnn-vulkan or pass --upscale-bin." >&2
    exit 1
  fi
  RESOLVED_SR_BIN="$(readlink -f "$RESOLVED_SR_BIN")"
  RESOLVED_SR_MODELS="$(dirname "$RESOLVED_SR_BIN")/models"
  if [[ ! -d "$RESOLVED_SR_MODELS" ]]; then
    echo "Error: Real-ESRGAN models directory not found: ${RESOLVED_SR_MODELS}" >&2
    exit 1
  fi
  if [[ ! -f "${RESOLVED_SR_MODELS}/${UPSCALE_MODEL}-x${UPSCALE}.param" ]]; then
    if [[ "$UPSCALE" == "4" && -f "${RESOLVED_SR_MODELS}/${UPSCALE_MODEL}.param" ]]; then
      :
    else
      echo "Error: model '${UPSCALE_MODEL}' does not provide x${UPSCALE} weights in ${RESOLVED_SR_MODELS}." >&2
      echo "       (Tip: realesr-animevideov3 supports 2/3/4; realesrgan-x4plus-anime requires --upscale 4)" >&2
      exit 1
    fi
  fi
fi

# Resolve Python interpreter with cv2 + numpy + PIL when --polish is active
RESOLVED_POLISH_PY=""
if [[ "$POLISH_ENABLED" -eq 1 ]]; then
  if [[ ! -f "${SCRIPT_DIR}/polish_frames.py" ]]; then
    echo "Error: polish helper not found: ${SCRIPT_DIR}/polish_frames.py" >&2
    exit 1
  fi
  for cand in \
    "$POLISH_PYTHON" \
    "${SCRIPT_DIR}/../.venv/bin/python" \
    "${SCRIPT_DIR}/../upstream/Open-LLM-VTuber/.venv/bin/python" \
    "/home/s/Projects/forwork/services/py-intel/.venv/bin/python" \
    "$(command -v python3 2>/dev/null || true)"; do
    if [[ -n "$cand" && -x "$cand" ]] && "$cand" -c "import cv2, numpy, PIL" >/dev/null 2>&1; then
      RESOLVED_POLISH_PY="$cand"
      break
    fi
  done
  if [[ -z "$RESOLVED_POLISH_PY" ]]; then
    echo "Error: --polish requires a Python interpreter with cv2, numpy, and Pillow (pass --polish-python)." >&2
    exit 1
  fi
fi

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

  # Validate speed multiplier (> 0)
  local speed_active=0
  speed_active="$(python3 - "$SPEED" <<'PY'
import math, sys
try:
    v = float(sys.argv[1])
except ValueError:
    print("Error: --speed must be a positive number", file=sys.stderr)
    sys.exit(2)
if not math.isfinite(v) or v <= 0.05 or v > 16.0:
    print("Error: --speed must be between 0.05 and 16.0", file=sys.stderr)
    sys.exit(2)
print(0 if abs(v - 1.0) < 1e-4 else 1)
PY
)"

  # Determine target scale filter (preserve aspect ratio, ensure even dimensions)
  local scale_filter=""
  if [[ "$KEEP_SIZE" -eq 0 ]]; then
    scale_filter="scale='if(gte(iw,ih),min(iw,${MAX_DIM}),-2)':'if(gt(ih,iw),min(ih,${MAX_DIM}),-2)':flags=lanczos,"
  fi

  # Optional speed multiplier + clean output FPS normalization (applied before keying/upscale to save GPU/CPU)
  local time_filter=""
  local fps_value=""
  if [[ "$TARGET_FPS" != "auto" ]]; then
    fps_value="$TARGET_FPS"
  elif [[ "$speed_active" -eq 1 || -n "$RESOLVED_SR_BIN" || "$POLISH_ENABLED" -eq 1 ]]; then
    local raw_fps
    raw_fps="$(ffprobe -v error -select_streams v:0 -show_entries stream=r_frame_rate -of default=nw=1:nk=1 "$src" || echo "24/1")"
    fps_value="$(python3 - "$raw_fps" <<'PY'
import sys
s = sys.argv[1].strip()
try:
    if '/' in s:
        a, b = s.split('/', 1)
        val = float(a) / float(b)
    else:
        val = float(s)
    if not (5 <= val <= 120):
        val = 24.0
except Exception:
    val = 24.0
print(f"{round(val):.0f}" if abs(val - round(val)) < 0.05 else f"{val:.3f}")
PY
)"
  fi
  if [[ "$speed_active" -eq 1 ]]; then
    time_filter="setpts=(PTS-STARTPTS)/${SPEED},"
  fi
  if [[ -n "$fps_value" ]]; then
    time_filter="${time_filter}fps=${fps_value},"
  fi

  local work_dir=""
  local ffmpeg_inputs=("-i" "$src")
  local key_chain=""
  local sr_summary="off"

  if [[ -n "$RESOLVED_SR_BIN" ]]; then
    work_dir="$(mktemp -d "${TMPDIR:-/tmp}/astra-sr.XXXXXX")"
    TMP_DIRS+=("$work_dir")
    mkdir -p "${work_dir}/in" "${work_dir}/out"

    local extract_vf="${time_filter%,}"
    echo ">>> Upscaling (${UPSCALE_MODEL} x${UPSCALE}): ${base}"
    if [[ -n "$extract_vf" ]]; then
      ffmpeg -y -v error -i "$src" -vf "$extract_vf" -compression_level 1 "${work_dir}/in/frame_%06d.png"
    else
      ffmpeg -y -v error -i "$src" -compression_level 1 "${work_dir}/in/frame_%06d.png"
    fi

    local in_count out_count
    in_count="$(find "${work_dir}/in" -maxdepth 1 -name 'frame_*.png' | wc -l)"
    if [[ "$in_count" -eq 0 ]]; then
      echo "Error: failed to extract frames from ${src}" >&2
      rm -rf "$work_dir"
      return 1
    fi

    local sr_args=(
      -m "$RESOLVED_SR_MODELS"
      -i "${work_dir}/in"
      -o "${work_dir}/out"
      -n "$UPSCALE_MODEL"
      -s "$UPSCALE"
      -j "$UPSCALE_THREADS"
      -f png
    )
    if [[ "$UPSCALE_GPU" != "auto" ]]; then
      sr_args+=(-g "$UPSCALE_GPU")
    fi
    echo "    GPU batch: ${in_count} frames -> ${UPSCALE_MODEL} x${UPSCALE} (gpu=${UPSCALE_GPU}, threads=${UPSCALE_THREADS})"
    if ! "$RESOLVED_SR_BIN" "${sr_args[@]}" >"${work_dir}/sr.log" 2>&1; then
      echo "Error: realesrgan-ncnn-vulkan failed on ${base}:" >&2
      cat "${work_dir}/sr.log" >&2
      rm -rf "$work_dir"
      return 1
    fi
    grep -E '^\[0 ' "${work_dir}/sr.log" | head -n 1 || true

    out_count="$(find "${work_dir}/out" -maxdepth 1 -name 'frame_*.png' | wc -l)"
    if [[ "$out_count" -ne "$in_count" ]]; then
      echo "Error: Real-ESRGAN produced ${out_count}/${in_count} frames for ${base}" >&2
      rm -rf "$work_dir"
      return 1
    fi
    rm -rf "${work_dir}/in"

    # Re-sample corner green AFTER AI upscale because neural models can slightly shift #00B140 RGB values
    if [[ "$COLOR" == "auto" ]]; then
      key_color="$(sample_corner_color "${work_dir}/out/frame_000001.png")"
    fi

    ffmpeg_inputs=("-framerate" "${fps_value:-24}" "-i" "${work_dir}/out/frame_%06d.png")
    if [[ "$KEEP_AUDIO" -eq 1 && "$PINGPONG" -eq 0 && "$speed_active" -eq 0 ]]; then
      ffmpeg_inputs+=("-i" "$src")
    fi
    # Key at full upscaled resolution first, then optional Lanczos downscale for supersampled alpha edges
    local post_scale="${scale_filter%,}"
    key_chain="format=yuva444p,chromakey=color=${key_color}:similarity=${SIMILARITY}:blend=${BLEND},format=rgba,despill=type=green:mix=${DESPILL_MIX}:expand=${DESPILL_EXPAND}:alpha=0"
    if [[ -n "$post_scale" ]]; then
      key_chain="${key_chain},${post_scale}"
    fi
    sr_summary="${UPSCALE_MODEL} x${UPSCALE}"
  else
    # Core alpha keying + green spill removal (despill alpha=0 preserves keyed alpha untouched)
    key_chain="${time_filter}${scale_filter}format=yuva444p,chromakey=color=${key_color}:similarity=${SIMILARITY}:blend=${BLEND},format=rgba,despill=type=green:mix=${DESPILL_MIX}:expand=${DESPILL_EXPAND}:alpha=0"
  fi

  # Hard-zero faint residual alpha <= ALPHA_FLOOR (prevents VP9 transparent veil & removes runtime pixel scrub).
  local alpha_clean=""
  if [[ "${ALPHA_FLOOR}" =~ ^[0-9]+$ ]] && (( ALPHA_FLOOR > 0 )); then
    alpha_clean=",format=rgba,lut=c3='if(lte(val,${ALPHA_FLOOR}),0,val)'"
  fi

  local polish_summary="off"
  local encode_chain="${key_chain}${alpha_clean}"
  local inputs_are_frames=0
  if [[ -n "$RESOLVED_SR_BIN" ]]; then
    inputs_are_frames=1
  fi

  if [[ "$POLISH_ENABLED" -eq 1 ]]; then
    if [[ -z "$work_dir" ]]; then
      work_dir="$(mktemp -d "${TMPDIR:-/tmp}/astra-polish.XXXXXX")"
      TMP_DIRS+=("$work_dir")
    fi
    mkdir -p "${work_dir}/keyed" "${work_dir}/polished"
    echo ">>> Keying + Plan B Polish (strength=${POLISH_STRENGTH}): ${base}"
    ffmpeg -y -v error \
      "${ffmpeg_inputs[@]}" \
      -vf "${key_chain}${alpha_clean}" \
      -compression_level 1 \
      "${work_dir}/keyed/frame_%06d.png"
    "$RESOLVED_POLISH_PY" "${SCRIPT_DIR}/polish_frames.py" \
      "${work_dir}/keyed" "${work_dir}/polished" \
      --strength "$POLISH_STRENGTH"
    rm -rf "${work_dir}/keyed"
    if [[ -d "${work_dir}/out" ]]; then
      rm -rf "${work_dir}/out"
    fi
    ffmpeg_inputs=("-framerate" "${fps_value:-24}" "-i" "${work_dir}/polished/frame_%06d.png")
    if [[ "$KEEP_AUDIO" -eq 1 && "$PINGPONG" -eq 0 && "$speed_active" -eq 0 ]]; then
      ffmpeg_inputs+=("-i" "$src")
    fi
    inputs_are_frames=1
    encode_chain="format=rgba${alpha_clean}"
    polish_summary="PlanB(${POLISH_STRENGTH})"
  fi

  local filter_complex
  if [[ "$PINGPONG" -eq 1 ]]; then
    # Forward + optional hold at end + reverse back to frame 0
    local hold_filter=""
    if python3 -c "import sys; sys.exit(0 if float('${HOLD_SEC}') > 0.001 else 1)"; then
      hold_filter=",tpad=stop_mode=clone:stop_duration=${HOLD_SEC}"
    fi
    filter_complex="[0:v]${encode_chain}[keyed];[keyed]split=2[fwd_raw][rev_raw];[fwd_raw]setpts=PTS-STARTPTS${hold_filter}[fwd];[rev_raw]reverse,setpts=PTS-STARTPTS[rev];[fwd][rev]concat=n=2:v=1:a=0,format=yuva420p[vout]"
  else
    filter_complex="[0:v]${encode_chain},format=yuva420p[vout]"
  fi

  local audio_args=("-an")
  if [[ "$KEEP_AUDIO" -eq 1 && "$PINGPONG" -eq 0 && "$speed_active" -eq 0 ]]; then
    if [[ "$inputs_are_frames" -eq 1 ]]; then
      audio_args=("-map" "1:a:0?" "-c:a" "libopus" "-b:a" "96k")
    else
      audio_args=("-c:a" "libopus" "-b:a" "96k")
    fi
  fi

  echo ">>> Converting: ${base}"
  echo "    Preset=${PRESET:-custom} Upscale=${sr_summary} Polish=${polish_summary} KeyColor=${key_color} Similarity=${SIMILARITY} Blend=${BLEND} Despill=${DESPILL_MIX} Speed=${SPEED}x FPS=${fps_value:-source} PingPong=${PINGPONG} Hold=${HOLD_SEC}s CRF=${CRF} GOP=${GOP} AlphaFloor=${ALPHA_FLOOR}"

  ffmpeg -y -v warning -stats \
    "${ffmpeg_inputs[@]}" \
    -filter_complex "$filter_complex" \
    -map "[vout]" \
    -c:v libvpx-vp9 \
    -pix_fmt yuva420p \
    -auto-alt-ref 0 \
    -b:v 0 \
    -crf "$CRF" \
    -g "$GOP" \
    -deadline good \
    -cpu-used 2 \
    -row-mt 1 \
    "${audio_args[@]}" \
    "$out_webm"

  if [[ -n "$work_dir" && -d "$work_dir" ]]; then
    rm -rf "$work_dir"
  fi

  local size_kb out_dur out_dim
  size_kb="$(du -k "$out_webm" | awk '{print $1}')"
  out_dur="$(ffprobe -v error -show_entries format=duration -of default=nw=1:nk=1 "$out_webm" 2>/dev/null | awk '{printf "%.2fs", $1}' || echo "?")"
  out_dim="$(ffprobe -v error -select_streams v:0 -show_entries stream=width,height -of csv=p=0:s=x "$out_webm" 2>/dev/null || echo "?")"
  echo "    OK -> ${out_webm} (${out_dim}, ${size_kb} KB, ${out_dur})"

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
