# 白龙前腿定点返修

本次评审范围是画面左侧前腿，从原画站姿 F0 弯到 F4，再回到 F0。原画文件、正式桌宠入口和其他动作沿用原有版本。以下画面来自隔离软件渲染，原生桌宠未实测。

## 评审结果

| 检查 | 实测与判定 |
| --- | --- |
| 原画恢复 | 首尾与两端静止保持帧均与同环境下的原画逐像素一致。往返同姿态逐像素一致。通过。 |
| 连接与鞋口 | 181 个姿态各采样 418 个可见网格三角形，无翻面。采样连接点间隙为 0，鞋层刚性误差小于 0.000001 原画像素。通过。 |
| 裸露结构 | 原画肤色纹理与隐藏续画形成同一条连续网格。放大后仍可见大腿补绘淡色阶，小腿的新旧纹理过渡也能看出。未通过。 |
| 穿裙弯膝 | 原姿、中等弯膝和最大弯膝均有实际采样。最大弯膝时，膝缘和前裙开衩相接处仍有可见折角。未通过。 |
| 连续过渡 | 返修后，第一活动帧和回到站姿的相邻帧中，关节裁切区变化超过阈值的像素从 3,128 降至 1,631。相邻帧仍有局部边缘变化，裁切区峰值为 2,853 像素，出现在第 12 帧。未通过美术放行。 |

相邻帧以预乘 RGBA 最大通道差大于 12 计数，统计包含正常位移。局部重叠层只在动作两端、膝部距静止位置前 5.5 个原画像素内衰减。关节形状按实际屈膝角度在 4.77°、27.19°、38.13° 三个基准之间插值，沿蒙皮后截面法向修正。鞋及饰品沿原附着区域移动。裙片局部位移不超过 4 个原画像素。

## 证据与素材

- 补绘独立保存，保留 20,423 个原肤色像素，106 个原裙边像素移回服装层。 [连续腿结构图](front-leg-structure.png)
- 关键姿态与中间帧都展示穿裙和临时隐藏前裙的画面。 [三个关键姿态](key-poses.png) · [中间姿态](intermediate-poses.png)
- 两个版本均含 181 个实际求解采样。桌宠视口为 360×520，渲染背板为 720×1040，WebGL2 使用 SwiftShader。 [桌宠尺寸 60 帧短片](front-leg-pet-60fps.mp4) · [关节 200% 60 帧短片](front-leg-joint-200pct-60fps.mp4)
- 可编辑文件包含原肤色、隐藏补绘、裙影修正、大腿饰品、踝饰、鞋。打包后重新读取并验证图层与合成预览，未在图形编辑器里手工打开。 [六层 OpenRaster 工程](front-leg-editable.ora)
- 隐藏部分参考由 ImageGen 生成，运行时采样其明暗，轮廓依据原画重新描定。 [隐藏部位补绘参考图](../../../apps/desktop/src/renderer/public/characters/white-dragon-v1a4/front-leg-hidden-guide.png) · [生成提示词](hidden-guide-prompt.txt)
- 采样记录包含几何、像素统计、输入源及输出文件。桌面端 TypeScript 类型检查通过，434 项桌面单元测试通过。 [逐帧数据和哈希](capture.json)

桌面仓库增加前腿补绘、姿态修形、隔离预览和修形测试。项目仓库增加采样脚本和分层打包脚本。 [补绘](../../../apps/desktop/src/renderer/src/utils/white-dragon-front-leg-art.ts) · [修形](../../../apps/desktop/src/renderer/src/utils/white-dragon-front-leg-shape.ts) · [预览](../../../apps/desktop/src/renderer/src/utils/white-dragon-front-leg-preview.ts) · [单元测试](../../../apps/desktop/tests/white-dragon-front-leg-shape.test.mjs) · [采样](../../../tests/white_dragon_front_leg_repair.mjs) · [打包](../../../tests/package_white_dragon_front_leg_art.py)

预检使用 `node tests/white_dragon_front_leg_repair.mjs --prepare`。隔离采样使用同脚本的 `--render`。分层打包使用 `python3 -B tests/package_white_dragon_front_leg_art.py`。

## 后续结构评审

F6 与 F8 暂不放行。若开展全身重组，第一份评审稿应包含同视角全身人台与原画叠合图，标记可见锚点和遮挡下的推定关节。肩带与胸廓、骨盆与髋都在同一身体上标定，再检查中立、低位屈肘、前腿弯曲三种姿态的轮廓和体积。先通过裸露结构评审，再叠回原礼服检查遮挡并制作分层资产。 [OpenStax 肩带](https://openstax.org/books/anatomy-and-physiology-2e/pages/8-1-the-pectoral-girdle) · [OpenStax 骨盆](https://openstax.org/books/anatomy-and-physiology-2e/pages/8-3-the-pelvic-girdle-and-pelvis) · [MakeHuman 底模许可](https://static.makehumancommunity.org/oldsite/faq/what_changed_regarding_the_license_in_2020.html)
