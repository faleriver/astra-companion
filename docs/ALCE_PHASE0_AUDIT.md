# ALCE‑V1 Phase 0 工程审计与基线

2026‑11‑06 · Astra Companion · 白龙桌宠

**Phase 0 已通过。** 已核对输入、对话事件、真实播放、动作、姿态、资源与绘制之间的调用。桌面类型检查、417 项桌面回归和 36 项后端夹具测试通过。AGG‑V1A.2 的六个活动静态姿态仍有可见接缝或翻面，复杂上肢动作暂未达到美术放行条件。

审计基线为主仓库 76af5b2、桌面子仓库 7ece792、后端子仓库 2c9aa2d。当前只增加本报告。读取的是源码、合成测试及已归档评审图，未读取真实聊天、运行配置或角色偏好。未连接在用后端、启用麦克风、启动 Electron、重启桌宠或切换角色版本。源代码的默认值与用户当前选择分别记载。

## 1. 实际调用链

~~~mermaid
flowchart TB
  Input["文字发送或手动录音结束"] --> Turn["GenerationSession · request_id / 状态 / 撤销"]
  Turn --> Server["WebSocket · 后端单轮调度"]
  Server --> Reply["句段切分 · 表情提取 · 显示文字及 TTS 过滤"]
  Reply --> WAV["TTSTaskManager · 句段顺序和 CPU 语音"]
  WAV --> Queue["WebSocket 请求过滤 · 本地音频任务队列"]
  Queue --> Display["字幕、文字与表情候选"]
  Queue --> Audio["HTMLAudioElement · 实际 playing / ended"]
  Audio --> RMS["Cubism WAV handler · PCM RMS"]
  Audio --> Profile["播放诊断 → motion profile"]
  Display --> Reaction["WhiteDragonReactionRouter"]
  Turn --> Reaction
  Turn --> Profile
  Reaction --> Cue["共享 WhiteDragonMotionPort · playEffect / clearEffect"]
  Manual["动作菜单、注意力计时器"] --> Cue
  Profile --> Classic["Classic · 原画网格 / 单 cue 混合"]
  Profile --> Puppet["Detailed · DragonPuppetMotion / 单 cue / IK"]
  Cue --> Classic
  Cue --> Puppet
  RMS --> Classic
  RMS --> Puppet
  Native["Electron 主进程 · 唯一窗口移动者"] --> Route["有 runId 的计划路线"]
  Route --> Classic
  Route --> Puppet
  Classic --> ClassicDraw["原画 WebGL2 或独立 Canvas2D 编舞"]
  Puppet --> Placement["分层纹理和网格绑定 · 实际绘制次序"]
  Placement --> PuppetDraw["Puppet WebGL2 · 眼、口、Alpha 命中"]
~~~

### 对话、状态和权限边界

