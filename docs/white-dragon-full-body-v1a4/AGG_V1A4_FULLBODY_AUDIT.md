# AGG‑V1A.4 全身素材审计

## 原画与坐标

唯一外观基准是 [white-dragon.png](../../apps/desktop/src/renderer/public/characters/white-dragon.png)，原始尺寸 906 × 1400。SHA‑256 为 **3fe241d03899653c8071b9178d3ddd268163548b772fd5865bce8e5afe436c28**。角色仍使用 Puppet 裁切 (0,21,903,1379) 和现有纸底透明化。标注坐标为左上原点的 Puppet 像素。换回原文件坐标，x 不变，y 加 21。左右均按画面方向。 [裁切](../../apps/desktop/src/renderer/src/utils/white-dragon-rig.ts#L6) · [原画准备](../../apps/desktop/src/renderer/src/utils/white-dragon-renderer.ts#L137)

[可编辑原画坐标图](source-leg-anchors.svg) 内嵌既有运行时裁切参考图。素材遮罩、坐标点和图例是独立 SVG 图层。裁片的重叠由运行时分配给最后一个有效所有者，SVG 的描线为原始遮罩轮廓。

| 参照 | 画面左 / 近侧前腿 | 画面右 / 远侧后腿 |
| --- | --- | --- |
| 髋部 | (378,559)，藏在胸衣下与裙腰之间，试验推定 | (450,562)，藏在裙腰后，试验推定 |
| 膝部 | (374,853)，由可见暖色膝缘和小腿收束标定 | (472,867)，原图遮挡，按已有站姿和可见后踝推定 |
| 踝部 | (396,1168)，按鞋上方的收束推定旋转中心。较高的银饰留在小腿表面 | (476,1218)，依据露出的一段后踝估计旋转中心 |
| 鞋跟 | (391,1320)，正面投影遮住细跟，试验推定 | (508,1256)，按右侧露出的细跟端部标定 |
| 前掌 | (408,1332)，鞋底弧线的内部接触参考 | (454,1287)，鞋底弧线的内部接触参考 |
| 鞋尖 | (411,1347)，近侧鞋的正面尖端 | (441,1293)，远侧鞋的斜向尖端 |

画面左近侧腿从开衩上端约 (338,657) 露出一条连续腿面，含大腿银饰、膝、小腿、踝饰和垂饰。前鞋在原图中正面可见，鞋面花饰与脚背线条随脚部独立保存。画面右后腿的大腿与膝整段位于礼服后，可见部分主要为 x≈445–500、y≈1180–1266 的后踝肤色与独立斜向高跟鞋。两处鞋尖的投影高度不同，静止参考使用原画各侧的投影。支撑面与透视参考需要区分，正式 Detailed 的地面 y=1360 只适用于旧的绑定。 [试验锚点](../../apps/desktop/src/renderer/src/utils/white-dragon-full-body-poses.ts#L32) · [正式地面定义](../../apps/desktop/src/renderer/src/utils/white-dragon-puppet-motion.ts#L123)

## 现有素材与连接

| 来源 | 实际检查结果 | 本轮用途 |
| --- | --- | --- |
| 白龙原画 | 近侧皮肤、饰件和近侧鞋各有可见边界。远侧鞋为单独的侧向轮廓与配色。原图没有可供直接裁出的完整后腿。 | 两侧各自裁片。以原画既有纹理和线条标定开衩边缘与鞋口。 |
| V2 walk 层图集 | [195,1033,104,494] 是侧向直腿。 [685,522,145,490] 是带弯膝、侧向细跟的独立参考裁片，两者都保留完整鞋跟。 | Detailed 的现有左右腿使用前一裁片，另一侧只翻 UV。旧 Manifest 声明后一裁片，所用走路层也仍引用直腿。两张都与原画近侧正面鞋透视不同。弯腿裁片只供膝后转折和足尖倾角参考。 [原图与旧腿对照](legacy-leg-reference.png) |
| V2 turn/fold 层图集 | turn 正面到背面为完整视角图。fold 为胸腰与两臂姿态图，不提供原画左右腿分件。 | 保留旧路径，可作服装轮廓参考。 |
| V3 手臂 | 上下两个整臂裁片和独立袖面，使用旧肩线及截断轮廓。 | 比较肩、肘和袖口的联动问题。 |
| V4 礼服、长发、胸衣 | 衣服有前裙、后裙与两侧飘片。胸衣原图集含独立胸肩轮廓。Detailed 的皮肤、腿和鞋仍由 V2 供给。 | 审计原有深度关系，保留正式图集。 |
| AGG‑V1A.2 分层 | 原画肩、手、腕饰与袖等有独占分件。P0/P7 可逐像素复原，抬臂与抱臂仍暴露肩腋缺口或衣片翻折。 | 保留分层与肩腋补绘需求，用作上半身基线。 [A.2 评审](../white-dragon-arm-torso-v1a/AGG_V1A2_REVIEW.md) |
| AGG‑V1A.3 局部试样 | 原画肩胸连成同一视觉基底，腕/前臂区域用连续网格限制在局部。 | 对照分件前臂的小幅变形。高位抬臂和双臂抱胸仍需独立姿态素材验收。 [局部网格](../../apps/desktop/src/renderer/src/utils/white-dragon-full-body-upper.ts#L5) |

正式画布帧循环仍沿用 pelvis → 左右大腿 → 小腿 → 足的骨骼命名、两骨 IK、原生行走路线及支撑锁定。正式绑定对腿部图集按分段距离赋予权重，在膝和足部附近插入地标并归一化。左右镜像来自 UV 层，所以求解独立与素材独立是不同验收项。旧蒙皮和地面行为不受独立试验的坐标重新标定影响。 [旧腿纹理与翻转](../../apps/desktop/src/renderer/src/utils/white-dragon-puppet.ts#L135) · [膝踝权重](../../apps/desktop/src/renderer/src/utils/white-dragon-puppet.ts#L102) · [旧图集配置](../../apps/desktop/src/renderer/src/utils/white-dragon-choreography-manifest.ts#L29) · [现有 IK](../../apps/desktop/src/renderer/src/utils/white-dragon-articulation.ts#L49)

## 素材关系与遮挡

~~~mermaid
flowchart LR
  O["原画 906 × 1400"] --> C["Puppet 裁切 903 × 1379"]
  C --> B["原画其余区域"]
  C --> L["独占裁片 · 左右皮肤 / 鞋 / 饰件"]
  C --> S["独占裁片 · 后裙 / 开衩前缘 / 外飘片"]
  B --> N["F0 / F10 · 精确分件重组"]
  L --> N
  S --> N
  B --> P["活动合成 · 原画前裙压住隐藏皮肤"]
  L --> P
  S --> P
  H["近侧/远侧隐藏皮肤与裙里"] --> P
  I["既有两骨 IK · 试验高跟鞋控制点"] --> P
  P --> R["后裙 → 远腿 → 近腿 → 前裙与外飘片"]
~~~

十个原画遮罩分别给后裙、开衩、左右外飘片、左右皮肤、左右鞋、近侧大腿银饰和近侧踝饰。每个可见 RGBA 像素只交给一个所有者。静止对照可从原画底层及裁片重组。活动预览才使用两条独立的隐藏皮肤和一块开衩后裙里。隐藏补绘限定在被裙覆盖的位置或活动时让出的原有腿面。鞋花保留在各自鞋层，近侧长垂饰按腿部权重跟随。 [遮罩与素材组装](../../apps/desktop/src/renderer/src/utils/white-dragon-full-body-assets.ts)

试验绘制顺序从后向前是原画后裙、隐藏裙里、远侧腿和鞋、近侧腿和鞋、原画前裙与未动区域、开衩前缘与外飘片。近远侧切换按指定姿态处理。开衩与原画前裙保持接续。超过可见皮肤范围的后腿、髋、膝后与裙里是样稿，需要人工比较其遮挡与原画的真实接续。 [独立合成](../../apps/desktop/src/renderer/src/utils/white-dragon-full-body-preview.ts)

## 参考图的结构用途

- 解剖轴参考用于分清髋至膝、膝至踝以及鞋内足部关节，试验实际长度从白龙参考点标定。 [OpenStax 下肢骨骼](https://openstax.org/books/anatomy-and-physiology-2e/pages/8-4-bones-of-the-lower-limb)
- Contact、Down、Passing、Up 步态照片用于后续接触和支撑检查。高跟鞋采用鞋跟、前掌、鞋尖各自的参考点，按白龙原图鞋型与投影检查。
- 长礼服参考用于检查开衩、内衬、近腿和远腿遮挡。所有可见礼服边缘、人物比例、腿部饰件与鞋的像素均来自白龙原画。
- 膝部需要内部顶点、三角形方向检查以及针对实际动作范围的权重测试。试验把膝、踝附近的拓扑和鞋的刚性变换分别验收。 [Godot 内部网格](https://docs.godotengine.org/en/stable/tutorials/animation/2d_skeletons.html#internal-vertices) · [Spine 网格权重](https://en.esotericsoftware.com/spine-weights#Testing-weights)

本审计只说明来源、可见性、绑定和后续验证边界。静止像素差、活动姿态的透明缺口、三角形翻面、高跟鞋接触与衣边连续性，以同尺寸实际渲染和评审数据为准。
