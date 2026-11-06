# 白龙统一骨骼：隔离视觉验收

这里的预览用于检查同一套角色素材从待机、招呼、行走、停步、害羞、抱臂再回到待机的连续性。它不是桌面录像，不读取真实聊天、麦克风、窗口内容或用户资料，也不证明原生窗口移动已经通过验收。

预览只展示统一角色的全身与上半身近景，不用另一个人物或未经同等条件验证的动画充当“优化前”。同一条时间线从零开始按固定步长运行；不通过跳到有利帧来绕过动作衔接。

## 运行与边界

- `node tests/white_dragon_unified_preview.mjs --prepare` 只检查并编译本地模块、整理素材清单，不启动 Electron 或 GPU。
- `node tests/white_dragon_unified_preview.mjs --render` 才执行隔离预览。当前工作流要求先得到主任务明确的开始信号。
- `node tests/white_dragon_unified_preview.mjs --static --software` 只画一帧骨骼静止姿态，并比较原图与组合后的头部；不调用动作采样。它强制 ANGLE SwiftShader，检查实际渲染器名称，未确认软件渲染就退出。
- 运行时申请 `.runtime/astra-visual-qa.lock` 独占锁。锁被占用时退出，不并行创建第二个图形测试进程。
- 只启动一个低优先级、独立临时配置的 Electron 实例；不重启生产 Astra，不连聊天后端，不修改角色选择。
- 保留 stderr 与异常记录。上下文丢失、渲染进程退出、超时都视为失败，不能把不完整视频当作通过。
- 图像序列只渲染一遍；联系表与近景检查从同一组帧派生。渲染进程结束后使用 CPU 编码视频。

最终验收要看连续视频而不是测试数量：肩肘连接、手腕轨迹、脚底支撑、停步收势、头发与衣袖跟随、表情与口型叠加，以及所有动作之间是否出现跳变、重复肢体、裂缝或穿插。美术质量需要实际观看，不把单元测试通过写成“已经自然”。

已完成软件静态检查与一条完整的 24 秒、720 帧预览。实际渲染器为 `ANGLE / SwiftShader Device (Subzero)`，共 21 个部件、64 根骨骼，最终测试采用 1.5 倍缓冲；stderr 为空，独占锁和临时进程配置已清理。图片为 `static-preview.png` 与 `static-head-comparison.png`，视频为 `white-dragon-unified-preview.mp4`。来源摘要及渲染器名称保存在相应 metadata JSON。这不是 NVIDIA 性能验收。近景来自同一帧缓冲放大，不能将它的软化误判为原画已损坏。

最终预览接受为二维统一角色的连续动作升级：3.50 秒的招呼现在能看见发外抬起的手掌，肘部位于肩下，原来的反折外翻姿态已修正；颈肩裁切的硬直边通过重叠与局部颈缘羽化收口，脸部仍使用原图像素。20 秒的动作有连续肘腕运动，但外观更接近双手相叠，不能称为完整交叉抱臂。

全部 720 帧经过 CPU 解码并计算相邻帧亮度变化，再检查变化峰值附近的连续帧、招呼与抱臂特写。检查范围内未发现双重身体、断开的肢体或整个人物贴图突然切换。12.80 秒停步的近景平均亮度差从首次预览的 5.62 降至 0.98；最终停步阶段的最大值为 1.56。这个数值只用于定位和对比突变，不是“动作自然”的评分。详见 `preview-frame-deltas.json`、`critical-*.png`、`detail-greet.png` 与 `detail-fold.png`。未修正的首轮视频、统计及截图完整保存在 `first-pass/`，没有用最终结果覆盖失败证据。

仍有明确限制：行走是正面角色的横向迈步，尚非真正侧身走路；长裙遮住部分膝部活动；二维图层仍有平面感；抱臂是双手相叠；这次没有测试原生桌面位置、真实麦克风/语音或 NVIDIA 帧时间。最终动作源码 SHA-256 为 `86127257b8347ca0176cfc7f8266ec66653ee069b58b6a41fa4c63a1c68d987b`，与动作修复提交 `f4fb6eb` 一致。其余源码与素材摘要见 `preview-metadata.json`。

## 这轮素材仍然属于二维角色

统一骨骼与分层蒙皮能改善动作连续性，但它没有创造原图中不存在的真实侧面几何、肩背结构或衣物体积。程序形变、分层遮挡和连续骨骼动画不等于完整三维人物。大角度转身与复杂交叉遮挡仍需要更完整的资产。

## 真正的三维路径调研

只读检查时，工程、下载、图片与 `/opt` 搜索范围内未发现现成 `.vrm`、`.glb`、`.gltf`、`.blend` 或 `.fbx` 白龙资产；PATH 没有 Blender、Assimp 或 glTF 命令行工具。现有形象由原画与 PNG 图集构成。此调研没有安装工具、下载商业资产或运行三维图形测试。

可行的技术链路是 Blender 制作模型与蒙皮，导出 VRM 1.0，再通过 Three.js 与 three-vrm 接入现有 Electron。three-vrm 官方提供 GLTFLoader 插件，Blender VRM 插件提供导入、编辑、导出与 Python 自动化接口。[three-vrm](https://pixiv.github.io/three-vrm/docs/)、[VRM Add-on for Blender](https://github.com/saturday06/VRM-Addon-for-Blender)

真正缺少的交付物是保持原图神态的完整模型：有合理拓扑的脸与身体、独立的头发和服装、关节权重、肘膝修形、眼睛和口腔、尾翼关节，以及眨眼、口型和情绪的表情形态。VRM 规范能够表达这些控制，但模型文件必须实际包含数据；只有一张图不能自动保证背面造型与变形质量。[VRM 功能](https://vrm.dev/en/vrm/vrm_features/)、[表情规范](https://github.com/vrm-c/vrm-specification/blob/master/specification/VRMC_vrm-1.0/expressions.md)

三维动画应采用骨骼权重混合与动作交叉过渡，步态相位跟随实际位移，脚和手通过 IK 保持接触。头发、袖子与裙摆可用有碰撞约束的 SpringBone 做轻量跟随；它不等同于完整布料模拟。非人形的翼和尾巴仍需定制关节与动作。[AnimationAction](https://threejs.org/docs/pages/AnimationAction.html)、[CCDIKSolver](https://threejs.org/docs/pages/CCDIKSolver.html)、[SpringBone 规范](https://github.com/vrm-c/vrm-specification/blob/master/specification/VRMC_springBone-1.0/README.md)

性能建议是先限定单个渲染上下文、适度面数与贴图大小，避免让旧的隐藏角色和新的三维角色同时持续渲染。Three.js 提供渲染统计，three-vrm 提供合并骨架与减少冗余顶点的工具；真实显存、帧时间和与本地大模型的竞争仍需本机实测。[WebGLRenderer](https://threejs.org/docs/pages/WebGLRenderer.html)、[VRMUtils](https://pixiv.github.io/three-vrm/docs/classes/three-vrm.VRMUtils.html)

合理的三维起点是先独立制作同一个白龙的正、侧、背视图与连续转身样片，确认脸和服装确实保留原画特点，再完成行走、抱臂与运行时接入。通用 VRM、简易几何人体或给 PNG 挤出厚度只能验证技术管线，不能作为最终美术效果交付。
