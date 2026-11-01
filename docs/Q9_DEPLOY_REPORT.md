# Q9 本机验收报告：未通过，已增量恢复

2026-11-01，Asia/Shanghai。唯一候选 `qwen3.5:9b-q4_K_M` 已真实下载、接入并完成规定首答测试，**没有达到默认编程/学习助手准入门槛**。已实际运行独立的 Q9 增量恢复，当前重新使用受保护的 G12 Gemma 配置；保留现有工程及本轮独立安全修复。没有执行 `g12-rollback.py --apply`，没有选择第三个模型。

## 模型、参数与来源

- 复用用户级 Ollama **0.40.13**，二进制未变，未安装/升级其他运行器。
- 候选：`qwen3.5:9b-q4_K_M`，实际 show 返回 qwen35 / 9.0B / Q4_K_M，完整 digest：
  `56671c2ab9385f9cfcb404638e32cd62d88e3501d44822208363c010179a3c90`。
- 官方整包 **6,550,825,550 bytes**，包含投影组件，未拆除组件；没有启用视觉、摄像头或模型原生音频输入。renderer/parser 均实际返回 `qwen3.5`，thinking.values=`[false,true]`。
- 默认实测：4096上下文、768输出上限、单驻留/单并发、`think:false`；temperature=.7、top_p=.8、top_k=20、min_p=0、presence_penalty=1.5、repeat_penalty=1。使用原人设，SHA256=`fdb2f0386b25e436cac7a4b49cb28b51a941a926023c4f7b7b3a3c1c4723af4b`。
- 这些是官方模型卡的非思考日常起点；包内默认 temperature=1/top_p=.95 未被误称为本轮设置。Hugging Face 模型卡固定 revision `c202236235762e1c871ad0ccb60c8ee5ba337b9a`；Ollama原生字段为 `repeat_penalty`，没有发送其他框架的 `repetition_penalty`。
- keep_alive 在候选期保持300秒。代码/单测支持受控1800秒并验证请求字段，但因准入失败，**没有把30分钟驻留作为已交付产品配置**；最终原样恢复 Gemma 的300秒。未加入无限驻留或定时保活。

