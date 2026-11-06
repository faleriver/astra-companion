# 白龙屈膝返修与评审

本轮沿用原画、原投影及 TypeScript/WebGL2 评审路径。首条动作从原画站姿开始，先把重量移向画面右侧的后腿，再让画面左侧的前腿小幅屈膝并收回。低位屈肘单独采集。 [四姿态与四通道](review/retake/key-poses.png) · [可切换的评审页](review/retake/index.html)

## 脚的端点与支撑

复核了附件对应的旧工程。左右 `foot` 的名称和解剖语义都是踝到跖趾。旧配准把各自不同的高跟鞋投影当作三维解剖端点，造成约 2.159 倍的参考骨长差。当前工程把解剖端点与绘画用的鞋跟、前掌接触点和鞋尖分开，两侧踝至跖趾均约 110.338 原画像素等值。原鞋轮廓与静止接触的投影沿用原画。 [一页标定复核](CALIBRATION.md) · [Blender 工程与同姿态侧视](reference/README.md)

| 姿态 | 动作与接触 |
| --- | --- |
| K0 原姿 | 两鞋在原画标定接触点。 |
| K1 换重 | 骨盆已完成计划横移的 85.58%，胸廓继承骨盆调整。前鞋仍贴地，后鞋保持原位。 |
| B1 过渡 | 前鞋离地约 13.52 原画投影像素，膝盖向相机屈曲。后鞋保持原位，前裙仍盖在腿前。 |
| K2 峰值 | 前鞋离地约 35.87 原画投影像素。前膝向相机的推定深度约 19.93 像素，整段动作近膝最大屏幕横移 10.43 像素。 |

鞋底深度与衣下关节仍有结构推定。表中接触是画面标定，单张原画无法独立给出物理地面或身体重心。 [关键姿态坐标](reference/retake-keys.json) · [同一 K2 的 55° 灰模](reference/front-knee-side.png)

## 局部彩稿、皮肤与裙里

两张整身试画由内置 ImageGen 生成。第一张膝盖外折更强，鞋型与开衩偏离原画。第二张接近计划的正面轻抬，脸、裙褶和鞋面细节仍有改动，透明外缘存在低透明残色。两张保留为试画。另以原画和同视角灰模为依据，用 Bézier 路径独立绘制 K2 局部彩稿，把膝前凸面、内侧压缩与两条窄裙褶分别画出来。彩稿只覆盖裁切坐标 `[321,754,120,300]`。对照页以同一个坐标窗口显示彩稿与运行成衣。 [第一张整身试画](retake-art/peak-illustration-study.png) · [提示词](retake-art/imagegen-prompt.txt) · [第二张整身试画](retake-art/peak-illustration-front-study.png) · [第二张提示词](retake-art/imagegen-front-prompt.txt) · [可编辑局部彩稿](retake-art/peak-knee-study.svg) · [同坐标对照](review/retake/target-runtime-comparison.png)

基础蒙皮沿原画皮肤和鞋口的坐标工作。第二轮重描了内侧轮廓的透明度边缘，压平旧裁切留下的台阶。在 K2 纯色轮廓中，原画 y878–998 每 4 像素采一行，内缘最大相邻跳差从 3.11 降到 1.56 像素。y894 与 y902 的采样内缘已相同。受 DPR 影响，测量以覆盖度阈值所在的背板像素为单位。活动皮肤层包含这段重描，原画文件和静止合成基准可独立核验。 [纯色、皮肤与成衣对照](review/retake/peak-four-channels.png)

局部轮廓修形从绑定空间的原画 y 站位取样，蒙皮后沿当前小腿法向施加。权重由近膝向相机的实际深度变化驱动，在原姿为零。膝部明暗与裙里接触褶线各有独立的绑定空间 RGBA 图层。修色只进入材料内部，避免重复加深半透明轮廓。裙片保留原开衩设计和前后遮挡顺序。 [修形开关对照](review/retake/corrective-comparison.png) · [可编辑 ORA](review/retake/white-dragon-body.ora) · [修形坐标清单](review/retake/art-layer-manifest.json)

## 验收状态

| 项目 | 结果 |
| --- | --- |
| 工程与离线采样 | 类型检查及 455 项桌面单元测试通过。屈膝和屈肘各独立求解 30 Hz 的 73 帧及 60 Hz 的 145 帧。共同时刻 PNG 一致，两条动作的起止与原画 PNG 精确一致。抬起与回收中段各有暂停和取消的 Lab 采样，入口与返回帧检查通过。前鞋口锚点间隙、后脚屏幕接触漂移均为零。 |
| 视觉 | 桌宠尺寸下前膝旧斜影减弱，深浅两种背景未见明显新增晕边。独立屈肘的肩、袖口和手轮廓连续。屈膝 200% 画面仍有小腿内侧与开衩相接的短灰紫缝，外侧另有断续细描边。局部彩稿已完成，独立整身成衣目标待通过。 |
| 原生桌宠 | 未实测 Wayland、NVIDIA 或生产窗口。组合动作保留为历史样片。本轮的单项结果未作为原生放行。 |

[屈膝 60 Hz](review/retake/knee-60hz.mp4) · [屈膝 30 Hz](review/retake/knee-30hz.mp4) · [膝部 200%](review/retake/knee-200pct-60hz.mp4) · [低位屈肘](review/retake/arm-60hz.mp4) · [深浅背景](review/retake/two-backgrounds.png) · [逐帧指标及输入校验](review/retake/capture.json)

评审采集使用一个隔离的 SwiftShader WebGL2 上下文。视口为 360×520，原始 PNG 为 720×1040。复现时先运行 `python3 -B tests/project_white_dragon_leg_path.py --verify`，然后运行 `node tests/white_dragon_body_reconstruction.mjs --prepare --retake` 和 `node tests/white_dragon_body_reconstruction.mjs --render --retake`。

## 本机桌宠试用

桌面端 `ba1f0e0` 已通过原启动脚本切换。GNOME 下的 XWayland 透明置顶窗口已创建，返修画布上报 720×1040 WebGL 首帧。生产构建的 17 项素材校验、类型检查及 460 项桌面测试通过。聊天历史的 SQLite 快速完整性检查通过，桌面切换期间后端、Core 和 Ollama 沿用原进程。

- 右下角羽毛菜单可播放「换重屈膝」和「低位屈肘」。两条动作都从原画站姿出发，并回到原画站姿。
- 试走路时，选「切到精细动作」，收起聊天后再点羽毛菜单中的「优雅漫步」。可从同一菜单切回关节返修。
- 角色设置中的「原有版本」可恢复此前的动作。本次启动临时选中「关节返修」，在角色设置或羽毛菜单主动选择版本后会保存选择。

首次渲染和原生窗口状态已核对。实际动作观感、鼠标操作和声音留给本次桌面试用确认。旧桌面构建在本机 `.runtime/retake-native-switch.aL1GY1/previous-out`。
