# Astra 白龙全身结构重构

## 同视角人体

白龙的 903×1379 原画裁切作为统一画幅。MakeHuman HM08 人体网格和 MPFB 权重在 Blender 中对齐原画可见的肩、腕、膝与踝。锁骨和上臂、胸廓和腰、骨盆和双腿由同一套 53 骨骼控制。原画遮住的深度、髋与远侧膝是推定点。技术人台用于校准关节与体积，穿戴形象以白龙原画为依据。 [原画叠合与两种姿态](same-view-body-overlay.png) · [Blender 工程](reference/white-dragon-anatomy.blend) · [来源和相机说明](reference/README.md)

重新打开工程后读回 225 帧，四肢骨长最大差 0.00108 原画像素，首尾位置和旋转矩阵精确一致。源网格、骨骼、体型增量与蒙皮权重来自已固定的 CC0 资源。 [投影记录](reference/projection.json) · [MakeHuman 官方许可](https://www.makehumancommunity.org/about/license.html)

## 穿戴角色与可编辑源

- 独立分出胸衣与腰盆过渡、两侧肩臂和手、袖、裙、腿、饰件与鞋。默认可见层的像素各有一个所有者，合成后逐字节等于准备过的原画。隐藏组保存活动时所需的皮肤、裙里、校色和局部接续层。 [OpenRaster 分层工程](review/white-dragon-body.ora) · [层坐标与锚点](review/art-layer-manifest.json)
- 低位屈肘用连续网格移动肩、肘、腕与袖口，并单独约束右翼外缘。弯膝用原有两骨 IK、姿态修形和固定鞋型，膝部接触带动开衩附近的布料。躯干跟随骨盆的位移在裙面向下衰减，与膝、踝及鞋的局部动作接合。
- 前腿弯曲露出的裙里沿原画紫色布料继续绘制。活动时随腿移动的描边已归入小腿，原有阴影和补绘交界以独立校色层处理。 [穿戴姿态](review/dressed-poses.png) · [前腿结构诊断](review/leg-structure.png)

## 动作素材的扩展方式

同视角的低位屈肘、小幅弯膝以原画分层和连续网格为主。轮廓在极限角度需要变化时，为对应关节补画局部修形，衣袖与裙片单独处理遮挡。转身、正常迈步与大幅抱臂需要侧面和部分背面、被遮挡的另一侧腿与手的关键姿态素材，先用同一三维人台摆姿，再按白龙的原画风格补画，最后验证脚底接触和深度顺序。

## 实测结果与放行边界

| 核验 | 结果 |
| --- | --- |
| 可编辑美术 | OpenRaster 共 38 层，22 层默认可见。重新解包校验 CRC、层数和中立合成图，后者与准备好的原画 RGBA 完全一致。 |
| 专业参考对齐 | 三姿态的肩、肘、腕、近膝、近踝二维控制点与三维相机投影相差最多 0.00080 原画像素。该数据校验的是坐标配准。 |
| 实际软件画面 | 屈肘、弯膝、组合动作各采样 145 帧。起止保持与原画逐像素一致，往返对称帧哈希一致。采样上臂、前腿和前裙网格无翻面，鞋口锚点间隙为 0。 |
| 起步接缝 | 第一活动帧的预乘 RGBA 最大通道差大于 12 的像素，屈肘从 500 降到 4，弯膝与组合从 3,708 降到 4。动作进行中的相邻差异包含肢体与躯干正常位移。 |
| 回归 | 桌面 TypeScript 类型检查通过，445 项桌面单元测试通过。 |

小幅动作达到本轮软件评审状态。最大弯膝的内侧仍有轻微色阶，袖口附近内翼仍共享部分连续变形。完整转身、自然步态与大幅抱臂的补画尚未完成。原生桌面本轮未实测，评审版未切换正式桌宠。

[低位屈肘短片](review/arm-60fps.mp4) · [弯膝短片](review/knee-60fps.mp4) · [组合短片](review/both-60fps.mp4) · [手臂 200%](review/arm-200pct-60fps.mp4) · [腿部 200%](review/knee-200pct-60fps.mp4) · [坐标对照](registration-check.json)

## 复现

```sh
node tests/white_dragon_body_reconstruction.mjs --prepare
node tests/white_dragon_body_reconstruction.mjs --render
python3 -B tests/build_white_dragon_body_overlay.py
```

前一命令只预检源文件。实际采集在一个隔离的 SwiftShader WebGL2 上下文进行，不连接运行中的桌宠或聊天。每个动作片段取 145 帧，以 60 Hz 采样，桌宠视口为 360×520，渲染背板为 720×1040。 [逐帧记录](review/capture.json)
