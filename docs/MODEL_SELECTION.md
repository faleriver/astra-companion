# Model selection and reproducibility

AC1 runs `astra-qwen3:4b`, a local alias of the explicit upstream
`qwen3:4b-instruct-2507-q4_K_M` tag. Exact base and local manifest digests are in
`model-lock.json`. `scripts/prepare-model.py` refuses an unexpected upstream digest
and inherits its native template. It changes only local generation parameters;
the base Q4_K_M weights are shared rather than duplicated for the alias.

The broad `qwen3:4b` tag was rejected during actual acceptance. On 2026-11-01 its
manifest matched the Thinking-2507 variant and produced reasoning until the token
limit, even with `think:false` and explicit non-thinking prompt prefixes. This
was a variant-selection error, not evidence that the GPU could not run the model.
The final implementation does not attempt to suppress a thinking-only model with
template hacks or hide an incomplete answer behind output filtering.

Official variant references:
- https://ollama.com/library/qwen3:4b-instruct-2507-q4_K_M
- https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507
- https://huggingface.co/Qwen/Qwen3-4B-Thinking-2507

Actual native chat evidence is in `model-smoke.json`: final Chinese answers,
normal stop reason, no reasoning field, 4096 context and full GPU residency of
approximately 2.9 GB. Short-answer token rates are small samples, not a sustained
benchmark. WebSocket, speech and project-tool results are recorded separately.

The inference service allows one loaded model and one concurrent generation.
Source reads are bounded and paginated; this 4B local model is not a guarantee of
correct technical answers or whole-repository understanding. Source paths/lines
and tool outcomes should be checked when making consequential coding decisions.
