# AC1 G12 本机接入报告

2026-11-01，Asia/Shanghai。**Gemma 已真实接入并作为当前默认运行；完整验收未通过，G3 技术准确性未达标。** 不把下载成功或自动化回归通过当作技术回答正确。

## 实际模型与配置

- 原工程 `/home/s/Projects/astra-companion`，复用原用户级 Ollama **0.40.13**，未升级运行器。
- 官方 `gemma4:12b-it-qat`，11.9B、Q4_0，包大小 7,151,003,754 bytes；完整 digest：
  `38044be4f923e5a55264ed7df4eaac2676651a905f735197c504045140c02bd3`。
- 原包完整保留，renderer=`gemma4-large`，parser=`gemma4`；实际 show 支持 thinking `[false,true]`，每次请求原生 `think:false`，实测无 thinking 输出。
- 统一受控配置 `config/local-model.json`：4096 上下文、单模型驻留、单生成并发、keep_alive=300 秒；temperature=1、top_k=64、top_p=.95。
- 现有 focus/rest 不是可信的工作/学习生成模式，因此统一 `num_predict=768`；配置记录的 384/1024 备用值没有伪装成已启用的模式。长度截止会明确提示继续，不执行截断工具参数。
- q8_0 KV、Flash Attention 实际加载成功，日志确认 flash enabled；未进行不必要参数试探。CPU 语音仍限两线程，Ollama 已解除这项限制。
- 只走 loopback `/api/chat`，无云端回退，无图片/原始音频模型输入；旧 Qwen 文件仅保留回退，测试期间从未加载旧模型。

锁与实际 payload 分别见 `model-lock.json`、`../tests/g12_backend_results.json`、`g12-cold-result.json`。

## 延迟与资源

这是必要验收调用的客户端计时，不是吞吐排名或长压测。下表为模型最终文本首段，未计入物理播放。

| 样本 | 首段最终文本 | 总时长 | 输出 token |
|---|---:|---:|---:|
| 首次冷请求，实际 Astra 人设 | 55.654s | 61.715s | 10 |
| 实际人设连续热请求 1 | 0.805s | 4.317s | 34 |
| 实际人设连续热请求 2 | 0.819s | 9.471s | 83 |
| 实际人设连续热请求 3 | 0.799s | 8.432s | 68 |

冷样本 load=21.025s、prompt eval=34.496s；常规完整重启后的语音样本模型 load=8.238s，合成 ASR→模型→TTS 首段显示 12.555s、总计13.119s。不能用约0.8s文本首段声称语音实时开始。另有一次短人设预备测试，已明确排除正式热样本，保留在私有证据目录。

Ollama 初次实际卸载 **27/49 层到 GPU**，完整重启后 **25/49 层到 GPU**，余下使用 CPU；未强制全 GPU。四个只读采样窗口共1057样本、1086.26秒，覆盖实际调用与必要编译/回归，期间保留正常桌面应用和 Astra。

- 全设备显存峰值 **7302 MiB / 8151 MiB**，包含桌面与其他应用，不能全部归于模型。
- 最低 MemAvailable **3962.92 MiB**；没有 OOM、被监控入口退出或持续低于512MiB的告警。
- 观察窗口全系统累计 swap-in 104759页（约409.2MiB）、swap-out 548366页（约2142.1MiB），每页4096字节。初载确实增加换页，后续窗口主要为零/少量换页，不能把已有 Swap 用量算成新模型持续换页。
- 未观察到明确持续交互卡顿，实际 Web 加载/输入/播放可交互；未伪称已重新肉眼验证整个 GNOME 桌面。监测未触发任务停止线。
- 除第一个600秒窗口自然结束，后续窗口在计划维护前或验收结束后显式终止；`sampling_cancelled=true` 是采样结束，不是模型取消或崩溃。入口 PID 的 CPU/RSS不聚合后代，负载结论采用系统采样及 Ollama 实际分配。

详见 `g12-resource-aggregate.json`、四份 summary/JSONL 与 `G12_RESOURCES.md`。

## G1–G8 结果

| 项目 | 结果 | 证据与边界 |
|---|---|---|
| G1 身份与驻留 | 通过 | 实际 backend、payload、锁、诊断显示和 `/api/ps` 为同名同完整digest；同时仅一个主模型 |
| G2 连续中文交流 | 通过 | 实际人设三轮样本保留，回应疲惫、玩笑和澄清；非空、无推理标签 |
| G3 Java/Go 技术题 | **未通过** | Redisson首答及一次明确追问仍误读已有if；Go实现返回了错误表头。无静默长度截断，但正确性不达参考答案 |
| G4 自然工具与权限 | 修复后通过 | 忙不忙实际调用system_snapshot；CPU改为真实0.1s采样；20点提醒在隔离Core只产生pending且零提醒落地；否定不写、模型明确拒绝未授权读取，另行结构化负例被Core拒绝 |
| G5 停止与隔离 | 通过 | 真实WS生成中停止后发新消息，返回新答案无旧marker；取消、碎片和审批边界另有回归 |
| G6 语音与窗口 | 软件链路通过 | 原CPU Piper合成输入→SenseVoiceSmall→新Gemma→2段有效WAV；相同build的Web真实Audio播放 ended=2、lip_ready=true；原生普通窗口首次帧正常 |
| G7 回归与资源 | 通过 | `scripts/test.sh`整套167项exit0；离线恢复修复后新增14项并重测受影响57项，合计**181项通过，0失败，0跳过**，typecheck通过；资源未触发停止线 |
| G8 恢复与最终入口 | 通过 | 三仓库checkpoint/bundle与一致SQLite备份；限定文件hash的完整回退入口；正常停止全服务后从原GNOME入口启动，四服务及Live2D帧就绪，新Gemma语音实跑通过 |

