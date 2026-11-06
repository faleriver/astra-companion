# Astra Gentle Greeting V1

实验分支 `experiment/agg-v1` 交付一段 3 秒低位问候和独立 Motion Lab。评审先看静止原画一致性，再看动作意图、袖口随动和中断收势。样片中的视线采用固定测试方向，便于逐帧复现。

## 评审顺序

1. [静止对比、叠加与差异图](/home/s/Projects/astra-companion/docs/white-dragon-gentle-greeting-20261106/neutral-comparison.png)。对照图中的「原画」是现有运行时按 903 × 1379 裁切和抠底后的参考图。原始 PNG 的 SHA-256 为 `3fe241d03899653c8071b9178d3ddd268163548b772fd5865bce8e5afe436c28`。
2. [六个关键帧](/home/s/Projects/astra-companion/docs/white-dragon-gentle-greeting-20261106/keyframes.png)。依次查看原姿、视线、抬手、挥手、收手和回到原姿。
3. [60 FPS 完整样片](/home/s/Projects/astra-companion/docs/white-dragon-gentle-greeting-20261106/white-dragon-gentle-greeting-60fps.mp4)和 [30 FPS 样片](/home/s/Projects/astra-companion/docs/white-dragon-gentle-greeting-20261106/white-dragon-gentle-greeting-30fps.mp4)。均为 360 × 520 CSS 像素、2 倍像素比，与已核对的桌宠窗口尺寸相同。
4. [中断检查图](/home/s/Projects/astra-companion/docs/white-dragon-gentle-greeting-20261106/interruptions.png)、[中断视频](/home/s/Projects/astra-companion/docs/white-dragon-gentle-greeting-20261106/greeting-interruption.mp4)和[重复触发视频](/home/s/Projects/astra-companion/docs/white-dragon-gentle-greeting-20261106/greeting-retrigger.mp4)。

原画版的此前原生静止窗口见 [本机原画基线](/home/s/Projects/astra-companion/docs/white-dragon-gentle-greeting-20261106/baseline-native-original.png)。隔离的原画版回放复用原有 `poseDragon()` 与关键帧，使用相同场景和确定性输入。 [基线静止、待机、挥手、结束和中断图](/home/s/Projects/astra-companion/docs/white-dragon-gentle-greeting-20261106/baseline-classic-stills.png) · [基线视频](/home/s/Projects/astra-companion/docs/white-dragon-gentle-greeting-20261106/baseline-classic-greeting.mp4)

在项目根目录运行 `node tests/white_dragon_gentle_greeting_preview.mjs --lab` 可打开开发用查看器，包含播放、暂停、重置、拖动、单帧、截图、骨骼、IK 目标、肘方向、视线、袖口锚点和次级运动开关。Lab 与导出工具共用串行渲染锁和隔离配置。

## 动作和素材

| 时间 | 表演 |
| --- | --- |
| 0.02–0.31 秒 | 视线先动，头部从约 0.12 秒开始在图像平面内跟随。 |
| 0.31–0.93 秒 | 肩部预备，前臂从约 0.43 秒开始抬起。 |
| 0.90–1.65 秒 | 手掌做两次独立摆动，手臂维持低位。 |
| 1.65–2.32 秒 | 手腕先停，前臂、上臂与肩部逐渐收回。 |
| 2.32–3.00 秒 | 头部、视线和随动归位，2.95 秒起保持精确原姿。 |

样片将原画当作一张纹理交给现有 Puppet WebGL2 Renderer。使用原画的肩、肘、腕锚点和现有双骨骼 IK 求解器，避免把重绘版身体的比例套到原画。局部网格把手臂和手掌的运动限制在相邻区域。头部朝向和俯仰直接产生小幅头部网格位移，眼睛继续使用同一张原画的局部采样。肩肘腕与头部的速度驱动袖口和发梢的临界阻尼响应。时间轴和随动状态分开，后者按 120 Hz 固定格计算。中断保留当前姿态和速度，重复触发只接管一条动作时间轴。

## 改动文件

