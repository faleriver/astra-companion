# MT1 实际模块与改动职责

基线：root `cec5e7c3b6267ef0b9095af1b480644d9686a881`，backend `29ca05683e020417b0ccf0dee8a603cda99696b3`，desktop `a63c749286a3640781397522704faf3ceb3888bd`。开始委派前均干净。2026-11-01备份于 `.runtime/mt1/checkpoint`，包括三仓库bundle、配置/锁/补丁及SQLite一致备份；原用户记忆关闭，schema v1，记忆/候选为0。以下是实施职责，不是验收结果。

| 实际位置 | 已有职责 | MT1增量 |
|---|---|---|
| `services/core/src/astra_core/core.py` | 唯一SQLite entities/kv/审批/记忆写入 | 兼容迁移、版本与revision、相关召回、范围/依赖失效、候选hash和来源绑定 |
| Core `schemas.py/server.py/mcp_server.py` | 参数白名单、UI/tools角色、UDS | 第三受限backend-memory角色；模型不可采纳/伪造来源；UI管理扩展 |
| backend `ac1_runtime.py/ac1_model_config.py` | 本机身份与认证、模型桥 | 受控MT1配置桥与能力诊断 |
| backend `websocket_handler.py/conversations/*` | 会话任务、全局生成锁、TTS/WS提交 | 请求ID/模式/记忆revision绑定、真实阶段、撤销与停止隔离、选择范围摘要 |
| backend `agent/agents/basic_memory_agent.py` | 近期历史、工具回合、旧memory_list注入 | MemoryBundle替代全表注入；同轮thinking保留/跨轮清除；保留执行回执守卫 |
| backend `agent/stateless_llm/ollama_llm.py` | 原生NDJSON、结构化tool_calls、最终内容 | think布尔映射、容量/总预算/deadline、无正文阶段事件、明确未完成 |
| 新小型backend `ac1_generation.py/ac1_budget.py` | 无 | per-turn状态与预算；不增加推理服务或框架 |
| desktop Footer/use-text-input/vad-context | 文本/手动录音入口 | 普通/深入一次性枚举、请求ID；无任意options |
| desktop websocket-handler/history/audio-task | WS消息、显示历史、音频/口型队列 | 阶段和实际来源显示、撤销清旧队列；不接收thinking正文 |
| desktop AstraPanel/main/preload/shared/astra | 记忆管理与窄IPC/原生确认 | 记住这条、选消息范围摘要、编辑预览、版本绑定采纳/更正；不新增通用IPC |
| root `mt1_runtime.py/config/mt1.json` | 无 | 两个生成模式与摘要预算/feature flags的受控配置，不含第二份模型选择 |
| root `scripts/ac1.py`及恢复/打包脚本 | 进程归属、固定模型、恢复 | 保留Gemma/keep300；仅关闭MT1特性，不恢复数据库/历史工程 |

真实用户记忆开关保持原值。验收用独立Core数据/运行目录与合成输入；任何真实库迁移均在备份后、通过fixture验证后才重启执行。模型和MCP没有配置写权限；同Unix用户进程的既有边界不被文件权限夸大成隔离或加密。
