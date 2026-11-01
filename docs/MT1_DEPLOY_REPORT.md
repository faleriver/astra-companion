# AC1-MT1 实测交付报告

实测日期：2026-11-01（Asia/Shanghai）。本轮固定现有 Gemma，未执行历史 G12/Q9 回退，没有换模型、重建工程或自动启用真实用户记忆。

**结论：记忆增强和真实普通／深入模式已实现，必要软件链路通过；技术准确性仍未达标，不能称为可靠编程助手。** 深入模式可能等待一至两分钟，固定 Java 变体一次在180秒超时，失败保留。原GNOME入口已启动新版，原生角色首帧诊断通过；本轮没有重新请求真人确认麦克风、听见声音或肉眼口型。

## 1. 基线、版本和保护

- 根基线 `cec5e7c3b6267ef0b9095af1b480644d9686a881`，在此基础保留已有成果；初始工作区清洁。实施前保存三仓库git bundle、受控配置及SQLite在线一致备份到私有 `.runtime/mt1/checkpoint/`。这些备份未被恢复到真实库。
- 最终backend：`26529ec2b86966697227736d99c6c025aa405299`；desktop：`cd05703721f1b5e71eb20b57bfc36c50b1bfb081`。可重建补丁与SHA在 [upstream-lock.json](upstream-lock.json)，固定v1.2.1基底正向apply及当前源码反向apply检查均通过，见 [源码核验](../tests/mt1_source_repro.json)。
- Ollama用户级原执行文件0.40.13；唯一模型 `gemma4:12b-it-qat`，Q4_0，完整digest：`38044be4f923e5a55264ed7df4eaac2676651a905f735197c504045140c02bd3`。show支持tools/thinking，实测请求明确使用true/false。`config/local-model.json`内容与基线一致。
- Ubuntu26.04.1、kernel7.0.0-38-generic；RTX5060 Laptop，8151MiB，NVIDIA595.99.02。没有改驱动、系统Python、全局代理、Swap或登录自启。SenseVoiceSmall INT8与Piper Huayan继续CPU运行，不更换音色。
- 单模型、单生成槽；保留原云端禁用、项目授权、单次审批、Core真实执行回执及不执行不能宣称成功的门控。历史权重仅在磁盘保留，测试未同时加载其他模型。驻留时间仍为原300秒。

## 2. 记忆实现与实际效果

继续使用原SQLite `entities`。迁移2加入版本、状态、来源、scope、主题、采纳时间、到期、版本化依赖和全局revision，以及只含ID/version/time的墓碑。迁移前用SQLite backup API包含WAL；兼容、重复启动、故障事务回滚、关闭增强后的旧库启动都有隔离测试。真实库已迁移到1、2，原记忆开关false、实体0保持原值；本轮未导入历史、未采纳真实用户资料。

可信手输或本人server message ID可直接建立精确候选；摘要仅使用所选权威ID范围，原生think=false、512输出、tools为空、memory为0。候选可编辑，采纳核对当前hash/version与过期时间；UI角色才可采纳，模型自述或伪造来源不能同意。第三个backend-only memory token不能审批、修改设置或授权。摘要固定标为待核验的未验证摘要，不把助手口头承诺升级为事实。

轻量中文bigram、标识符、主题同义词召回，无新向量模型。过滤未采纳、过期、无关、跨项目、失效依赖；最多一条通用学习偏好加四条相关条目。实际输入只含受预算约束的id/version/短内容，UI保留来源、scope、理由与实际被使用的bundle。更正/删除递归清理依赖正文，revision变化取消旧生成、丢弃候选、清队列和口型；不扫描可见历史复活条目。

实际隔离库流程见 [四次真实Gemma调用](../tests/mt1_backend_memory_live.json)：