| 文件 | 用途 |
| --- | --- |
| [white-dragon-gentle-greeting.ts](/home/s/Projects/astra-companion/apps/desktop/src/renderer/src/utils/white-dragon-gentle-greeting.ts) | 纯时间轴、独立腕部摆动、次级随动、中断和重复触发。 |
| [white-dragon-gentle-greeting-preview.ts](/home/s/Projects/astra-companion/apps/desktop/src/renderer/src/utils/white-dragon-gentle-greeting-preview.ts) | 原画局部变形、复用 IK 和 Puppet Renderer、输出测量与调试锚点。 |
| [white-dragon-head-projection.ts](/home/s/Projects/astra-companion/apps/desktop/src/renderer/src/utils/white-dragon-head-projection.ts) | 将头部朝向和俯仰转换为小幅图像平面偏移。 |
| [white-dragon-puppet-renderer.ts](/home/s/Projects/astra-companion/apps/desktop/src/renderer/src/utils/white-dragon-puppet-renderer.ts) | 为预览增加可选的确定性眼部采样。 |
| [white-dragon-gentle-greeting.test.mjs](/home/s/Projects/astra-companion/apps/desktop/tests/white-dragon-gentle-greeting.test.mjs) | 关键时序、两次摆动、无效时间、中断速度连续性、掉帧和帧率一致性。 |
| [package.json](/home/s/Projects/astra-companion/apps/desktop/package.json) | 将问候动作测试纳入默认桌面回归命令。 |
| [预览导出](/home/s/Projects/astra-companion/tests/white_dragon_gentle_greeting_preview.mjs) · [Motion Lab](/home/s/Projects/astra-companion/tests/white_dragon_gentle_greeting_lab.mjs) | 隔离采样、证据导出和手动检查。 |

## 验证和边界

| 检查 | 实测结果 |
| --- | --- |
| 原画文件 | SHA-256 与实验前一致。Canvas2D 原画参考和 WebGL 静止图有缩放采样及锐化差异，平均绝对通道差 0.76/255。叠加图可检查脸、肩线和礼服是否偏移。 |
| 起止帧 | 独立 30/60 FPS 两次采样的首帧、最后一帧和精确 3.00 秒终点均逐像素相同。91 个共同时间点的 PNG 字节完全一致，形变指标差为 0。 |
| 肢体与网格 | 60 FPS 的 181 个样本中，肩锚点位移 0，肘部始终在同一弯曲侧。上臂和前臂长度变化、手腕目标误差均小于 0.000001 CSS 像素。最小三角形有向面积比 0.205，所测帧没有网格翻面。 |
| 中断和接管 | 在 0.15、0.45、0.75、1.15、1.45、1.85、2.35 秒中断，同一时刻的前后像素差为 0，0.90 秒后逐像素归位。动作中再次触发和收势中再次触发也没有当帧跳变。 |
| 掉帧、暂停、恢复 | 在同一动作上用稀疏取样和冻结时钟模拟。独立 Lab 检查了跳转、单帧、重置、截图和调试显示。浏览器播放检查在暂停操作前已经到达片尾，动作中段暂停由模拟控件测试验证。 |
| 类型与回归 | `npm run typecheck` 三项通过。`npm test` 共 411 项通过，其中问候专项 9 项。 |
| 资源与耗时 | 本次使用串行 SwiftShader 软件渲染。60 FPS 样本的姿态计算 P95 为 4.0 ms，WebGL 提交 P95 为 2.0 ms。强制回读的 6 次绘制完成取样中位数为 402 ms。进程内存、CPU 和上下文状态均有原始记录。 |

首轮发现静止眼区少量像素漂移，第二轮解决了图像一致性，随后修复 Lab 第一帧可能倒退的时钟问题。最后保留已经验证的连续捕获帧，独立复验控件与回放检查点。 [原始结果和捕获来源](/home/s/Projects/astra-companion/docs/white-dragon-gentle-greeting-20261106/preview-metadata.json)

当前挥手在原姿附近完成，峰值手腕中心位移约 1.92 CSS 像素，手指的摆幅更大。实际大小下是轻微的腕部招呼，动作是否足够清楚留给用户评审。头部表现是小幅正面形变。样片使用固定的画面右侧目标，正式指针联动留待接入时验证。Lab 软件实时播放可能跳帧，完整节奏以离线逐帧导出的样片为准。真正的桌面连续帧率、NVIDIA 硬件显存与长时间资源稳定性尚未实测。