| 环节 | 当前能力与边界 |
| --- | --- |
| 输入与隔离 | 文字发送检查连接、历史/记忆与单轮状态并分配请求 ID。后端先占用轮次，再进入推理。桌面只接受该轮的状态、音频和工具消息。停止撤销旧 ID，清本地队列和播放，等待匹配的终态后才允许下一轮。断线、会话切换和记忆失效也走清理路径。 [输入](../apps/desktop/src/renderer/src/hooks/footer/use-text-input.tsx#L28) · [后端入口](../upstream/Open-LLM-VTuber/src/open_llm_vtuber/websocket_handler.py#L731) · [前端分发](../apps/desktop/src/renderer/src/services/websocket-handler.tsx#L130) · [轮次状态](../apps/desktop/src/renderer/src/utils/generation-session.ts#L90) · [停止](../apps/desktop/src/renderer/src/hooks/utils/use-interrupt.ts#L18) |
| 情绪来源 | 已有用户表达识别与短续聊上下文，后端还会从回复中提取受控情绪标签和 Live2D 表情号。每轮最多三次回复情绪，间隔至少 1.2 秒，过滤过期、被撤销和不适用的轮次。当前依赖匹配的用户输入事件，搜索和普通重试等会跳过该事件，后续需给这类轮次显式中性语境。当前主要得到情绪，尚无独立问句、赞同、解释、枚举等对话意图接口。 [情绪路由](../apps/desktop/src/renderer/src/utils/white-dragon-reactions.ts#L149) · [标签提取](../upstream/Open-LLM-VTuber/src/open_llm_vtuber/agent/transformers.py#L77) · [输入事件例外](../upstream/Open-LLM-VTuber/src/open_llm_vtuber/conversations/single_conversation.py#L84) |
| 动作触发与节奏 | 当前 Hook 将情绪映射为循环候选，身体手势有 4.8 秒全局间隔。批准等待和专注工作时收紧身体动作，隐藏、忙碌、正在移动、减少动态等条件按入口限制。自动主动打招呼另有闲置计时。手动预览、聊天反应及空闲招呼使用同一个动作端口。 [桌宠行为](../apps/desktop/src/renderer/src/hooks/canvas/use-white-dragon-behavior.ts#L20) · [主动招呼条件](../apps/desktop/src/renderer/src/utils/white-dragon-attention.ts#L20) |
| 当前活动状态 | 状态派生优先级是停止、录音、实际播放、生成、闲置。等待审批无音频时为闲置。正在接收文字和真正播放语音可由现有输入区分，但活动枚举只保留四种表现。录音开启立即显示倾听，现有 RMS 只测音量，尚无语音起止段。 [活动映射](../apps/desktop/src/renderer/WebSDK/src/companionmotion.ts#L59) · [诊断状态接入](../apps/desktop/src/renderer/src/hooks/canvas/use-character-behavior.ts#L15) · [麦克风采样](../apps/desktop/src/renderer/src/context/vad-context.tsx#L103) |
| 进程与权限 | 桌宠、聊天面板及完整窗口是同一 BrowserWindow 的显示状态，可在同一渲染器传递表演元数据。逐次审批、命令取消、语音授权由现有入口处理。表演层只需要读取状态，调度动作只调用渲染器内白名单。 [窗口模式](../apps/desktop/src/main/index.ts#L146) · [窗口创建](../apps/desktop/src/main/index.ts#L510) · [麦克风权限](../apps/desktop/src/main/index.ts#L483) · [真实停止入口](../apps/desktop/src/renderer/src/hooks/utils/use-interrupt.ts#L18) |

### 语音的三个时钟

1. **轮次与排队。** 后端先切句和剥离动作标签，再交给 TTS 任务。CPU 合成任务用内部序号保证发送顺序。请求 ID 随消息传输，内部句段序号未传给播放器。WAV 消息带显示文本、表情、音频及归一化能量片段，缺少播放时间戳。禁音、无 WAV、合成失败仍可传递文字。backend-synth-complete 与 frontend-playback-complete 是队列完成握手。 [分句与动作过滤](../upstream/Open-LLM-VTuber/src/open_llm_vtuber/agent/agents/basic_memory_agent.py#L696) · [TTS 顺序](../upstream/Open-LLM-VTuber/src/open_llm_vtuber/conversations/tts_manager.py#L50) · [数据包](../upstream/Open-LLM-VTuber/src/open_llm_vtuber/utils/stream_audio.py#L50) · [队列握手](../upstream/Open-LLM-VTuber/src/open_llm_vtuber/conversations/conversation_utils.py#L174)
2. **实际出声。** 音频任务进入时更新字幕和情绪，也会发送名为 audio-play-start 的兼容消息，后者用于同组转发文字。这时音频可能未加载或被静音。真正的 HTML 媒体 playing 回调会启动口型，并记录时长。当前没有供表演读取的 currentTime、分段标识和暂停/缓冲/恢复事件；playing 初始化仅触发一次。队列具备 epoch 取消与出队校验。 [任务入口](../apps/desktop/src/renderer/src/hooks/utils/use-audio-task.ts#L28) · [群组转发](../upstream/Open-LLM-VTuber/src/open_llm_vtuber/websocket_handler.py#L863) · [播放器](../apps/desktop/src/renderer/src/utils/audio-playback.ts#L20) · [队列](../apps/desktop/src/renderer/src/utils/task-queue.ts#L20)
3. **动作与口型。** 实际 playing 后，Cubism WAV handler 按 SDK 帧间隔计算 PCM RMS。白龙仍借用隐藏 Cubism 画布关联的 WAV handler，Classic 和 Puppet 从同一桥读取，再独立计算嘴部开合。该 RMS 随本地帧推进，没有持续按媒体播放位置校准。后续句段调度读媒体时间，动作缓动沿用有上限的帧间隔，轮次和冷却用单调时钟。 [SDK WAV handler](../apps/desktop/src/renderer/WebSDK/src/lappwavfilehandler.ts#L43) · [隐藏画布与白龙分支](../apps/desktop/src/renderer/src/components/canvas/live2d.tsx#L183) · [Puppet 嘴型](../apps/desktop/src/renderer/src/components/canvas/white-dragon-puppet-canvas.tsx#L208)

录音沿用用户授权的手动方式。本地处理器采集、结束后重采样并发送，取消或离线时丢弃，本地服务 VAD 配置为关闭。保留授权流程，表演可以区分「录音已开启」与「局部语音活动」，后者需单独校验，对外只传递活动状态。 [本地捕获和关闭](../apps/desktop/src/renderer/src/context/vad-context.tsx#L75) · [CPU 语音配置](../upstream/Open-LLM-VTuber/src/open_llm_vtuber/ac1_runtime.py#L58)

## 2. 两条运行中的渲染路径

| 组件 | 核对后的职责 |
| --- | --- |
| 角色选择 | live2d 组件根据模型和 variant 挂载一个白龙动态渲染器。源码默认 Detailed，已有保存选择可覆盖。失败时同角色静态回退，主动重试只重建画布，过期就绪回调被丢弃。 [挂载与故障切换](../apps/desktop/src/renderer/src/components/canvas/live2d.tsx#L38) · [选择策略](../apps/desktop/src/renderer/src/utils/white-dragon-variant.ts#L1) |
| Classic 及原画网格 | 采用原画裁切 903 × 1379，姿态控制器已混合待机、指针、活动和单手势。Classic 用单个 activeEffect 并从上一效果做约 220 ms 插值。poseDragon 将 angleX/Y/Z 作用于头部网格，原画层有视线、眨眼和真实 RMS 嘴型。 [Classic 触发](../apps/desktop/src/renderer/src/components/canvas/white-dragon-canvas.tsx#L121) · [Classic 帧循环](../apps/desktop/src/renderer/src/components/canvas/white-dragon-canvas.tsx#L225) · [原画头部网格](../apps/desktop/src/renderer/src/utils/white-dragon-rig.ts#L425) |
| 旧编舞 | Classic 接受转身、漫步、抱臂时可切到独立 Canvas2D 编舞，主画布临时透明，命中区跟随实际图层。Manifest 指定图集、裁块和层次。旧手臂姿态模块分别解左右臂和袖锚。转身模块变形半身贴图，有共享 GPU 路径和 CPU 回退。独立编舞画布未叠加原画层的口型及视线。 [画布切换](../apps/desktop/src/renderer/src/components/canvas/white-dragon-canvas.tsx#L260) · [编舞采样](../apps/desktop/src/renderer/src/utils/white-dragon-choreography.ts#L229) · [图集](../apps/desktop/src/renderer/src/utils/white-dragon-choreography-manifest.ts#L9) · [旧抱臂](../apps/desktop/src/renderer/src/utils/white-dragon-arm-poses.ts#L27) · [转身变形](../apps/desktop/src/renderer/src/utils/white-dragon-turn-mesh.ts#L169) |
| Detailed 姿态 | 画布每帧给 DragonPuppetMotion 一个 cue、cueAge、指针、独立嘴型和可选走路路线。躯干及骨骼长度约束、左右 IK、足底支撑、从当前弹簧状态收势均已具备。长发、袖、裙、尾和翼随主体、速度及 cue 推进。没有多轨调度。现在清掉通用 cue 会连带停路线，后续应区分全局取消和只替换一轨。 [Puppet 帧输入](../apps/desktop/src/renderer/src/components/canvas/white-dragon-puppet-canvas.tsx#L201) · [取消入口](../apps/desktop/src/renderer/src/components/canvas/white-dragon-puppet-canvas.tsx#L80) · [姿态与 IK](../apps/desktop/src/renderer/src/utils/white-dragon-puppet-motion.ts#L266) · [两骨求解](../apps/desktop/src/renderer/src/utils/white-dragon-articulation.ts#L49) |
| Detailed 头与表情 | 头部 roll 随 head 骨到原画头部图层，视线、眨眼、眼睑、红晕和口型已传到绘制端。pose.face.yaw/pitch 已计算但当前画布未传入、Renderer face 接口也没有这两个通道。旧 Classic 的网格转头仍可用。原画局部头部投影在隔离 Gentle Greeting 样片内有实现，尚未接到 Detailed 正式入口。 [头骨与面部输出](../apps/desktop/src/renderer/src/utils/white-dragon-puppet-motion.ts#L437) · [绘制入参](../apps/desktop/src/renderer/src/components/canvas/white-dragon-puppet-canvas.tsx#L224) · [隔离头部投影](../apps/desktop/src/renderer/src/utils/white-dragon-head-projection.ts) |
| Detailed 合成 | 白龙原画与 V2–V4 层资源从现有加载器读取。贴图绑定至归一化的骨骼权重，按既定绘制顺序输出矩阵投影，原画头部再叠加眼嘴处理。WebGL2 与透明命中复用一个动态上下文，资源上限与失效处理在 Renderer。现有固定顺序只能覆盖当前姿态，抱臂遮挡需素材与顺序联合验收。 [贴图及绑定](../apps/desktop/src/renderer/src/utils/white-dragon-puppet.ts#L79) · [分层及合成](../apps/desktop/src/renderer/src/utils/white-dragon-puppet.ts#L120) · [绘制与命中](../apps/desktop/src/renderer/src/utils/white-dragon-puppet-renderer.ts#L389) |
| 原生漫步 | 主进程以窗口工作区限界实际移动。渲染器按 runId 过滤重复或过期路线，并把窗口距离换算为源画距离，再按计划走步。步态按距离决定支撑和摆动，约束脚掌与地面。停步、打开聊天、拖动及挂起均受旧入口管理。自动化可证明规划路线的步态连续，桌面合成器实际位移与落脚同步需原生验收。 [原生路线](../apps/desktop/src/main/index.ts#L53) · [桌宠门控](../apps/desktop/src/renderer/src/hooks/canvas/use-desktop-roaming.ts#L21) · [路线和 runId](../apps/desktop/src/renderer/src/utils/desktop-roaming.ts#L44) · [步态采样](../apps/desktop/src/renderer/src/utils/white-dragon-gait.ts#L69) |

## 3. 锁定后续接口与放行条件

| 阶段 | 先实施的范围 | 放行依据 |
| --- | --- | --- |
| 1 · 素材 | 沿原画分别补肩腋、肘腕、袖片与抱臂接触。复用现有坐标、骨骼与分层 PSD。 | P0/P7 再次逐像素一致。P1–P6 逐姿态检查袖缘、皮肤连续、遮挡与翻面。两种尺寸的真实采集通过再开放所依赖的复杂动作。 [AGG‑V1A.2 评审](white-dragon-arm-torso-v1a/AGG_V1A2_REVIEW.md) |
| 2 · 动作基础 | 先在隔离 Lab 用 Idle、Look At User、Gentle Nod 三个动作验证 Clip、Track、通道遮罩和中断。注意力拥有眼目标和头朝向，点头只混合声明过的头部俯仰，嘴型继续由语音控制。先合成目标及局部姿态再做 IK 与接触，最后让次级运动跟随；窗口位移仍由主进程独占。现有单 cue 通过兼容入口保留。 | 实际像素验证注视与点头同时可见。测试移动指针、重复触发、点头中断和减少动态切换。中断从当前姿态连续收势，未抢占的轨继续运行。低幅动作的隔离验证与复杂上肢的素材门槛分别记录。 |
| 3 · 对话行为 | 复用轮次过滤、情绪路由、现有冷却和注意力状态。把轮次阶段、真实录音活动、播放状态、表演意图与情绪分开。规则先生成登记的动作 ID 及有界强度，给无用户输入事件的轮次中性默认。后续可加结构化模型标签，不增加逐帧推理。 | 同一种温和情绪在提问、同意和解释场景可产生不同反应。用合成 20 轮脚本验收重复频率、引用与第三方内容、专注、静音及审批等待。默认调试数据仅含状态、ID、时间及动作，保留安静不动的候选。 |
| 4 · 语音协同 | 在播放适配器提供 requestId、chunkId/段序、epoch、媒体位置及播放状态。阶段性先按句段调度，播放中才推进句段动作。用同一进程内的活动快照过滤旧轮次与旧音频事件。 | 测试预载延迟、暂停和恢复、缓冲、静音、短段无音频、停止后下一轮、页面隐藏恢复。音频段结束可收势，已有真实 RMS 嘴型继续通过。以实际语音播放对齐复验，词级同步另需可靠的时间戳。 |
| 5–6 · 动作库与连续表演 | 按已通过的部件逐个登记动作。引入可复现的变体、近期动作历史和冷却，先确保小动作在真实对话里适时出现。 | 原画身份、语义贴合、音频对齐、连续性、变化和自然度分别记录。用 30/60 FPS 样本及真实桌宠窗口复核，也检查长时间安静、专注及交互打断。 |

优先把阶段 2 的接口验收写成一条实际场景。角色待机并看向指针时触发轻点头，点头进行到一半把指针移向另一侧并再次触发。两眼仍能跟随，头部先延续当前姿态再过渡，身体和嘴型没有跳变。下一条用含「第一、第二」的两段合成语音检验跨段调度，中间插入缓冲与停止。多轨、语义及播放分别有可定位的失败条件。

## 4. 本次实跑与历史画面

| 检查 | 本次结果 |
| --- | --- |
| 桌面 TypeScript | main、node、web 三项通过。Node v24.22.0、npm 11.19.1、TypeScript 5.9.3。 |
| 桌面 CPU 回归 | 417/417，通过全量测试文件扫描，覆盖动作、渲染器 Mock、资源、输入状态、音频控制、静态新分件和兼容路径。测试中的 15/30/60 FPS 为数值采样或回放步长。 |
| 后端合成夹具 | mt1_backend_state.py 19/19，emotion_backend_test.py 17/17，Python 3.12.15。覆盖请求 ACK、取消收尾、语音和表情的文字分离与静音。 |
| 预览输入预检 | Gentle Greeting 7 模块，Upper Body 8 模块，均未启动 GPU。前者 11/11 源哈希一致，后者 12/12 源哈希与 87/87 产物哈希一致。 |
| Detailed 既有画面 | 已有 24 秒、30 FPS、720 帧软件离线回放。14 个捕获输入中有 13 个与本轮字节相同。唯一差异为 Renderer 后加的 stableEyeSampling 可选项，正式入口默认关闭该选项。本轮没有重新捕获该段视频。 [动作接触表](white-dragon-unified-20261106/preview-contact-sheet.png) · [采集输入](white-dragon-unified-20261106/preview-source-manifest.json) |
| Classic 和实验画面 | 既有 Classic 待机、挥手、中断基线以及 Gentle Greeting 的 30/60 FPS 样片可作参照。实验样片以同一原画和隔离动作运行，和正式多轨接入分别验收。Upper Body 的 P0/P7 完全一致，P1–P6 未过视觉门槛。 [Classic 静帧](white-dragon-gentle-greeting-20261106/baseline-classic-stills.png) · [问候样片与出处](white-dragon-gentle-greeting-20261106/REVIEW.md) · [八姿态结果](white-dragon-arm-torso-v1a/contact-sheet.png) |

测试基线定位如下。骨骼长度、足底、停止收势和弹簧复现可从现有 Puppet 数值测试回归。眼嘴与单画布失效清理用 Canvas/Renderer mock 检查。表情路由、审批等待、离线清理与用户停止分别由已有行为、生成和音频测试保护。 [Puppet 姿态](../apps/desktop/tests/white-dragon-puppet-motion.test.mjs#L39) · [Puppet 画布](../apps/desktop/tests/white-dragon-puppet-canvas.test.mjs#L135) · [动作策略](../apps/desktop/tests/white-dragon-attention.test.mjs) · [语音播放](../apps/desktop/tests/audio-playback.test.mjs) · [后端状态](../tests/mt1_backend_state.py)

复现命令从仓库根目录运行。日志在本机 .runtime/alce-phase0/。

~~~sh
(cd apps/desktop && npm run typecheck && node --test --test-concurrency=4 tests/*.test.mjs)
upstream/Open-LLM-VTuber/.venv/bin/python -B -m unittest discover -s tests -p mt1_backend_state.py
upstream/Open-LLM-VTuber/.venv/bin/python -B -m unittest discover -s tests -p emotion_backend_test.py
node tests/white_dragon_gentle_greeting_preview.mjs --prepare
node tests/white_dragon_arm_torso_preview.mjs --prepare
~~~

本次未实测真实麦克风或扬声器、原生桌宠画面、NVIDIA 的实际帧率和长时间稳定性。保留这些边界可将 Phase 0 的源代码与回归通过，同后续用户侧验收对应起来。