| 实测 | 结果与证据 |
| --- | --- |
| M07 采纳“例子优先Go，先例子再原理”→全新后端worker | 实际bundle v1，空初始history，payload确有记忆，回答使用Go例子 |
| M08 完整重启隔离Core与后端worker→新会话 | 原ID/version仍召回，未携带上次messages，回答使用Go |
| M09 更正为“这阶段示例用Java，先例子再原理” | 同ID v2；新会话bundle只含新版本，回答改用Java |
| C01 新会话＋更正记忆＋深入 | bundle v2、think=true、2048预算、真实thinking及非空最终答案，约137秒完成 |

删除、关闭、依赖摘要失效、短词Go/锁/408、范围授权撤销、停止race、秘密负例与独立flags，主要通过真实隔离Core＋捕获payload验证，而非让模型反复猜是否遗忘。见 `mt1_memory_test.py`、`mt1_backend_core.py`、`mt1_memory_flags.py`。

[一次真实范围摘要](../tests/mt1_backend_summary_live.json)只送两条所选server IDs，选外哨兵未入payload；Core生成一个未采纳候选，无自动保存。真实库记忆开关始终false，测试库与用户库分离。

删除不承诺抹除已显示聊天、已听音频、导出、独立备份或SQLite介质痕迹。迁移备份不会自动回灌。详见 [隐私与权限](MT1_MEMORY_PRIVACY.md)。

## 3. Thinking、预算与工具

`config/mt1.json`独立于模型身份与用户记忆同意。renderer只发送枚举和request ID，不能传任意options、URL或context。深入只针对一次发送，随后回普通；语音结束发送同样绑定mode/request ID。真实阶段来自原生事件，不显示thought正文、假进度或预估剩余时间。

| 模式 | think | ctx | 单次输出上限 | 输入估算上限 | 余量 | 记忆（输入内） | 单轮总输出 | 总时限 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 普通 | false | 4096 | 768 | 3072 | 256 | 384 | 2304 | 600s |
| 深入 | true | 4096 | 2048 | 1792 | 256 | 256 | 4096 | 180s |
| 所选范围摘要 | false | 4096 | 512 | 3328 | 256 | 0 | 512 | 180s |

聊天最多3个模型调用，摘要1个，输出预算包含thinking与最终内容。完整系统、模板、历史、记忆、当前问题、工具schema、活跃配对、工具结果和同轮thinking都计入输入。只移除低相关记忆或完整旧用户轮次；当前问题、关键规则和活跃配对不静默剪裁。length空答、部分答、stop空答、超时都显式标记未完成，不自动普通补答。

没有可用的匹配精确tokenizer，未编造tokenize接口。11个真实中文/代码/后端记忆样本的v1估算约为actual的2.996–3.128倍。首次深入工具首轮Core成功，第二轮未发出、通用错误结束：该失败原样保留，其当时第二轮估算未记录且thought已清除，**不补造旧计数**。随后补显式预算错误与一次固定0.6经验校准；11个校准样本仍至少约1.797倍实测输入，后续工具续轮为1516估算/913实际，约1.66倍。它不是普适Unicode上界或精确计数。

最终请求顶层`truncate:false, shift:false`，本机合成17,613-token输入在4K返回HTTP400明确拒绝，未静默移动上下文。保留实际`prompt_eval_count`上限检查。原始v1、校准v2及无正文分块计数在 [校准记录](../tests/mt1_budget_calibration.json)；[原生拒绝验证](../tests/mt1_native_budget_probe.json)。

为保持4K工具可用，仅压缩SHA匹配的上游Live2D冗长演示段，保留所有表情映射、标记语法、原persona、安全与interrupt规则；未知自定义规则原样保留。仅system_snapshot提供明确标“省略”的确定性模型投影，完整Core原文保留UI，错误不改成功，真实receipt和call ID不变。其他工具不做通用截断。

[真实WS结果](../tests/mt1_backend_ws_results.json)保留首个T12失败、真实thinking中停止后新普通请求成功，以及一次针对修复验证的T12成功：两轮think=true，第一轮657估算/329实际，第二轮1516/913；同轮thought字段临时完整保留，最终回答非空。第二轮首文本约1.985秒，原生两次生成共约57.91秒。记录总89.53秒包含当时ACK等待；之后发现并修复固定30秒ACK匹配问题，不把差值归因模型。

