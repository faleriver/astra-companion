# AGG-V1A.2 · 白龙上半身静态评审

**原画复原通过。素材和姿态整体验收未通过。** 上半身分件及独立 Rig Lab 已交付评审。新资源只在试验路径使用，正式桌宠仍使用原有入口。本次未重启应用。

## 四张先审图

1. [原画与 P0 静止合成叠加及差分](neutral-overlay.png)
2. [上半身分层爆炸图](layer-explosion.png)
3. [肩部、腋下、肘部 200% 放大](joint-detail-sheet.png)
4. [P0–P7 全身静态姿态表](contact-sheet.png)

[Upper Body Rig Lab](rig-lab.html) 可离线打开。八个姿态均有正常尺寸、200% 放大、骨骼、网格、Alpha、绘制顺序与差分视图。页面展示实际渲染采集。重新求解及渲染用下方命令。首轮关键图和数据保存在项目的 .runtime/agg-v1a2-first-pass/。

## 素材验收

原画 PNG 的 SHA-256 为 **3fe241d03899653c8071b9178d3ddd268163548b772fd5865bce8e5afe436c28**。原图为 906 × 1400，沿用 [0,21,903,1379] 裁切和现有纸底透明化。下文坐标采用裁切后的 Puppet 像素，左右指画面方向。 [素材审计](AGG_V1A2_ASSET_AUDIT.md) · [可编辑原画标注](AGG_V1A2_SOURCE_REGIONS.svg)

可见像素按遮罩归属分离。左右手掌、前臂、腕饰和飘袖各自独立，右侧另有可见肩臂与肩饰。左肩和上臂在原画里被遮挡，当前为隐藏搭接样稿。休止时按像素归属重组，隐藏补绘与原画参照默认隐藏。 [分件 PNG](art-source/parts) · [图层与绑定清单](art-source/manifest.json) · [网格和 UV](art-source/meshes.json)

