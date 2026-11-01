# Third-party provenance and permitted-use review

AC1 is being built and tested as a personal local application. No public release,
commercial distribution, paid hosting or license grant is performed by this task.

| Component | Source / notice | Delivery treatment |
|---|---|---|
| Open-LLM-VTuber v1.2.1 backend | https://github.com/Open-LLM-VTuber/Open-LLM-VTuber/blob/v1.2.1/LICENSE | Original MIT notice retained in its checkout |
| Open-LLM-VTuber-Web v1.2.1 | https://github.com/Open-LLM-VTuber/Open-LLM-VTuber-Web/blob/v1.2.1/LICENSE | Original license and commercial-use conditions retained; not relabeled as pure Apache |
| Cubism Core / Framework | Frontend WebSDK/Core/LICENSE.md and Framework/LICENSE.md; https://www.live2d.com/en/sdk/license/ | Copies included in desktop package; proprietary Core remains subject to Live2D terms |
| Sample Live2D character | Backend LICENSE-Live2D.md | Original sample model kept in upstream checkout; no character-design edits; not bundled in the AC1 source archive |
| Qwen3-4B-Instruct-2507 | https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507 | Apache-2.0 model; explicit version/digests recorded; downloaded separately |
| Gemma 4 12B IT QAT | https://ollama.com/library/gemma4:12b-it-qat | Current official Ollama package retained intact, downloaded separately; its observed `/api/show` license starts with Apache License 2.0; full returned notice retained in private deployment evidence and SHA256 in model-lock.json |
| Qwen3.5 9B Q4_K_M candidate | https://ollama.com/library/qwen3.5:9b-q4_K_M and https://huggingface.co/Qwen/Qwen3.5-9B | Official complete package retained separately; Apache-2.0 notice/hash in candidate lock; failed local Q9 acceptance and not the current default |
| SenseVoice ONNX INT8 | https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models | Official preconverted model with observed/upstream checksum recorded in voice-assets.json |
| Piper zh_CN Huayan medium | Official sherpa-onnx tts-models asset; model's MODEL_CARD | Local evaluation only: supplied card says dataset license **Unknown**; not represented as commercially cleared or redistributed in deliverables |
| Ollama | https://github.com/ollama/ollama/releases/tag/v0.40.13 | Exact official binary archive SHA256 verified; original files retained in user-local installation |
| Electron / Chromium | Desktop package LICENSE.electron.txt and LICENSES.chromium.html | Bundled by electron-builder; original notices retained |

Frontend package-specific notices are also included under
`apps/desktop/resources/AC1-THIRD-PARTY-NOTICES.md` and `resources/licenses/`.

Before publishing or selling a derivative, review the frontend commercial terms,
the specific character assets, Cubism Core SDK publication requirements (including
Expandable Application classification), and replace or clear the Huayan dataset
license. Owning a custom character illustration does not grant SDK distribution
rights. The local build and source patches are not a substitute for those rights.