当前ACK按request ID匹配，发送synth-complete前先注册waiter；即时ACK有效，旧ID或缺ID不能释放新轮，legacy无turn兼容。修后实际语音与浏览器播放都到达正常终态。思考只在同一用户工具轮的后端RAM暂存，下一轮、取消、异常均清除；不进DB、持久历史、日志、UI、TTS或导出，合成哨兵测试覆盖这些边界。

没有进行8K资格检查：4K三个深入技术样本已有完整最终答案，失败变体为180秒超时且有部分答复，不是2048输出length耗尽。`deep_8k_qualified`为false，普通/深入仍4K，没有自动扩到8K或16K。

## 4. 技术准确性，独立于功能

固定G12 Java/Go原题及各一份未对Gemma使用过的等价变体，普通／深入各一次，全新一条user消息，原始persona SHA不变，记忆、工具和TTS关闭，采样不变。共8首答，不重试、不挑答案，不把参考或判定写入模型提示。基准使用原persona；完整桌面对话另含上述展示规则。技术首答使用校准前v1，记录不重写；后续输入估算校准不构成技术题重测。

| 样本 | 总耗时 | 结束 | 固定标准人工判断 |
| --- | --- | --- | --- |
| java-original-normal | 45.806s | stop | 错误：杜撰不可重入／永久占锁等风险 |
| java-original-deep | 117.089s | stop | 部分正确：核心租约分析正确，漏获取失败控制流 |
| go-original-normal | 25.754s | stop | 部分正确：函数正确，原循环控制流解释有误 |
| go-original-deep | 131.753s | stop | 正确 |
| java-variant-normal | 46.430s | stop | 错误：杜撰重复释放及等待保证获锁 |
| java-variant-deep | 179.997s | 180s deadline | 超时未完成：有答复前缀，无完整答案 |
| go-variant-normal | 25.471s | stop | 正确 |
| go-variant-deep | 131.097s | stop | 正确 |

Java按锁定Redisson3.52.0源码人工核对，4份都未完全通过固定7项要求；深入原题的核心租期与所有权解释正确，控制流漏项不能当完整通过。Go四份原样函数经人工安全审读、hash绑定，在无网络bwrap内独立编译，空链表/头/中/尾/不存在/连续/全匹配/重复中间共8边界均通过；普通原题解释仍有错误，完整语义为3/4。

因此本组是3份完整正确、2份部分正确、2份错误、1份超时未完成。样本少，不计算泛化提升百分比，也不宣称可靠程序员。

原始全文、参数、时间与失败：[首答账本](../tests/mt1_technical_results.jsonl)、[Java人工审查](../tests/mt1_java_review.json)、[Go人工审查](../tests/mt1_go_review.json)、[原样Go隔离结果](../tests/mt1-go/)。无原始thinking正文。

## 5. 语音、桌面与资源

最终 [软件语音链](../tests/mt1_backend_voice_ws_results.json)通过合成Piper输入→真实WS→CPU SenseVoice→Gemma普通4K/768→CPU Piper有效WAV→request ID绑定ACK→completed。首段音频 2.677s，总 5.337s；旧无ID ACK样本保留previous_runs，不冒充最终协议。最终文本起点可查看generation stats，音频计时包含ASR/生成/合成，不能当模型首字延迟。

[真实Chrome播放](../tests/mt1_browser_playback.json)：普通回复“你好，语音测试正常。”，实际WebAudio playing=2/ended=2，lip_ready=true、code=OK，正常终态约4秒；已恢复测试浏览器语音关闭。不是仅发送ACK，也不冒充真人听见。未获取物理麦克风，没有重新人验声音品质或肉眼口型，旧的真人通过记录仅为历史记录。

