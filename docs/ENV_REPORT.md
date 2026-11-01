# AC1 target machine

Measured on the user's actual desktop, 2026-11-01 (Asia/Shanghai).
Full bounded command results: `environment.json` and `preflight.txt`.

- Ubuntu 26.04.1 LTS, kernel 7.0.0-38-generic, GNOME Shell 50.1, Wayland.
- Intel i7-13700HX, 16 cores / 24 threads; 16 GB installed memory (14.83 GiB
  visible). Approximately 6 GiB available when implementation began; 4 GiB swap.
- RTX 5060 Laptop GPU, 8 GB (8151 MiB), NVIDIA 595.99.02 open kernel driver,
  compute capability 12.0. Actual sm_120 CUDA kernel computation and readback
  verified for 262144 floats. This is a driver smoke test, not a PyTorch/model test.
- NVMe SSD; 339 GiB free on the Linux ext4 partition at implementation start.
- Existing uv 0.13.1, Node 24.22.0, npm 11.19.1, git, ffmpeg, zstd, notify-send.
- System Python 3.14 retained. Project environments use uv-managed Python 3.12.
- Model/runtime installs are user-local. No NVIDIA, GRUB, Secure Boot, system
  Python, global proxy, GNOME session or unrelated service changes planned.
- `/tmp` is memory-backed; large downloads stay in the project `.runtime/downloads`.

No real project directory has been granted to the assistant. Synthetic fixtures
are used for code/search/security tests. Cloud LLM/TTS and startup enablement are off.
