<div align="center">

# Astra Companion

**面向 Ubuntu 的本地优先桌面 AI 助手：独立零信任安全内核、可审计版本化记忆、离线语音链路与可追溯上游补丁机制。**

[English](./README.md) | **简体中文**

[![Core CI](https://github.com/faleriver/astra-companion/actions/workflows/core-ci.yml/badge.svg?branch=main)](https://github.com/faleriver/astra-companion/actions/workflows/core-ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Python 3.12](https://img.shields.io/badge/Python-3.12-3776AB.svg)](./services/core)
[![MCP](https://img.shields.io/badge/Protocol-MCP%20Stdio-000000.svg)](./services/core/src/astra_core/mcp_server.py)

</div>

---

## 项目简介

**Astra Companion** 是运行在 Ubuntu（Wayland / XWayland）上的本地化桌面 AI 运行时。项目基于版本锁定的 Open-LLM-VTuber v1.2.1，新增独立的 Python **安全内核（`services/core`）**，将模型推理、工具权限、文件系统访问、长期记忆管理与可选本机管理通道严格隔离在操作系统级与角色级边界之后。

LLM 推理、语音识别（ASR）、语音合成（TTS）与本地搜索均在本机完成，无需云端模型 API Key，任何写操作或副作用工具在用户显式确认前均不会执行。

## 核心工程特性

1. **三角色 Token 与 Unix Socket 隔离**：Core 仅监听用户私有的 `0600` Unix Domain Socket，将 `ui.token`（Electron 主进程）、`tools.token`（MCP 工具进程）与 `memory.token`（后端记忆客户端）严格分离；渲染进程与模型上下文均不可获取凭据。
2. **安全目录沙箱与参数绑定审批状态机**：项目目录默认全拒绝，通过原生目录选择器授予不透明 `root_id`，使用 `dirfd` 相对路径遍历阻断符号链接、硬链接、二进制及超大文件；模型发起的写操作/命令生成绑定 `params_hash` 的一次性待审批记录，UI 心跳断开 15 秒自动失效。
3. **可选隔离式本机管理通道**：高权限操作通过独立的 `root:root` 纯 Python 标准库执行器（`scripts/astra-admin-broker.py`）执行，不配置 `NOPASSWD` sudoers，密码不写入配置也不暴露给模型。
4. **经同意的版本化记忆与上下文预算控制**：记忆采用「预览 → 编辑 → 采纳」生命周期，采纳校验 `(proposal_id, expected_version, content_hash)`；更正、删除或禁用会递增 `memory_revision` 并即时失效旧引用。普通 / 深入模式的思考开关与输出 token 预算由服务端 `config/mt1.json` 严格锁定。
5. **模型摘要锁与可追溯补丁**：`config/local-model.json` 在启动时校验本地 Gemma 4 12B QAT 的完整 digest；上游源码通过 `docs/upstream-lock.json` 与 `patches/` SHA-256 锁定复现。
6. **克制的实证评测**：仓库完整保留工程测试与真实技术评测的负向结果（见 [docs/MT1_DEPLOY_REPORT.md](docs/MT1_DEPLOY_REPORT.md)），不夸大本地小模型能力边界。

## 快速开始

### 1. 运行安全内核测试套件（无需 GPU 或 Ollama）

```bash
git clone https://github.com/faleriver/astra-companion.git
cd astra-companion

uv sync --project services/core
uv run --project services/core pytest -q \
  tests/core_functions.py \
  tests/core_integration.py \
  tests/mt1_runtime_test.py \
  tests/mt1_recovery_test.py \
  tests/mt1_memory_test.py \
  tests/mt1_monitor_test.py \
  tests/host_access_core_test.py \
  tests/auto_memory_core_test.py \
  tests/web_search_core_test.py
```

### 2. 完整本地环境搭建与启停

需要提前安装 `git`、`uv`（Python 3.12）、Node.js 24+、`npm`、`ffmpeg`、`zstd`。脚本只准备用户级环境与依赖，不修改系统驱动、系统 Python 或全局代理。

```bash
# 恢复锁定版本的上游源码、应用补丁并准备本地依赖
./scripts/setup-local.sh

# 启动服务与桌面端
./scripts/launch.sh
python3 scripts/ac1.py status

# 彻底停止服务
./scripts/stop.sh
```

> 如需启用本地 SearXNG 检索，请将 `config/searxng/settings.example.yml` 复制为 `config/searxng/settings.yml`，把 `CHANGE_ME` 替换为 `openssl rand -hex 32` 生成的密钥，然后运行 `docker compose -f config/searxng/docker-compose.yml up -d`。

## 运行配置概览

- **默认模型**：`gemma4:12b-it-qat`（本地 Ollama，官方 Q4_0，启动校验完整 digest）。
- **推理与预算**：4096 上下文、单模型单并发；普通模式 `think=false / 768`，深入模式 `think=true / 2048`，摘要模式 `think=false / 512`（无工具/记忆）；思考内容仅驻留单轮后端内存，不入库不朗读。
- **离线语音**：ASR 使用 CPU 版 SenseVoiceSmall INT8；TTS 使用 CPU 版 Piper 普通话 Huayan。
- **隐私默认项**：云端模型、在线 TTS、截图、摄像头与登录自启均默认关闭；麦克风默认关闭并在结束或断线后释放设备。

## 文档索引

- [系统架构](docs/ARCHITECTURE.md)
- [安全模型与信任边界](docs/SECURITY_MODEL.md)
- [权限矩阵](docs/PERMISSION_MATRIX.md)
- [Core API 规范](docs/CORE_API.md)
- [完整本机访问与管理通道](docs/HOST_ACCESS.md)
- [记忆隐私与版本失效设计](docs/MT1_MEMORY_PRIVACY.md)
- [MT1 实测交付报告](docs/MT1_DEPLOY_REPORT.md)
- [第三方组件与许可边界说明](docs/THIRD_PARTY_NOTICES.md)

## 许可证

本仓库原创代码（Astra Core、脚本与配置）采用 [MIT License](./LICENSE)，与上游 Open-LLM-VTuber 的 MIT 许可证兼容。第三方模型、Live2D Cubism SDK 及语音素材仍受各自上游条款约束，详见 [docs/THIRD_PARTY_NOTICES.md](docs/THIRD_PARTY_NOTICES.md)。