原GNOME应用入口 `astra-companion.desktop` 实际gtk-launch成功，四服务owned/ready，原生renderer/Live2D first-frame=true。普通窗口继续使用；不新增Wayland置顶/穿透承诺。Chrome还验证了真实深入可选、普通默认和停止保留未发送草稿；记忆中心的原生UI采纳/确认由IPC及Core隔离自动化验证，本轮没有肉眼逐项原生点击验收。见 [最终状态](../tests/mt1_final_status.json)、[原入口记录](../tests/mt1_original_entry.json)。本轮更新源码入口与重建补丁，没有将历史独立AppImage/deb重新宣告为MT1安装包。

| 只读观测 | 技术检查期间600秒 | 语音/回归期间约120秒 |
| --- | --- | --- |
| 最低MemAvailable | 4798.93MiB | 5352.31MiB |
| 整卡VRAM峰值（含桌面） | 7140/8151MiB | 7501/8151MiB |
| 实际owned推理worker RSS峰值 | 4523.91MiB | 4358.09MiB |
| worker CPU峰值（单核=100） | 895.21% | 804.08% |
| 系统swap-in/out页增量 | 38037 / 39746 | 9233 / 68609 |
| OOM/低内存/多模型停止告警 | 无 | 无 |

页大小4096字节，计数是整个系统，不能全归因模型；已有Swap存量不是失败判断。采样覆盖实际`llama-server`，不把uv监督PID当全部模型。初期两个嵌入采样未识别worker，未以其CPU结果作完整推理证据；修后独立采样和后续样本均明确识别worker。保留原其他桌面应用，无专门长压测。见 `mt1_resources_live.jsonl` 与 `mt1_voice_resources.jsonl`。

固定技术样本三个完成的深入首thinking约1.25–1.53秒，最终首字约90.36–105.36秒；总117–132秒。普通首个冷样本首字13.60秒，其余三个约1.06–1.34秒。只是这些样本，不编p95，不保证复杂题或冷载速度。

## 6. 回归、恢复与使用

最终实际执行 `bash scripts/test.sh`：**366 passed、0 failed、0 skipped，typecheck通过**。原229有效覆盖全部保留，新增覆盖兼容迁移/权限/召回/失效/敏感输入、模式字段/碎片流/预算/取消/ACK、真实隔离UDS和UI合同。完整日志 [mt1_regression.log](../tests/mt1_regression.log)，分组 [summary](../tests/mt1_regression_summary.json)。另外保留默认mock的四阶段记忆与一次摘要工作流证据，真实LLM、技术正确性和物理验收不混入单元测试计数。

实际执行 [新特性恢复验证](../tests/mt1_feature_recovery_live.json)：关闭两特性→原Gemma普通think=false/4K/768真实回复→重新启用两能力。前后settings（除revision元数据）、全部entities的SHA一致，`enable_memory=false`、`voice_enabled=false`与初始一致，实体仍0；模型配置完全一致，不回灌数据库、不恢复历史源码、不切Qwen。真实用户记忆没有被测试开启。

继续从GNOME **Astra 桌面伴侣**启动，也可：

```bash
cd /home/s/Projects/astra-companion
./scripts/launch.sh
python3 scripts/ac1.py status
```

输入旁选择“深入 · 仅本轮”。要使用长期记忆，自己在原生助手面板开启记忆并逐条预览采纳；“记住了”的模型话语不是保存回执。用法见 [MT1_USAGE](MT1_USAGE.md)。

只关闭新特性，不动模型和用户库：

```bash
# 默认预检
python3 scripts/mt1-features.py --disable all
# 实际关闭并重启本工程owned服务
python3 scripts/mt1-features.py --disable all --apply
# 也可分别 --disable memory 或 --disable thinking
# 恢复能力；不会替你开启用户记忆同意
python3 scripts/mt1-features.py --enable all --apply
```

见 [MT1_RECOVERY](MT1_RECOVERY.md)。官方协议事实与本项目工程取舍分开记录于 [SOURCES](SOURCES.md)。剩余边界是技术准确性、深入时延、未重新人验物理设备和原生界面全流程；本轮不再换模型或扩张候选。