分层 PSD 与 OpenRaster 各有 15 个可编辑 RGBA 图层，分为 5 组。重新读取后，验证了图层像素、位置、可见性及重组合成。PSD 内嵌预览 Alpha 完全一致，在白底上逐通道最大色差为 1/255。独立遮罩有 10 个可编辑 SVG。未在 Photoshop GUI 验证。 [分层 PSD](art-source/white-dragon-upperbody-separation.psd) · [OpenRaster](art-source/white-dragon-arm-torso.ora) · [PSD 编写接口](https://psd-tools.readthedocs.io/en/latest/usage.html)

活动底板仍是样稿。第二轮缩小礼服侧面的补绘，取样同一原画裙褶的局部纹理，并把袖摆收近原画位置。皮肤和翼膜的隐藏范围使用 ImageGen 材质，受独立遮罩约束。活动底板清掉了右手原位的白边，原画静止层保留原样。二轮减轻了手形残影与抱臂肤色直条，但仍有硬边，部分肩腋透明缺口比第一轮更大。 [补绘生成说明](underpaint-prompt.txt) · [隐藏底板样稿](art-source/parts/hidden-clean-plate.png)

现有袖子分件为左右各一张连续布片，加独立腕饰。肩根、上臂、袖口三锚点已绑定。前后布、外飘片、袖根和垂坠装饰还需按实际遮挡独立分层。活动中的隐藏肩腋、肘部修正和抱臂接触也缺终稿。

## 姿态验收

复用现有两骨 IK 和 WebGL2 Renderer。以单个 SwiftShader 上下文按桌宠 360 × 520 CSS 像素、DPR 2 采集，实际画布 720 × 1040。参考图和重组图由同一渲染器独立绘制。 [采集数据与哈希](static-summary.json)

| 姿态 | 结果 | 实际所见 |
| --- | --- | --- |
| P0 垂臂 | 通过 | 311,441 个原画可见像素，整张画布 RGBA 差异为 0 |
| P1 30° | 未通过 | 角度正确，内肩和胸侧有楔形缺口，右袖下露出平直底色 |
| P2 45° | 未通过 | 角度正确，腋下与翼根衔接断开，袖后布面有空洞 |
| P3 60° | 未通过 | 角度正确，腋下开口加大，贴着前臂的袖缘有断线 |
| P4 弯肘 | 未通过 | 肩位稳定，弯肘后腕袖边缘有跳变，原手位置在翼尾间残留短线 |
| P5 抱臂 | 未通过 | 左臂在近侧，两掌几何接触对齐。右肩发束间透底，袖子与手指遮挡有破绽 |
| P6 保持 | 未通过 | 两臂及接触位置相同，袖摆变化。缺口、布边与网格翻面仍在 |
| P7 复原 | 通过 | 整张画布 RGBA 差异为 0 |

- P1–P3 近腋下新增透明区分别为 345、558、731 个画布像素。P5、P6 右肩发束旁分别为 613、626 个。
- P5、P6 各有 60 个翻面三角形，左袖 23、右袖 4、右侧隐藏皮肤 33。最小有向面积比约 −3.06。手掌锚点误差小于 0.01 源像素，接触观感仍需检查手指、袖边与肘。
- 各姿态抽样脸部核心与下部裙身的差异为 0。活动肩发交界和袖缘仍以静帧为准。
- 本轮检验隔离画布渲染。真实桌面合成和原生桌宠窗口未重新验收。

## 补绘需求

| Puppet 坐标范围 | 绘制需求 | 用于复验 |
| --- | --- | --- |
| 右肩腋 x≈480–562, y≈277–421 | 沿原肩线补三角肌近端、内臂、腋窝暗部和胸衣侧缝，保留肩环独立遮挡，皮肤和胸衣留隐藏搭接。 | P1–P3、P5–P6 |
| 左肩胸 x≈278–382, y≈274–466 | 沿原图斜襟、发束与左手边界，分别补胸衣、近腋皮肤和被遮上臂。隐藏层随肘部呈现自然弧线。 | P5–P6 |
| 双肘及腕袖，左 x≈269–348, y≈346–474，右 x≈575–662, y≈478–587 | 补画袖下的皮肤重叠、肘弯折线和腕饰底面。独立拆出袖根、前后布、外飘片、袖口及垂饰，按轮廓重新布网。 | P2–P6 |
| 裙侧 x≈189–332、495–673, y≈435–1078 | 补回袖移开后露出的背裙和飘片内侧。延续原画缝线、暗褶和裙摆走向。 | P1–P3、P5–P6 |
| 右手原位及翼尾 x≈641–749, y≈555–677 | 分开手指、翼膜凹边与尾尖。补齐翼肋和尾尖被遮的小段，清除指间白底残边。 | P4–P6 |
| 双掌与袖接触，源参考左 (337,416)、右 (552,451) | 做局部接触修正，处理手掌在上、部分手指绕袖侧的遮挡及压布阴影。 | P5–P6 |

## 复现与变更范围

    cd /home/s/Projects/astra-companion
    node tests/white_dragon_arm_torso_preview.mjs --prepare
    node tests/white_dragon_arm_torso_preview.mjs --render
    python3 tests/package_white_dragon_arm_torso_art.py
    cd apps/desktop
    npm run typecheck
    node --test --test-concurrency=4 tests/*.test.mjs

- 预检通过，无 GPU 启动。两轮渲染均使用单个隔离的软件 WebGL2 上下文。最终轮 87 份采集文件的哈希及 PNG 结构核验通过。
- 重建 PSD 可使用本次隔离工具环境 .runtime/arm-torso-psd-venv/bin/python 运行打包脚本，添加 --psd。PSD 写入使用 psd-tools 1.26.0。
- TypeScript 检查通过，桌面回归 417/417 通过，含新增 6 项姿态及绑定测试。
- 桌面子仓库提交 7ece792 新增 4 个 white-dragon-arm-torso 模块、一份隐藏补绘图集与一份姿态测试。主仓库新增隔离渲染、美术打包脚本与评审目录。正式渲染入口、角色选择和原画文件无变更。

## 后续局部复验 · 右腕原位残线

在右臂与袖口都离开时，活动底板以独立六点遮罩清理原右手开口旁的窄残线。原画、静止分件、PSD 与转腕专用底板沿用原数据。没有变更正式渲染路径。

再次用同尺寸、同 SwiftShader 采集全部八姿态，并以本目录归档帧做差。P0、P1、P4、P7 无变化，P2/P3 的 45/31 个变化像素也都局限在腕旁的 11 × 25 画布像素范围。P5/P6 各变化 59 个像素，区域内 Alpha ≥16 的像素从 42 降为 0。P0/P7 仍与原画逐像素一致。P1–P6 的结构验收继续未通过，肩腋缺口、袖片硬边、网格翻折和接触补绘需求仍有效。 [腕旁放大对比](fringe-comparison.png) · [差分验证结果](fringe-verification.json)

    node tests/white_dragon_arm_torso_preview.mjs --render --fringe-repair
    python3 tests/verify_white_dragon_arm_torso_fringe.py > docs/white-dragon-arm-torso-v1a/fringe-verification.json

复拍完整证据保存在 .runtime/agg-v1a2-fringe/，程序核对了 87 个导出哈希和输入文件。保留首轮评审帧作为比较基准。
