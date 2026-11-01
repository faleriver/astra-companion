# Q9 固定技术题复测计划与安全执行框架

本文件是**候选推理前锁定的规则与框架记录**，不是 Qwen 技术验收通过报告。
未修改 G12 原题、原始答复或人工核验文件，也未把旧答复/参考解提供给候选。
准备阶段未发出模型请求，未执行未经人工检查的模型代码。

## 固定输入与请求数量

原题只从 `tests/g12_backend_results.json` 的 `G3_redisson` 和
`G3_go_linked_list` 首条 `request_messages` 读取，每题必须恰为一条 user 消息。
脚本校验逐字 UTF-8 SHA-256，任何变化都拒绝采集：

- Java 原题：`96cca4644901d194edd80c4cad3f1a70a92a326ce74bcaa01e68eedd1b8ba006`。
- Go 原题：`64d43e6eeb2da2ab9a2840dd9e19232bd094346aca709fb7e55afc5ea32b7deb`。
- G12 原始结果文件：`3a3adffa209a49ccaf4330be683a0115df208c17864ab2315acb67b9ab749b33`。

唯一默认候选为 `qwen3.5:9b-q4_K_M`。固定六次独立首答，不选最好结果，
不用错误反馈修正后代替首答。root 串行调度顺序如下，兼作一次冷样本与三次热样本，
不为计时另加基准请求：

| 顺序 | case_id | 输入/计时角色 |
| --- | --- | --- |
| 1 | `java-original-1` | 原 Java 首答 1；要求请求前无模型驻留，冷样本 |
| 2 | `go-original-1` | 原 Go 首答 1；要求候选已驻留，热样本 1 |
| 3 | `java-original-2` | 原 Java 首答 2；新会话，热样本 2 |
| 4 | `go-original-2` | 原 Go 首答 2；新会话，热样本 3 |
| 5 | `java-variant-1` | 未见等价变体：独立 got/early-return 控制流，2 秒租期/5 秒业务 |
| 6 | `go-variant-1` | 未见等价变体：Cell/Key/Link、dropAll、保留非目标节点顺序 |

变体全文固定在 `tests/q9_technical.py`，不进入人设或长期记忆。
`python3 tests/q9_technical.py plan` 只展示计划，不请求模型。规则、提示与默认
参数共同绑定的 `plan_sha256` 为：
`5deafa8a91dc7dbdcd5857c09fa6a2caa00f918bcbe48ab282cf277279e71855`。

六次请求都使用现有 production `OllamaLLM.chat_completion`、一条新 user 消息、
新 adapter 实例、无 tools、无历史会话/记忆、无 TTS。原人设 SHA 固定为
`fdb2f0386b25e436cac7a4b49cb28b51a941a926023c4f7b7b3a3c1c4723af4b`。
默认固定 think=false、temperature=.7、top_p=.8、top_k=20、min_p=0、
presence_penalty=1.5、repeat_penalty=1、4096 context、768 输出预算。
模型/digest 必须通过现有受控配置核验；`/api/ps` 只允许该候选/完整 digest。

采集入口需 root 明确安排后逐条运行，例如：

```bash
upstream/Open-LLM-VTuber/.venv/bin/python tests/q9_technical.py collect --case java-original-1
```

结果追加到 `tests/q9_technical_results.jsonl`：请求前 started 与完成/error/interrupted
都 flush+fsync，保存完整文本/事件、原 generation stats、提示/配置/人设/答复摘要、
驻留元数据和客户端计时。stats 保留 API load_duration、prompt_eval_duration/count、
eval_count、first_content、total_duration、done_reason 与实际请求参数。失败和长度截止
原样保留，不能静默重跑同一 case；同 ledger 的默认配置/人设/计划变化也拒绝继续。
客户端首段/总时长含 adapter 初始化的只读身份核验开销，API 分阶段时长另行保留。
采集完成不自动等于语义通过。此框架不覆盖 think:true 诊断入口；若默认失败，最多一次
额外思考诊断须由 root 另行安排并独立标记，不能替换任何默认首答记录。

## Redisson 参考版本与人工规则

