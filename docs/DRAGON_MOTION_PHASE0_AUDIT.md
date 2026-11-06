# DME‑V1 Phase 0 · 月辉白龙运动审计

2026‑11‑06 · Astra Companion · 基于 ALCE Phase 0

**工程审计与基线采集完成。** 现有白龙尾翼已经随姿态作小幅运动。独立摆尾、展收翼、双脚腾空、舞蹈及飞行仍是后续能力。第一项可实施的功能是自然、开心、兴奋三种尾部表现，优先在隔离 Motion Lab 验证。地面、舞蹈和飞行在 ALCE 共用一个姿态合成入口。 [ALCE 审计](ALCE_PHASE0_AUDIT.md)

基线读取主仓库 303d70a、桌面子仓库 7ece792 的 Detailed 正式模块。原画 PNG SHA‑256 仍是 3fe241d03899653c8071b9178d3ddd268163548b772fd5865bce8e5afe436c28。本轮扩展的是隔离采集和回归工具，以及 AGG‑V1A.2 的独立腕旁清理。正式选择、骨骼、运行入口、模型、聊天与权限均沿用现有路径。未读取用户对话或当前角色偏好，未重启桌宠。 [原画](../apps/desktop/src/renderer/public/characters/white-dragon.png)

## 1. 实际调用与复用边界

~~~mermaid
flowchart LR
  U["对话情绪、预览、闲置招呼"] --> Q["现有单 DragonEffectCue"]
  Q --> P["Detailed · DragonPuppetMotion"]
  N["主进程窗口路线 · runId"] --> G["地面步态目标"]
  G --> P
  P --> I["身体、手足 IK、弹簧与跟随链"]
  I --> A["图集分层、骨骼矩阵、皮肤网格"]
  A --> R["一个 WebGL2 上下文、透明命中"]
  Q --> C["Classic · 原画网格 / 旧编舞"]
~~~

| 范围 | 可直接复用 | 当前限制 |
| --- | --- | --- |
| 尾 | pelvis → tail0–4，源坐标从 (566,623) 经 (707,685)、(780,813)、(760,958)、(648,1067) 到 (531,1065)。已有五段阻尼、上游转动与身体速度输入。 | 只接受单 cue 的 tailSway 与裙摆惯性项，未分别控制尾根上扬、尾尖弯曲、摆动节奏或主动恢复。 |
| 翼 | chest → wingL0–2、wingR0–2。左根 (314,425)，尖 (60,713)。右根 (548,423)，尖 (830,711)。左右链速率 11、10，能提供轻微自然差异。 | 同一个 wingLift 标量取反后送往两边。没有分侧拍动相位、完整收展、滑翔翼型或动态遮挡。 |
| 身体、腿、地面 | pelvis、spine、chest、neck、head 与双腿双骨 IK。903 × 1379 源坐标，地面 y=1360。现有支撑、滚足、可达性、停止后收步和骨长保护。 | 帧输入只有可选地面 walk。无路线时两脚以站姿落点为目标。现有 delight 身体起伏未形成双脚腾空。缺换重、跳跃、落地和空中约束分支。 |
| 头发、裙摆、袖子 | 已绑定头骨、骨盆和上臂，按身体速度、上游骨骼和阻尼顺延。 | 当前是跟随链。飞行迎风面、裙子内面和不同方向的轮廓需要局部素材及遮挡。 |
| 画布与命中 | Detailed 使用一个 WebGL2、分层 Alpha 和相同几何的命中。资源上限、GPU 上下文丢失回退、恢复逻辑已有。Classic 仍用原画网格，可转入旧 Canvas2D 编舞。 | 绘制按固定图层顺序，尾、翼在衣物和发后。没有自交、蒙皮穿透或动态深度求解。不能由前后遮挡推断运动安全。 |

