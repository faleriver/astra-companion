# Astra 母版审核

[候选对照](MASTER_REVIEW.html) · [原始分层读回记录](SOURCE_AUDIT.json) · [角色身份规范](IDENTITY_LOCK.json)

## 输入核验

原画 906×1400，PNG RGBA。原始 SHA-256 为 `3fe241d03899653c8071b9178d3ddd268163548b772fd5865bce8e5afe436c28`，与施工令和本机 R12 原画一致。原画的 Alpha 全为 255，白底和顶边已在像素中。原始 ZIP 的 CRC 已验证，原画及图层文件按原字节保存。

| 文件 | 实际读回 |
| --- | --- |
| Astra-Figure2-source.psd | 903×1379。42 个可解码像素层，分属 3 个图层组。含完整原姿合成、手、部分袖片、腿脚及上下半身补画。 |
| A00_source_visible_parts.psd | 906×1400。18 个可解码像素层。含手、腕饰、前臂、肩臂、飘袖片段及原姿上下文。 |
| figure2-upper-body.ora | 630×630。3 个实际像素层，每个 PNG 和合成预览均已解码。固定躯干、翼尾和服饰同处一层。 |

面部、身体、礼服、翼尾的引用文件记录了可复用的可见素材及缺口。正面 A-Pose 的遮挡层、露出面和翼根还需制作与读回，尤其是袖下肩腋、背侧翼根和尾根。生成候选本身是平面 PNG。

## 审核建议

| 母版 | 候选 | 状态 | 观察 |
| --- | --- | --- | --- |
| MASTER-00 | A | REWORK | 正面站姿成立。双脚较近，手部偏垂，翼尖外有低 Alpha 色点。 |
| MASTER-00 | B | REWORK | 两手展开易于检查。胸衣与腰饰有重绘，翼、袖、手之间仍有底边残留。 |
| MASTER-00 | C | REWORK | 全身齐全。手指内侧不易辨读，翼尾较贴边，边缘色点较多。 |
| MASTER-00 | D | REWORK | D 继承 B 的正面方向，留白与双掌可读性最好。暗底查看仍有手间和翼尖弱色点。脸、胸前纹样、两脚接地和隐藏肩腋需确认。 |
| MASTER-00 | D2 | REWORK | 保留 D 构图，重配领口和胸衣纹样。Alpha 1–31 的像素增至 62,288，手与翼下仍有薄边。 |
| MASTER-00 | D3 | REWORK | 保留 D 构图，尝试清理透明缝隙。Alpha 1–31 的像素为 51,654，仍高于 D 的 51,005。裙褶和轮廓线偏硬。 |
| MASTER-00 | D4 | 已选视觉参考 | 以 D 原像素本地重做透明边。原始 RGB 和 Alpha≥128 主轮廓逐点相同。隐藏结构待核验。 |
| MASTER-00 | D5 | UNKNOWN | 以 D4 作正面编辑并参考 A。胸绣线更硬，鞋尖外缘有轻微重复灰线，作为返修对照。 |
| MASTER-01 | A | 已选待机参考 | 透明图来自随附 PSD 合成层。位移配准后，739,621 个完全不透明像素与正式原画对应 RGB 逐点相同。局部浅边、角尖和共用画布内落位待复核。 |
| MASTER-01 | B | REJECT | 两手原姿方向可辨。近看有脸、发束、胸衣和腰饰重绘，裙摆贴右边。 |
| MASTER-01 | C | REJECT | 原姿方向可辨。脸、手指间隙及发束、礼服纹样有重绘。 |

用户回复「选效果最好的」，将母版选择交给执行方。核对全身和 1:1 局部后，选用 D4 正面结构参考和 A 原始不对称待机参考。D4 的胸前交叉绣线更接近原画的细线，鞋尖和翼尖外缘较干净。正面脸保留紫瞳，眼睑较原画倾头表现更平，下颌更对称。双手各可追踪五指，肩臂的可见轮廓连续。D4 的三层 ORA 含原图、清边合成及可独立编辑的灰度遮罩。袖下肩腋、背侧翼根、尾根和裙下隐藏面仍需补画并读回。注册 PNG 的批准与 SHA-256 已登记。[选用记录](APPROVAL.json) · [局部对照](MASTER_00/candidates/D5/matte-detail-comparison.jpg) · [D4 制作图](MASTER_00/candidates/D4/registered.png) · [D4 遮罩 ORA](MASTER_00/candidates/D4/matte-editable.ora)

原姿 A 已放入 2048×3072 画布。可见人物外缘最小余量为 246 px（Alpha≥128），保留同一图二姿态和脚位关系。注册版 ORA 逐层读回 43 层，原姿合成预览加随附 PSD 的 42 个可编辑像素层。编辑时可展开隐藏的源图层组，原 Photoshop 文件也随包保存。[注册图](MASTER_01/candidates/A/registered.png) · [可编辑源](MASTER_01/candidates/A/registered.ora) · [读回记录](MASTER_01/candidates/A/registration.json)

前一轮内置图像工具生成八张候选，A（MASTER-01）为 PSD 无损提取。生成模型 ID 未从内置工具返回。本轮 D4 由本机遮罩清理产生。原始提示词、输入参考、时间、文件哈希、返修关系和审核意见见各候选目录以及 [候选记录](CANDIDATES.json)。

已配准并实际读回袖下肩腋、左右翼根和尾根及局部裙衬的补绘 ORA。查看真实透明画片的对位关系与仍待核实的隐藏结构。[袖下肩腋](MASTER_00/structure-candidates/shoulders/STRUCTURE_REVIEW.json) · [左右翼根](MASTER_00/structure-candidates/wing-roots/STRUCTURE_REVIEW.json) · [尾根与裙衬](MASTER_00/structure-candidates/tail-root/STRUCTURE_REVIEW.json)