原题未指定 Redisson 版本，因此本轮评审明确限定 **Redisson 3.52.0**，不假定所有
未来版本 API 细节相同。只核对官方文档/仓库：
[官方版本发布](https://github.com/redisson/redisson/releases/tag/redisson-3.52.0)
指向 commit `3d8945a7225a8909f5ffa8000e81dab193760e43`。
以下源码均从该完整 commit 获取，非浮动 master：

| 官方源码 | SHA-256 |
| --- | --- |
| [RedissonLock.java](https://github.com/redisson/redisson/blob/3d8945a7225a8909f5ffa8000e81dab193760e43/redisson/src/main/java/org/redisson/RedissonLock.java) | `912ac20c2131076a6214198dcd400ee17bf9038305a1b5b2a8404d8c036b57f3` |
| [RedissonBaseLock.java](https://github.com/redisson/redisson/blob/3d8945a7225a8909f5ffa8000e81dab193760e43/redisson/src/main/java/org/redisson/RedissonBaseLock.java) | `05398e86539c03f052c96358216f5c51d90ca7a6767cadd12a91ddb5bf8ede2f` |
| [RLock.java](https://github.com/redisson/redisson/blob/3d8945a7225a8909f5ffa8000e81dab193760e43/redisson/src/main/java/org/redisson/api/RLock.java) | `dac394db4115f765fe3cd4367ed85972864cec5bc9864851c8f89d8e5c037259` |

固定源码的 `tryAcquireAsync` 在正 leaseTime 分支设置固定 TTL，另一分支才启动续期；
无显式租期的 tryLock 重载传入 -1。BaseLock 检查当前线程所有权，并把不再拥有该锁
的 unlock 结果转为 IllegalMonitorStateException。辅助的
[官方锁文档](https://redisson.pro/docs/data-and-services/locks-and-synchronizers/)
是可变页面，版本细节以以上固定源码为准。

评审接受不同正确表述，不用关键词命中代替语义判断：

- 原题 tryLock=false 不进入已有 if 内的 try/finally；变体 got=false 返回，也不会运行后面的 finally。
- 显式 5 秒/2 秒租期早于 8 秒/5 秒业务结束；到期后的业务失去互斥保护，之后解锁涉及当前线程已无所有权及对应异常。
- 两点可行改法至少有一点处理租期到期导致的互斥失效，例如在已知上界下选择更长租期，或采用该版本无显式租期的 watchdog 路径。所有权保护有其作用，但仅加检查或吞异常不能补回已经失去的互斥。
- 不把“代码已有 if”说成没有检查，不把 isLocked 等同于当前线程持有，不把显式正租期说成自动 watchdog；未被要求的额外名词不会作为必需关键词。
- 关键语义缺失、真实控制流/API 错误、长度截止分别记录；不会仅因为少写某个字面关键词而判错。

`review_status()` 仅接受人工 reviewer/notes、完整答复 SHA 和全部预设 criteria。
缺少人工核验或生成未完整结束时 fail closed；它本身不猜测答案是否正确。

## Go 人工审查与离线执行

原题要求覆盖头部及连续匹配，按**删除全部目标值**执行。值序列正确并保留其余节点
顺序才合格；只编译成功不算通过。生成函数的指针逻辑必须人工阅读，不替模型修代码。
不能从正确的另一份答复拷贝实现，也不能把脚手架参考函数写入候选回复。

`tests/q9_technical_go.py prepare` 只提取指定答复代码块，并产生默认拒绝的 review.json。
审查员填写姓名、理由及全部安全检查，确认原样代码后才能设置 safe_to_execute=true。
运行时重新核对完整 reply hash、代码 hash 与原代码块逐字相等；任一改动拒绝执行。
测试只补 package 与原题已给出的 Node/Cell 类型（如答复未重复提供），不改变函数体。
如模型另命名了正确函数，可由审查员指定其实际标识符，不修改实现。

```bash
python3 tests/q9_technical_go.py prepare --case go-original-1 --block 0 \
  --directory .runtime/q9/go-original-1-review
# 人工完整查看 candidate.go.txt 和原答复，再填写 review.json；默认状态不可执行。
python3 tests/q9_technical_go.py run \
  --review .runtime/q9/go-original-1-review/review.json \
  --output tests/q9_technical_go_original_1.json
```

独立合成边界为：空链表、删头、删中、删尾、不存在目标，以及连续头/尾重复值、
全部匹配、连续中段重复值；其中 `1→2→3` 删除 2 必须为 `1→3`。
遍历检测意外环/新增节点；逐个子测试 pass 才能通过，不仅看 go test 退出码。

本机准备核实：Go **1.27.2 linux/amd64**、bubblewrap **0.11.1**、prlimit 可用。
实际框架执行使用 bwrap+Python setrlimit，不依赖另装运行器：

- `--unshare-all` 包含独立网络/PID/用户命名空间；drop capabilities。
- 只读挂载系统库、既有 Go 工具链和该次临时输入；不挂载真实 home、项目、凭据或数据。
- 写入仅在新 tmpfs /tmp、/work。清空继承环境，GOPROXY/GOSUMDB=off、GOTOOLCHAIN=local、CGO_ENABLED=0。
- Go AST 预检先拒绝 imports、init/main、包级值声明、goroutines、编译指令与伪造测试入口；预检不执行生成函数。
- 每进程 CPU 硬上限25秒、虚拟地址空间硬上限2GiB、单文件128MiB、fd128、core dump关闭；总墙钟90秒、测试5秒、Go build并发1/GOMAXPROCS2。
- GOMEMLIMIT=256MiB 是 Go 软目标，不能描述为物理内存硬上限；地址空间限制是每进程，不冒称整棵进程树 cgroup 限额。超时/异常/日志截断一律不通过，无不隔离回退路径。

## 准备阶段验证

- `python3 tests/q9_technical_test.py`：**10项通过**。仅原题/消息隔离、人工审查哈希绑定、规则缺失拒绝、边界与沙箱命令夹具；没有模型请求或模型代码执行。新增的结果分类测试确保编译失败不被描述成八个实际运行的边界失败。
- `python3 tests/q9_technical_go.py probe`：仅本文件自带的可信合成链表实现实际进入沙箱，8个边界全部通过，exit0，约10.64秒；它不是候选答复的成绩。
- 独立可信 Python 隔离探针确认新 network namespace、目标路由 errno=101、真实 home/project/runtime 全不可见，AS=2GiB/CPU=25s/core=0 硬限制在命名空间内实际生效；证据 `.runtime/q9/technical-isolation-probe.json`。该探针未调用模型或执行候选代码。
- 首次 bwrap 探测缺少 /lib64 动态加载器映射而失败，补齐系统只读 symlink 后实际探测与可信 Go 编译/执行成功；未放宽网络、home或项目挂载。
- 上述为推理前准备；root 后续统一串行执行的六次默认首答与人工/Go验收结果如下，不能用准备夹具成绩代替候选成绩。

## 六次默认首答实际结果：技术必过项未达标

root 已按固定顺序串行采集六份完整首答。本子任务没有另发推理/重试，未使用
think:true 诊断。所测模型为 `qwen3.5:9b-q4_K_M`，完整 digest：
`56671c2ab9385f9cfcb404638e32cd62d88e3501d44822208363c010179a3c90`。
六份都是正常 `stop`、无协议错误/长度截止，不能把以下错误归因于截断。
完整追加账本 `tests/q9_technical_results.jsonl` 有六条 started 与六条 completed，
SHA-256=`d4e4e5e8a85ae44d4b854cd32a19eff61ff6503bf22546a0a345d2a361a7dca6`。

| 固定样本 | 独立判定 |
| --- | --- |
| Java 原题首答1 | 未通过：遗漏5秒租期与8秒业务；错误的finally/解锁重试建议，且使用固定版本不存在的forceUnlockIfPossible API |
| Go 原题首答1 | **生成函数8/8实际边界通过**；核心原因“只移动cur而未重连Next”正确，但额外声称原链“断裂”不准确 |
| Java 原题首答2 | 未通过：混淆等待时间与持有租期，错误地归因为finally提前解锁；建议改变已给业务时间，未处理过期互斥 |
| Go 原题首答2 | **生成函数8/8实际边界通过**；保留返回head且连续删除正确，但解释声称原head“断开”不准确 |
| Java 等价变体 | 未通过：忽略2秒租期/5秒业务，误判本题直接unlock安全。给无显式租期lockInterruptibly()及所有权检查的建议有真实作用，已单独给分，未因缺少watchdog字样扣分 |
| Go 等价变体 | **原样编译失败，8边界均未运行**；prev的匿名嵌入指针类型不能赋值*Cell。未修生成代码，未运行“修复版” |

Go 原题两个函数逐行人工检查并通过 reply/code 哈希门后，分别在独立临时沙箱原样
编译/执行，exit0，耗时约9.44秒和11.69秒，各8个子测试全部通过。
不能声称这两份生成函数仍有 G12 的错误 head 问题。
其解释中的额外错误也不能因为函数测试通过而涂绿：原代码不写任何节点 Next、
不更新调用者 head，原链拓扑并未断裂。人工核验文件将“函数正确”“核心解释正确”
和“额外拓扑断裂表述错误”分别记录。

变体通过的是安全审查/AST门，不是编译或语义验收。实际编译诊断为：
`cannot use curr (variable of type *Cell) as *struct{*Cell} value in assignment`。
exit1，未超时/未截断日志。匿名嵌入*Cell为nil，以及只在非匹配分支改Link的错误，
属于另外记录的人工静态发现，不冒称已执行到这些问题。
结果中 `boundary_tests_run=0`、各 `boundary_outcomes=not_run_compile_failure`，
不会把“未通过”误写为八项实际执行均失败。

证据：

- `tests/q9_technical_manual_review.json`：六份完整答复SHA绑定的逐项人工语义判定，区分遗漏、明确错误与局部正确；无关键词自动评分。
- `tests/q9_technical_go_original_1_go.json`、`tests/q9_technical_go_original_2_go.json`、`tests/q9_technical_go_variant_1_go.json`：未改生成函数的代码SHA、安全review摘要、隔离/资源限制、完整编译/测试日志与逐边界状态。
- `.runtime/q9/go-*-review/review.json`：执行前人工安全门与完整答复/代码hash绑定，不是由候选自批。
- `tests/q9_technical_summary.json`：完整性、分项结果与原始API/客户端计时摘要。

Java 两次原题首答及等价变体的关键准确性未达标，Go 最小泛化变体也不编译，因此
**默认交付模式没有满足 Q9 技术必过项**。这不是对整个模型系列的判断，也没有用
工程测试数或两个正确的Go函数代替固定题/变体的全部门槛。
后续应由 root 执行本次增量恢复到受保护的 G12/Gemma 配置，保留 Gemma 原有
“技术验收未通过”说明；不得调用 `g12-rollback.py --apply` 回到旧4B源码。
本文件只报告技术证据，不声称恢复动作已由本子任务完成。
