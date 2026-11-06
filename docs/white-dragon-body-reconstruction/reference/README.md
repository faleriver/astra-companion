# 白龙全身人台

这是用于重建白龙分层的三维校准工程。它把 MakeHuman 原始人体拓扑、成人女性体型和原版蒙皮权重映射到白龙同一张裁切原画。肩带、胸廓、腰与骨盆、左右手臂及双腿共享一个 53 骨骼的身体。拟合后的网格包含 13,380 个基础顶点与 13,378 个基础面。 [MakeHuman 资产许可](https://www.makehumancommunity.org/about/license.html) · [MPFB 固定版本](https://github.com/makehumancommunity/mpfb2/tree/6ff1eb358f6c1959ced77e79e6dd2406d9a71f49)

## 打开和检查

- 在 Blender 4.5.3 打开工程。相机 A 使用原画的 903×1379 正交投影。相机 B 从 55° 侧前方检查被衣服和头发遮住的体积。相机 A 的背景图内嵌了原画精确裁切，默认收起。可在相机属性中打开背景图做叠合检查。 [可编辑 Blender 工程](white-dragon-anatomy.blend)
- 时间轴第 1 帧是站姿，第 56 帧是低位屈肘，第 139 帧是换重定格，第 147 帧是抬脚过渡，第 165 帧为前腿弯膝峰值，第 225 帧回到站姿。图像由 Blender Cycles 使用 CPU 渲染。 [原画站姿](neutral.png) · [换重](retake-transfer.png) · [过渡](retake-breakdown.png) · [前腿弯膝](front-knee.png) · [原姿侧前方](depth-study.png) · [弯膝侧前方](front-knee-side.png) · [低位屈肘](low-forearm.png)
- 透视深度、藏在礼服下面的髋与后膝为结构推定。原画中的可见肩、腕、膝与踝用于校准投影。大腿和小腿的横向轮廓在原画测量位置做了渐变收窄。布料遮挡与原鞋轮廓由角色分层工程处理。 [三姿态实际投影与输入校验值](projection.json)

## 三维承重与屈膝

双腿的原画髋、膝、踝投影基准保持原位。左右 `foot` 同为踝至跖趾，旧人台 2.16 倍长度差来自从各自的鞋体标志猜测解剖点。现在以同一胫骨尺度和上游 MPFB 比例校准解剖脚。原画的鞋跟、前掌接触点和鞋尖作为独立标志，未改动原画鞋型及二维接触投影。 [端点复核](../CALIBRATION.md)

骨盆先向远侧承重脚移位，两髋在各自整条骨链中跟随骨盆。K1 走完约 85.58% 的计划平移，两只鞋仍维持原接触。之后近侧大腿向镜头方向摆，踝部抬起，鞋绕实际踝关节跟随胫骨的空间转动。远侧鞋跟、前掌、鞋尖在整个动作里固定于原来的空间位置。原画中的接地点深度为结构推定。

动作由三维骨长、摆角和接触约束生成。近膝最大横移约 10.44 个原画像素，峰值深度向前约 19.93 像素，三维屈膝角从 49.11° 增至 63.23°。`frontKneePath` 保存 41 个实际骨架节点，包含两侧髋膝踝、鞋底三点、骨盆移位和屏幕旋角。 [三维路径记录](projection.json) · [四个定格与标志](retake-keys.json)

## 实测

重新打开保存后的工程，逐帧读取 225 帧的关节变换。四肢骨长最大差 0.00108 个原画像素等值，60 Hz 下相邻采样的最大骨端移动 4.974 像素等值。远侧鞋底接地点最大漂移 0.00102，前鞋在离地前最大漂移 0.00133，两髋对骨盆的最大连接误差 0.00033。各已记录关键姿态与公布坐标最大投影差 0.00056，首尾全骨架位置和旋转矩阵一致。 [复测脚本](../../../tests/verify_white_dragon_body_reference.py)

## 来源与复现

MakeHuman HM08 网格、三份成人体型增量和 MPFB game-engine 骨骼、权重均来自同一个固定提交，资源适用 CC0 1.0。逐个源文件 URL 和 SHA-256 保存在投影记录内。原画只作本地配准，并在 Blender 工程中保留内嵌裁切。 [CC0 许可正文](https://github.com/makehumancommunity/mpfb2/blob/6ff1eb358f6c1959ced77e79e6dd2406d9a71f49/LICENSE.ASSETS.md)

以 Blender 4.5.3 后台运行。输入目录使用投影记录中列出的七份同名资源。脚本在生成之前逐个核对输入哈希和原画哈希，并验证各定格的实际相机投影。输出目录之后可加 `--projection-only` 仅生成投影数据。

```sh
blender --background --threads 4 --python-exit-code 1 \
  --python tests/build_white_dragon_body_reference.py \
  -- /path/to/pinned-mpfb-assets docs/white-dragon-body-reconstruction/reference

blender --background docs/white-dragon-body-reconstruction/reference/white-dragon-anatomy.blend \
  --threads 4 --python-exit-code 1 --python tests/verify_white_dragon_body_reference.py
```