181=57 Core/launcher +57 G12配置/资源/回退 +18后端原回归 +16后端G12 +33桌面（不重复计数）。首次最终整套167通过后，仅离线恢复helper发生变化，新增14项，受影响配置/资源/恢复57项重测通过。早期一个配置fixture因新权限要求失败，修正fixture权限后重测；旧语音fixture的模型自述姓名断言已替换为真实模型身份与音频检查。失败日志保留，不隐去测试修复过程。这些修复不等于改进模型技术正确性。

G3具体反例：代码已有 `if (tryLock(...))`，获取失败不会进入其中的 finally；5秒租期短于8秒业务，持锁失效后 unlock 的异常与所有权应正确解释。Go `1→2→3` 删除2应返回 `1→3`，生成代码却移动了 head 并最终返回3。一次追问未纠正，不再刷样本、不调整温度或开启思考冒充通过。原始答案、摘要绑定及人工语义核验见 `../tests/g12_backend_manual_review.json`。

G4曾出现审批前的过早承诺，已用一轮有证据的文本门控修正：携带工具时先完整接收结构化调用，有调用则等Core真实结果；pending只显示尚未执行。没有从普通文本/代码块抽命令的执行路径。

本次不重新要求用户物理设备验收：**本次软件链路已测，物理设备未重新复验**。旧阶段用户确认麦克风、声音与口型的记录仅为历史事实；音色按用户要求未调整。Web播放不是Node伪造ACK，合成WS的ACK也未冒充实际播放。

## 当前交付、启动与回退

当前保留用户指定Gemma作为默认，因为工具、安全、资源与运行兼容均通过；G3质量失败不属于任务限定的硬阻塞回退条件。**当前状态是接入已落地、完整验收未达标，不能宣告全部升级验收完成。** 技术回答尤其生成代码必须核对，本次有真实错误证据。

正常闲置300秒后模型会自动卸载以释放资源；最后复查显示新模型身份仍锁定、驻留为空、四服务就绪，这是正常生命周期，不是切回旧模型。实际新模型运行及之后闲置状态都保留在 `g12-final-runtime.json`。

照常从 GNOME 的 **Astra 桌面伴侣** 打开。实际菜单文件仍为 `/home/s/.local/share/applications/astra-companion.desktop`，执行原 `scripts/launch.sh`。完整停止后通过 `gtk-launch astra-companion` 验证，12.947秒四服务及Live2D首次帧就绪；该项没有用终端补启动冒充成功。也可运行原 `./scripts/launch.sh`、`./scripts/stop.sh`。

完整回退（恢复本次前的配置、模型锁与相关源码，保留现有数据库/语音/授权）：

```bash
cd /home/s/Projects/astra-companion
python3 scripts/g12-rollback.py --dry-run
python3 scripts/g12-rollback.py --apply
```

回退预检要求checkpoint、三个bundle、旧权重、运行器及所有纳入恢复的文件hash一致；后续用户修改会被保留并阻止混合恢复。脚本正常停项目自有服务、卸载Gemma、恢复旧源码与快照、重新构建旧前端、启动并核对旧模型身份。数据库从不自动覆盖。实际恢复流程仅在隔离fixture执行，本机只作完整manifest dry-run并核对旧权重离线可用，未为演示强行回退成功运行的Gemma。Ollama实际采用v2清单，恢复检查同时识别v2与legacy，并校验完整digest、config和全部权重blob存在及大小；不沿标签指针任意跳转。

checkpoint位于 `.runtime/g12/checkpoint`，包括代码bundle、配置及SQLite一致性备份。安装/恢复脚本已默认使用固定Gemma，现有pin不匹配就报错，不偷偷重新认领标签。两份上游补丁在精确基线 `git apply --check` 通过；详见 `G12_PATCH_RECOVERY.md`。原入口为源码模式，无需重打deb/AppImage；旧安装包不代表这次Gemma版本。

用户原数据、授权、记忆开关和语音配置核验不变，见 `g12-preserved-state.json`。未改驱动、系统Python、GNOME、全局代理/DNS、Swap或开机自启，未增加云端、任意Shell或自由路径权限。
