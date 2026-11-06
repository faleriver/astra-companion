# AGG‑V1A.4 · 白龙全身静态评审

2026‑11‑06 · 试验版本

**静止和原姿恢复通过。活动姿态仍未通过美术验收。** 本轮交付独立的全身静态 Lab、左右分件和接触标定。正式桌宠保留既有渲染入口。任务书要求先通过活动静帧，所以行走、跳跃录屏和动态 30/60 FPS 本阶段未执行。

## 先看这些实拍

1. [F0–F10 全身姿态](contact-sheet.png)与[膝、踝、鞋和开衩的 200% 对照](joint-detail-sheet.png)。
2. [F0 原画和重组叠加](neutral-overlay.png)与[F0 腿部差异](F0-leg-difference.png)、[F10 腿部差异](F10-leg-difference.png)。
3. [全身分件](layer-explosion.png)与[可编辑原画标注](source-leg-anchors.svg)。
4. [A.3 原画肩胸与腕部局部试验](upper-a3-comparison.png)。[A.2 抬臂与抱臂基线](../white-dragon-arm-torso-v1a/joint-detail-sheet.png)可检查旧版接缝。两者的动作幅度和任务不同。

[Full Body Rig Lab](rig-lab.html) 可离线打开。每个姿态有实际尺寸、200% 放大、骨骼与 IK、网格、权重、Alpha、真实绘制顺序和差异。点击浅底选项可检查残边。显示的是同一套采集帧，重新求解和绘制用本页末命令。

## 素材和绑定

左右按画面方向。左前腿、右后腿可见皮肤和两只原画鞋分别保留，前腿银饰与踝饰另有独立层。开衩前缘、后裙、两侧外飘片和活动时露出的裙里各有单独归属。原图始终只读，F0/F10 从独占裁片和底层重组，原画参照与隐藏补绘没有进入静止合成。 [全身素材审计](AGG_V1A4_FULLBODY_AUDIT.md) · [分件与绑定清单](art-source/manifest.json) · [网格及 UV](art-source/meshes.json)

两腿分别标定髋、膝、踝，并复用既有 solveDragonLimb。膝和踝的连续网格混合角度，鞋层保持刚性和各自透视。鞋跟、前掌、鞋尖以原画投影定义。远腿髋与膝、前鞋跟在原图遮住，属于推定点。两只鞋的参考深度不同，当前用二维投影接触验证，尚不能由此推导真实水平地面或高跟鞋完整受力。 [左右锚点](source-leg-anchors.svg) · [接触求解](../../apps/desktop/src/renderer/src/utils/white-dragon-full-body-poses.ts)

使用内置 ImageGen 生成四格材质图，仅在活动底板的隐蔽腿段和裙里采样。两条腿的原画可见纹理和高跟鞋都从原图裁出。后腿的整段腿面仍是补绘样稿。 [材质图](../../apps/desktop/src/renderer/public/characters/white-dragon-v1a4/lower-underpaint.png) · [生成提示词](lower-underpaint-prompt.txt)

## 实测

| 检查 | 结果 |
| --- | --- |
| 原画 | 906 × 1400，SHA‑256 **3fe241d03899653c8071b9178d3ddd268163548b772fd5865bce8e5afe436c28**，沿用原画裁切 [0,21,903,1379]。 |
| 渲染 | 实际桌宠视口 360 × 520 CSS 像素，DPR 2，720 × 1040 画布。每轮单个隔离 SwiftShader 上下文。 |
| F0、F10 | 两个姿态整帧与参考 RGBA 差异均为 **0**，包括腿、鞋、裙边与身体比例。 |
| F1–F9 结构 | 9 张各自不同。踝部目标均可达，F6 换前后腿图层。F8 双侧解除锁定，鞋底参考点离各自投影支撑包络约 94.15 和 100.80 源像素。F9 左前掌、右鞋跟恢复接触。 |
| 实际网格 | 各姿态在 Alpha 覆盖取样到的三角形里无翻面，最小有向面积比 0.7111。内部透明岛检测在最终帧为 0，检查条件见 static-summary.json。该检查不覆盖裙片相接的视觉硬边或遮挡不当。 |
| A.3 | 原画肩胸和上臂连续保留。右腕局部变形试样为 6°，局部网格最小面积比 0.3323。脸和腿区 RGBA 差异为 0，腕旁的袖和翼边参与小范围跟随。大幅动作和独立袖层尚待验收。 |
| 局部改进 | 第一轮后腿补绘盖在礼服前片。第二轮将前片放回前层并固定开衩，后腿回到礼服内，透明缝消失。末轮仅清活动底板旧前鞋残线。F8 在 x328–367、y886–917 的画布范围内变化 215 像素，移去主要脱离细线。 |
| 测试 | TypeScript main/node/web 检查通过，桌面回归 428/428，含新增 8 项下肢和 3 项 A.3 测试。历史上半身与腕旁模式也通过无 GPU 预检。 |

[完整逐姿态数据和采集哈希](static-summary.json)

## 仍未通过的画面

| 姿态 | 观察 |
| --- | --- |
| F1–F3 微弯及前伸 | 原画开衩和后鞋的前后关系已恢复。近侧大腿银饰旁仍有局部取片边缘，前伸鞋与后裙的重叠需要继续处理。 |
| F4–F5 单膝弯曲 | 前腿膝侧进入开衩折线时会呈现硬边。右膝目标到达，但右腿几乎全部被固定前裙挡住，无法通过右膝实际轮廓验收。 |
| F6 双腿交错 | 图层先后已切换。近鞋、踝饰和礼服开衩的局部遮挡仍硬，远腿露肤补绘有色阶。 |
| F7 双膝弯曲 | 两膝都能求解，裙内侧仍不足以表现清楚的轮廓与承重。 |
| F8 空中收腿 | 近腿露出后能看到膝侧切边、小腿颜色分界与裙里补绘线，后腿仍几乎完全遮挡。躯干保留静态试验基底，此帧只验证收腿和释放支撑。 |
| F9 落地缓冲 | 前掌与鞋跟在各自二维深度下可标定，骨盆到躯干的整身压缩和承重姿态仍缺少。 |

还需要为近侧大腿开衩及膝后 x≈310–422、y≈650–940、近侧小腿及踝口 x≈330–424、y≈860–1225 补匹配的阴影和遮挡。为后腿前伸、交错、腾空分别画小范围裙里和开衩修正，沿原花饰、褶线及鞋型处理 x≈420–527、y≈760–1305。只有活动静帧过关后才开始 Contact → Down → Passing → Up 的步态和起跳、腾空、落地、收势验证。三张新增参考图只用于髋膝踝结构、四个接触阶段及长裙遮挡。

## 复现与文件范围

    cd /home/s/Projects/astra-companion
    node tests/white_dragon_arm_torso_preview.mjs --prepare --full-body
    node tests/white_dragon_arm_torso_preview.mjs --render --full-body
    (cd apps/desktop && npm run typecheck && node --test --test-concurrency=4 tests/*.test.mjs)

两次修整前的关键图保留在本机 .runtime/agg-v1a4-first-pass/ 和 .runtime/agg-v1a4-second-pass/。新模块 white-dragon-full-body-{assets,poses,preview,upper}.ts 均由独立实验入口加载。主仓库更新隔离采集脚本并提交审计、标注、素材、录取帧和数据。原画、正式 Puppet、旧图集和启动路径无变更。
