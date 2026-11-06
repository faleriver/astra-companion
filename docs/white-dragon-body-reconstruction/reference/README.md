# 白龙全身人台

这是用于重建白龙分层的三维校准工程。它把 MakeHuman 原始人体拓扑、成人女性体型和原版蒙皮权重映射到白龙同一张裁切原画。肩带、胸廓、腰与骨盆、左右手臂及双腿共享一个 53 骨骼的身体。拟合后的网格包含 13,380 个基础顶点与 13,378 个基础面。 [MakeHuman 资产许可](https://www.makehumancommunity.org/about/license.html) · [MPFB 固定版本](https://github.com/makehumancommunity/mpfb2/tree/6ff1eb358f6c1959ced77e79e6dd2406d9a71f49)

## 打开和检查

- 在 Blender 4.5.3 打开工程。相机 A 使用原画的 903×1379 正交投影。相机 B 从 55° 侧前方检查被衣服和头发遮住的体积。相机 A 的背景图内嵌了原画精确裁切，默认收起。可在相机属性中打开背景图做叠合检查。 [可编辑 Blender 工程](white-dragon-anatomy.blend)
- 时间轴第 1 帧是站姿，第 56 帧是低位屈肘，第 165 帧是前腿弯膝，第 225 帧回到站姿。三张主相机图和一张侧前方图由 Blender Cycles 使用 CPU 渲染。 [原画站姿](neutral.png) · [低位屈肘](low-forearm.png) · [前腿弯膝](front-knee.png) · [侧前方检查](depth-study.png)
- 透视深度、藏在礼服下面的髋与后膝为结构推定。原画中的可见肩、腕、膝与踝用于校准投影。大腿和小腿的横向轮廓在原画测量位置做了渐变收窄。布料遮挡与原鞋轮廓由角色分层工程处理。 [三姿态实际投影与输入校验值](projection.json)

## 实测

重新打开保存后的工程，逐帧读取 225 帧的关节变换。最大四肢骨长差为 0.00108 个原画像素，60 Hz 下相邻采样的最大骨端移动为 3.185 像素。三种关键姿态与公布的坐标表最大投影差为 0.00056 像素，首尾全骨架的位置和旋转矩阵一致。近侧腿在原画 y=853、931、1005、1169 四个高度的渲染截面宽度分别为 61、66、54、40 像素。大腿上部两腿在相机投影中相接，该处只记录轮廓。 [复测脚本](../../../tests/verify_white_dragon_body_reference.py)

## 来源与复现

MakeHuman HM08 网格、三份成人体型增量和 MPFB game-engine 骨骼、权重均来自同一个固定提交，资源适用 CC0 1.0。逐个源文件 URL 和 SHA-256 保存在投影记录内。原画只作本地配准，并在 Blender 工程中保留内嵌裁切。 [CC0 许可正文](https://github.com/makehumancommunity/mpfb2/blob/6ff1eb358f6c1959ced77e79e6dd2406d9a71f49/LICENSE.ASSETS.md)

以 Blender 4.5.3 后台运行。输入目录使用投影记录中列出的七份同名资源。脚本在生成之前逐个核对输入哈希和原画哈希，并验证三种姿态的实际相机投影。

```sh
blender --background --threads 4 --python-exit-code 1 \
  --python tests/build_white_dragon_body_reference.py \
  -- /path/to/pinned-mpfb-assets docs/white-dragon-body-reconstruction/reference

blender --background docs/white-dragon-body-reconstruction/reference/white-dragon-anatomy.blend \
  --threads 4 --python-exit-code 1 --python tests/verify_white_dragon_body_reference.py
```