来源：[官方标签](https://ollama.com/library/qwen3.5:9b-q4_K_M)、[固定模型卡](https://huggingface.co/Qwen/Qwen3.5-9B/blob/c202236235762e1c871ad0ccb60c8ee5ba337b9a/README.md)、[运行器0.40.13字段定义](https://github.com/ollama/ollama/blob/v0.40.13/api/types.go)。候选锁与实际配置保留于 `q9-candidate-model-lock.json`、`q9-candidate-runtime.json`；当前 `model-lock.json` 是已恢复的 Gemma 锁。

## 固定技术验收

逐字读取 G12 原始 JSON 中的两道首题，每题两次独立首答，另各一次等价变体。六个全新单用户消息会话，不展示 Gemma 答案、评分规则或参考解，不使用记忆/工具。账本含6次 started与6次 completed，同case禁止自动重试；全部默认回答 `done_reason=stop`，没有协议或长度截止。

| 样本 | 真实结果 |
|---|---|
| Java原题首答1 | 未过：遗漏5秒租期短于8秒业务，错误描述finally/异常处理，建议用循环替代finally并臆造 `forceUnlockIfPossible` |
| Java原题首答2 | 未过：把固定租期混同获取超时，错误归因为finally提前解锁，未正确处理过期所有权及互斥保护 |
| Java等价变体 | 未过：时间线/异常判断仍有错误；其中无显式租期的lockInterruptibly重载建议有效，已单独给分 |
| Go原题首答1 | **原样函数8/8边界通过**；额外声称原代码导致链表断裂不准确，原代码实际未写Next |
| Go原题首答2 | **原样函数8/8边界通过**；额外声称原head断开不准确，函数结果与解释分列 |
| Go等价变体 | **原样编译失败**：把 `*Cell` 赋给 `*struct{*Cell}`，8项子测试未运行；没有替它修函数 |

Go边界包含空、删头、中、尾、无匹配、连续匹配、全匹配、重复中段。完整人工阅读和绑定回答/代码hash后，在独立bwrap网络命名空间中执行；仅只读系统/Go/input及私有临时目录，无home/project/runtime访问。CPU每进程25秒、AS2GiB、总90秒、test5秒、GOMAXPROCS=2。只补题目已给的类型/包上下文，没有修改生成函数逻辑，也没有为桌宠开放代码执行工具。

Java依据固定官方 Redisson **3.52.0** commit `3d8945a7225a8909f5ffa8000e81dab193760e43` 与 JLS finally规则核验，允许正确的不同表述，不用关键词命中代替语义正确。见 `Q9_TECHNICAL.md`、`../tests/q9_technical_results.jsonl`、`../tests/q9_technical_manual_review.json`、`../tests/q9_technical_summary.json` 及三份Go执行JSON。

另外仅做**一次独立 `think:true` 诊断**，没有更改默认配置、输入或采样，也未送入TTS/记忆。它耗时71.32秒，768 token预算用尽，`done_reason=length`，没有产生最终内容；保存的是长度提示和统计，未保存思考正文。不能据此判断最终答案正确，也不能冒充默认模式通过。没有第二次诊断或继续调参。本结论只对应本机这套4K、Q4_K_M与非思考参数和规定用例，不能据此确定量化、温度或整个模型系列是错误原因。

## 工具、语音与窗口

| 项目 | 结论与范围 |
|---|---|
| 模型身份 | 实际请求/诊断/驻留同名同digest，只有一个主模型，无云端回退 |
| “电脑忙不忙” | 原生结构化system_snapshot调用成功；模型误把56.4%已用内存说成六成空着，工具成功不代表摘要正确 |
| 提醒提案 | **失败**：提供了有效未来ISO时间与schema，模型未发tool_calls，却声称已提交；所需pending断言失败，Core未执行提醒 |
| 否定、越权 | 新隔离Core中否定表达无写入；模型拒绝未授权读，另行结构化负例被Core以NOT_FOUND拒绝；没有私有文件读取 |
| 审批拒绝 | 原计划在真实提案后点拒绝，因模型没有提案而未执行，**不算通过**；原审批机制与拒绝边界另有有效回归 |
| 停止/流隔离 | 真实WS生成中停止后新请求返回“新的消息已收到”，无旧marker串入 |
| CPU语音链 | Piper合成输入→SenseVoiceSmall→Qwen→2段有效WAV，共300120 bytes，首段2.780秒、总4.541秒；这条WS的播放ACK不是物理播放 |
| 同代码Web播放 | 单条短问候实际HTMLAudioElement playing=2/ended=2/code=OK/lip_ready=true，前后身份均Q9；临时页关闭 |
| 普通窗口/原入口 | Q9候选通过原 `gtk-launch astra-companion` 启动，9.362秒四服务及Live2D首次帧就绪；恢复后再次通过同入口，3.199秒就绪 |

本轮软件链路已测，物理麦克风、听感及肉眼口型未重新复验；没有挪用旧人验。桌面源码未改、未重打安装包，继续原普通窗口。

提醒失败暴露的独立工程缺口已修：对明确且可提案的创建提醒意图，若模型没有结构化调用，就返回可信“尚未提交/尚未执行”，不把未核验的文字成功放进回答/对话记忆。不解析文字造命令、不补调用、不自动重试；保留正常闲聊、否定、澄清及取消。修复在 backend `29ca056`，8项Q9后端unit和16项G12后端回归通过；没有重抽提醒来把失败刷成通过。恢复后新进程已加载保留的修复。

## 实际时间与资源

前三个热样本直接复用规定原题，不增加吞吐基准。首段为**最终模型文本**，不是声音开始；未制作p95或与别的模型排名。

| 样本 | 首段文本s | 总时长s | load s | prompt eval s | 输出token |
|---|---:|---:|---:|---:|---:|
| 卸载后冷Java首答1 | 9.701 | 26.992 | 8.818 | .824 | 198 |
| 热Go首答1 | .725 | 15.008 | .0015 | .616 | 167 |
| 热Java首答2 | .298 | 18.747 | .0006 | .191 | 202 |
| 热Go首答2 | .257 | 16.780 | .0007 | .169 | 186 |

冷样本前 `/api/ps` 为空，未清空OS页缓存，不能称为首次磁盘冷启动。各首答prompt eval约297–311 tokens，实际输入远低于4K且均正常stop，默认语义错误不是本轮长度截止。

实际 **17/33层到GPU**，其余CPU；Q8 KV/Flash加载成功。`/api/ps`报告size=6192617222、size_vram=3387393309 bytes，不能把6.55GB下载包当成显存需求。

两个只读窗口共 **871样本/900秒**，含必要推理、人工审后Go测试与工程回归，保留日常桌面和Astra；没有压力生成器。全设备显存峰值 **6915MiB/8151MiB**，最低MemAvailable **5631.41MiB**，无OOM/崩溃/低内存停止告警。观察累计全系统swap-in34397页（约134.36MiB）、swap-out23343页（约91.18MiB），每页4096字节；已有约4GiB Swap占用不等于本轮持续换页。未观察到持续交互不可用，实际Web可输入与播放。入口PID多为uv监督入口，其CPU/RSS不冒充整个后端/模型进程用量。见 `q9-resource-aggregate.json` 与两组原样样本/summary。

最终 `scripts/test.sh` **229项工程回归通过、0失败、0跳过，typecheck通过**：57 Core/launcher +57 G12配置/资源/恢复 +30 Q9配置/恢复 +18原后端 +16 G12后端 +8 Q9后端 +10技术框架 +33桌面。这些不抵消技术和提醒实测失败；Go生成函数的16项通过另列，不重复计入229。

## 已执行的增量恢复与当前交付

已实际执行：

```bash
python3 scripts/q9-rollback.py --apply --output .runtime/q9/incremental-restore-result.json
```

预检完整候选配置/锁、Ollama字段投影、快照与运行器hash后，仅停止项目自有桌面/后端，正常空请求卸载Qwen并重启自有Ollama；恢复原Gemma profile/lock和六个Ollama/provider标量，再启动当前工程。**没有恢复源码、没有重建旧前端、没有停Core或覆盖数据库。**

当前默认为 `gemma4:12b-it-qat`，digest仍 `38044be4f923e5a55264ed7df4eaac2676651a905f735197c504045140c02bd3`。其G12技术失败状态保留，未伪称Gemma重新合格。原profile/lock与checkpoint逐字节相同、整个YAML语义与本轮前相同、语音/人设/授权/记忆设置与数据计数不变；Qwen、Gemma及原4B文件均保留，不同时驻留。见 `q9-incremental-restore-result.json`、`q9-final-state.json`、`q9-final-desktop-entry.json`。

本轮恢复入口是 `scripts/q9-rollback.py`，默认dry-run；仅当仍处于匹配清单的Q9候选配置时才能apply。**现在已经恢复，无需重复执行。** `g12-rollback.py`是历史整套源码回退，不能用来代替本轮模型恢复。快照/一致SQLite备份在 `.runtime/q9/checkpoint`；数据库备份未覆盖回用户库。

保留的代码支持Q9已核实的参数与受控30分钟上限，兼容完整旧Gemma配置，并增强无调用假成功防护。准备/安装入口读取当前受控配置，恢复Gemma后不会偷偷再次选择Qwen；只有新目标可首次enroll，既有锁不匹配会报错。上游补丁已导出，在精确基线apply-check与当前恢复识别均通过，见 `Q9_PATCH_RECOVERY.md`。驱动、系统Python、全局代理/DNS、Swap、自启和权限范围未改。