[骨骼与坐标](../apps/desktop/src/renderer/src/utils/white-dragon-puppet-motion.ts#L85) · [尾翼动力](../apps/desktop/src/renderer/src/utils/white-dragon-puppet-motion.ts#L410) · [Puppet 帧采样](../apps/desktop/src/renderer/src/components/canvas/white-dragon-puppet-canvas.tsx#L201) · [皮肤投影](../apps/desktop/src/renderer/src/utils/white-dragon-puppet.ts#L170) · [绘制与命中](../apps/desktop/src/renderer/src/utils/white-dragon-puppet-renderer.ts#L375)

步态由原生路线提供位移，绘制只采样同一加减速与脚掌支撑模型。主进程独占 setBounds，工作区限界，名义速率 75 DIP/s，700 ms 加减速。渲染器用 runId 丢弃过期路线，收到合法路线时做一次屏幕 DIP 到角色源距离转换。身体动作不得引入第二套窗口移动者。地面 CPU 重放验证的是**计划**路线上的脚底约束。 [主进程路线](../apps/desktop/src/main/index.ts#L53) · [步态](../apps/desktop/src/renderer/src/utils/white-dragon-gait.ts#L17) · [画布路线](../apps/desktop/src/renderer/src/components/canvas/white-dragon-puppet-canvas.tsx#L118) · [IK](../apps/desktop/src/renderer/src/utils/white-dragon-articulation.ts#L49)

当前「回眸」在 Detailed 仅是小幅身体响应及已接入的头部 roll。旧版转身由 Classic 切换编舞和变形图集，已经有旧素材，但没有可叠加的舞蹈或飞行身体轨。当前对白入口仍由单 cue 驱动，复用 ALCE 将情绪、意图、冷却和动作轨道分开，避免为 DME 另造一套对话解析。 [原画动作网格](../apps/desktop/src/renderer/src/utils/white-dragon-rig.ts#L425) · [旧编舞](../apps/desktop/src/renderer/src/utils/white-dragon-choreography.ts#L229) · [转身网格](../apps/desktop/src/renderer/src/utils/white-dragon-turn-mesh.ts#L169) · [既有情绪映射](../apps/desktop/src/renderer/src/hooks/canvas/use-white-dragon-behavior.ts#L20)

## 2. 素材、权重与遮挡

已查看白龙原图、V2 的 walk/fold/turn 图集、V3 手臂图集、V4 礼服/长发/胸肩素材及 AGG 局部底板的用途。Detailed 直接加载原画、V2 walk、V3 arms、V4 costume/hair/bodice 六张源图；旧版额外编舞图集经独立 Manifest 走 Classic。当前正面层的原画头部可复用，整张 Detailed 合成的礼服及四肢来自图集。 [Detailed 加载](../apps/desktop/src/renderer/src/utils/white-dragon-puppet.ts#L79) · [旧图集配置](../apps/desktop/src/renderer/src/utils/white-dragon-choreography-manifest.ts#L9)

| 部件 | 当前实际资源和绑定 | 需要补齐 |
| --- | --- | --- |
| 尾巴 | V2 walk atlas [603,1219,294,313] 的多边形裁片，放入 Puppet [310,585,500,510]。权重仅用 y=610–1095。尾身与回卷尖在同一水平带被赋相同权重。比如源行 y=1460 的两条独立实像素区 x=606–653 和 747–863，投影后共用 tail3/4 权重。 | 先沿原画尾巴中线做弧长或手绘权重，让回卷尖可独立跟随。保留尾根隐藏搭接、尾尖原线和鳞片。在右裙、左侧露尖与腿交界补小范围底板。 |
| 左右翼 | V2 现有展开剪影左右各两片，根与尖按 y=425–713 和 423–711 绑定。每片为 325 个顶点、576 个三角形的矩形网格。翅根、翼膜、翼肋与尖端烘焙在同一姿态。 | 沿翼肋与膜缘布网，把翼根覆入后发/胸衣。补收拢、微展、完整展翼等局部剪影，检测贴图上下片衔接。大幅拍翼与滑翔需要专用翼膜形状和袖后遮挡。 |
| 腿与礼服 | Detailed 两条腿复用 V2 直腿图一侧并翻 UV。旧编舞配置含独立屈腿裁片 [685,522,145,490]，当前 Detailed 没有加载它。V4 礼服含前后及左右飘片。 | 先补弯膝、脚尖离地与落地鞋口的局部遮挡，检查裙底翻起时的内面。旧图裁片须先核对线稿和朝向。 |
| 双臂与袖 | V3 旧手臂和袖仍服务 Detailed，AGG 分件在独立预览。 | 袖根、前后布、肘部和肩腋按 AGG 的 P1–P6 门槛复验。抱臂、展开双臂及旋转不能跳过该门槛。 |
| 转身与飞行姿态 | 现有原画面部、发型和服装可作基准。旧转身图集和变形不能直接提供背向悬浮及降落。 | 仅对超出当前变形能力的翼膜、裙摆、腿和局部遮挡补姿态图，分开验收正面、起飞、悬浮、滑翔和落地。 |

尾与四翼图层最先绘制，随后是后发、裙后、双腿、胸衣、袖臂和头发。小幅现有动作可使用固定次序，强弯和完整收展应结合图层边界验收。网格重点是尾回卷、翼肋与膜缘的内部拓扑，IK 重点是锁定局部关节弯曲侧并检查支撑切换前后的可达性。参考文档所述方法用于设计验收，运行时继续使用现有 TypeScript 和 WebGL2。 [实际绘制顺序](../apps/desktop/src/renderer/src/utils/white-dragon-puppet.ts#L120) · [Godot 2D 骨骼与内部顶点](https://docs.godotengine.org/en/latest/tutorials/animation/2d_skeletons.html#internal-vertices) · [Spine IK 弯曲与混合](https://en.esotericsoftware.com/spine-ik-constraints#Mix)

## 3. 实测基线

### 桌宠尺寸画面

从当前 Detailed 源直接加载、求解和绘制，按 360 × 520 CSS 像素、DPR 2 录下 180 个 60 Hz 采样帧。场景为待机、现有 flutter + happy、现有 delight + happy、移除 cue 后收势。只使用一个隔离 SwiftShader WebGL2 上下文，画布 720 × 1040。FFprobe 验证 60 FPS 文件 180 帧，30 FPS 文件从同批采集隔帧编码为 90 帧。无原生窗口、桌面或聊天内容入镜。 [关键帧](dragon-motion-phase0/existing-motion-keyframes.png) · [60 FPS](dragon-motion-phase0/existing-motion-60fps.mp4) · [30 FPS](dragon-motion-phase0/existing-motion-30fps.mp4) · [输入哈希与逐帧记录](dragon-motion-phase0/preview-metadata.json)

### 姿态、地面与网格

在 i7‑13700HX、Node 24.22.0、TypeScript 5.9.3 上，生产 DragonPuppetMotion.sample 以 30/60 Hz 固定步长重放待机、开心、flutter、delight、模拟路线中断。5 组各 151/301 帧，总计 2,260 次计时。第二次独立运行的几何结果完全一致。以下数值只涵盖 CPU 姿态求解。 [完整数据](dragon-motion-phase0/baseline.json) · [复现脚本](../tests/dragon_motion_phase0_baseline.mjs)

| 项目 | 结果 |
| --- | --- |
| CPU 耗时 | 各场景 P50 0.219–0.439 ms，P95 0.267–0.518 ms，单次最大 5.758 ms。 |
| 开心相对待机 | 60 Hz 重放中尾尖额外位移峰值 **0.000 CSS px**，左翼尖 1.175，右翼尖 1.257 CSS px。 |
| flutter 相对待机 | 尾尖 0.787、左右翼尖 1.643/1.552 CSS px。 |
| delight + happy 相对待机 | 尾尖 3.756、左右翼尖 5.160/4.779 CSS px，301 帧中双脚同时离地 0 帧。 |
| 路线中断 | 4.7 秒路线于 2.5 秒切断，继续采样至 5 秒。两采样率下骨长误差、脚掌穿地、支撑阶段相邻世界足跟偏差、末帧脚踝归位误差均在 10⁻⁹ 源像素取整精度内为零。 |
| 尾翼局部网格 | 用实际 PNG 的 Alpha 与生产蒙皮，在 7 个现有动作各 361 帧中检查 1,056 个采样可见三角形。最低有向面积比 0.9341，未翻面。覆盖按四个内部采样点 Alpha >32 估计，结论限于当前幅度和采样范围。 [网格记录](dragon-motion-phase0/mesh-observations.json) |

当前自然/降级/专注的调度目标为 60/30/15 FPS，含时间步限幅和隐藏处理。上面的计时不包含浏览器合成、纹理上传、NVIDIA 驱动或 Ollama 并发开销。视频标称帧率是离线采样及编码速率，本轮未测原生 Wayland 窗口实时 FPS、硬件显存或长时并发。 [当前调度](../apps/desktop/src/renderer/src/components/canvas/white-dragon-puppet-canvas.tsx#L175) · [尺寸与像素上限](../apps/desktop/src/renderer/src/utils/white-dragon-puppet-renderer.ts#L173)

## 4. 后续接口与放行

~~~mermaid
flowchart LR
  S["结构化表演意图"] --> D["ALCE Director · 选择表现和局部运动模式"]
  D --> T["尾与翼 · 每个区域一个主动目标"]
  D --> B["站立 / 地面 / 舞蹈 / 空中 · 单一身体拥有者"]
  T --> M["合成局部目标与姿态"]
  B --> M
  M --> K["现有 IK · 支撑或空中约束"]
  K --> P["一次被动惯性与次级运动"]
  P --> R["同一绘制与命中坐标"]
~~~

| 阶段 | 实施与验收 |
| --- | --- |
| 1 · 龙尾 | 先在 Lab 做自然、开心、兴奋。将 lift、curl、wagAmplitude、wagFrequency、stiffness、intensity 作为有界意图。尾根、主弯及尾尖使用连续目标场，合成身体被动响应后由已有阻尼链推进一次。对比静止、峰值、取消和复位的实际轮廓，查尾根附着、尾尖延迟、三角形面积与裙腿穿插。当前 Y 权重必须先通过回卷尖测试。 |
| 2 · 龙翼 | 先用原轮廓和局部新姿态验收收翅、微展、轻拍及恢复。open、foldWeight、左右相位和拍翼幅度是可验证目标。先查翼根与发束交界、上下片接缝、膜缘和遮挡，再提升幅度。 |
| 3 · 小跳和舞蹈 | 沿用双腿 IK，加入预备、压缩、腾空、触地与缓冲。站姿锁定支撑脚，腾空用局部脚目标，落地重新接触。中断从当前骨盆和脚位恢复，分别在起跳前、顶点前后和接地时验证。先一个小跳和短舞，再逐步加入优雅与活泼风格。双臂展开依赖 AGG。 |
| 4 · 局部飞行 | 从原地悬浮开始。局部坐标上产生真实双脚离地、身体倾斜、腿部收姿和相位差拍翼。重用同一绘制和命中投影，检查画布范围。飞行测试要求原生窗口位移调用数为 0；空中仍保留地面非穿透，接触后才恢复支撑。 |
| 5–6 · 对话和整体验收 | 复用 ALCE 的意图、优先级、冷却及降低动态。高强度签名动作拥有身体轨，较小表情和真实口型继续工作。尾翼表现只在允许时加入受限情绪偏移，空中走路和冲突动作进入安全恢复或等待。用受控合成对话及原生桌宠尺寸验收，完整飞行只由明确触发进入。 |

第一版签名动作 **Little Dragon Celebration** 在尾、翼、跳跃、袖片各自过关后编排。当前基线中已有的 delight 是对照样本。自然陪伴的情绪反馈以低频尾尖和小幅展翼为主，保留停下来不动的结果。

## 5. 并行的 AGG‑V1A.2 局部修复

右臂与袖口离开原位时，在活动底板清除了右腕旁的脱离残线。隔离复拍全部八姿态，P5/P6 残线区域内 Alpha ≥16 像素各由 42 降至 0。P0/P7 仍与原画逐像素一致。P1–P6 的肩腋、袖片和接触问题仍未通过。 [放大对比](white-dragon-arm-torso-v1a/fringe-comparison.png) · [完整评审及复现](white-dragon-arm-torso-v1a/AGG_V1A2_REVIEW.md#后续局部复验--右腕原位残线)

## 6. 交付与复现

- DME 新增本报告、隔离动作基线数据、录屏、关键帧和 CPU 样本。现有预览工具新增 dme-baseline 采样入口。DME 无新增正式控制参数、素材或生产运动模式。
- AGG 改动只在独立 upper body 底板、采集入口、差分脚本和评审证据。
- TypeScript main/node/web 全部通过，桌面回归 417/417。新旧 AGG 八姿态对照同时核对 87 个新导出哈希和各输入。
- 已往系统的 24 秒步态与中断录屏仍可作参照。本轮 DME 视频覆盖现有尾翼动作与收势，路线中断通过 CPU 重放验证。 [步态历史证据](white-dragon-unified-20261106/white-dragon-unified-preview.mp4) · [回归用例](../apps/desktop/tests/white-dragon-puppet-motion.test.mjs#L73)

在项目根目录复跑。两项图形检查串行执行，共用锁。CPU 网格审计使用 .runtime/dme-phase0/mesh-baseline.mjs 中的现有 PNG 夹具，完整数值已保存在报告目录。

~~~sh
node tests/dragon_motion_phase0_baseline.mjs > docs/dragon-motion-phase0/baseline.json
node tests/white_dragon_unified_preview.mjs --dme-baseline
node tests/white_dragon_arm_torso_preview.mjs --render --fringe-repair
python3 tests/verify_white_dragon_arm_torso_fringe.py > docs/white-dragon-arm-torso-v1a/fringe-verification.json
(cd apps/desktop && npm run typecheck && node --test --test-concurrency=4 tests/*.test.mjs)
~~~
