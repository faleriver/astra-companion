#!/usr/bin/env bash
# AC1 read-only Ubuntu/GNOME/Wayland environment probe.
# No networking, package installation, configuration edits, or privilege escalation.
set -uo pipefail

section() { printf '\n===== %s =====\n' "$1"; }
show_command() {
    local label="$1" cmd="$2"
    if command -v "$cmd" >/dev/null 2>&1; then
        printf '%-18s %s\n' "$label" "$(command -v "$cmd")"
    else
        printf '%-18s %s\n' "$label" 'NOT_FOUND'
    fi
}
first_line() {
    local tool="$1"; shift
    if command -v "$tool" >/dev/null 2>&1; then
        "$tool" "$@" 2>/dev/null | sed -n '1p'
    else
        printf '%s: NOT_FOUND\n' "$tool"
    fi
}

section 'OS / KERNEL / ARCH'
if [[ -r /etc/os-release ]]; then
    # Reads only distro metadata; do not execute user project code.
    grep -E '^(PRETTY_NAME|VERSION_ID|ID)=' /etc/os-release || true
fi
printf 'kernel=%s\n' "$(uname -r)"
printf 'machine=%s\n' "$(uname -m)"

section 'DESKTOP SESSION'
printf 'XDG_SESSION_TYPE=%s\n' "${XDG_SESSION_TYPE:-UNSET}"
printf 'XDG_CURRENT_DESKTOP=%s\n' "${XDG_CURRENT_DESKTOP:-UNSET}"
first_line gnome-shell --version
printf 'WAYLAND_DISPLAY=%s\n' "${WAYLAND_DISPLAY:-UNSET}"

section 'GPU (READ ONLY)'
if command -v nvidia-smi >/dev/null 2>&1; then
    nvidia-smi --query-gpu=name,driver_version,memory.total --format=csv,noheader 2>&1 || true
else
    echo 'nvidia-smi: NOT_FOUND'
fi

section 'DEVELOPMENT BINARIES'
for tool in git curl ffmpeg uv python3 node npm ollama notify-send systemctl; do
    show_command "$tool" "$tool"
done
first_line git --version
first_line uv --version
first_line python3 --version
first_line node --version
first_line npm --version
first_line ffmpeg -version
first_line ollama --version

section 'MEMORY AND DISK'
if command -v free >/dev/null 2>&1; then free -h || true; fi
if command -v df >/dev/null 2>&1; then df -h "$HOME" || true; fi

section 'LOCALE / TIMEZONE'
printf 'LANG=%s\n' "${LANG:-UNSET}"
if command -v timedatectl >/dev/null 2>&1; then
    timedatectl show --property=Timezone --value 2>/dev/null || true
fi

section 'PROXY PRESENCE (VALUES REDACTED)'
for k in HTTP_PROXY HTTPS_PROXY ALL_PROXY http_proxy https_proxy all_proxy NO_PROXY no_proxy; do
    if [[ -n "${!k:-}" ]]; then
        printf '%s=SET (VALUE NOT DISPLAYED)\n' "$k"
    else
        printf '%s=UNSET\n' "$k"
    fi
done
printf '%s\n' 'Check that localhost, 127.0.0.1 and ::1 are bypassed in process proxy settings.'

section 'REPORT NOTES'
printf '%s\n' 'This check did not install software, download models, change drivers, start services, or modify settings.'
printf '%s\n' 'Before sharing this output, review hostnames/paths and other device metadata.'
