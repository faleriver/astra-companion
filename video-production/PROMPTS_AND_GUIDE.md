# Astra（白龙娘）视频生成全套资产与制作指南

本目录已为您准备好生成 **Astra 开机动画** 与 **桌面宠物透明动作视频** 所需的全部对齐垫图、分镜 Prompt 以及一键绿幕转透明 WebM 后期脚本。

---

## 1. 目录结构与三步出片流程

```text
video-production/
├── PROMPTS_AND_GUIDE.md             # 本制作指南与可直接复制的 Prompt 配方
├── convert_greenscreen_to_webm.sh   # 一键绿幕 MP4 -> 透明 VP9 WebM 转换脚本（支持 Ping-Pong 往返）
├── plates/
│   ├── master_idle_transparent.png  # 白龙娘标准立绘无白边透明母版
│   ├── boot-16x9/                   # 【16:9 暗夜星空开机动画垫图，已做像素级身高对齐】
│   │   ├── boot_start_glow_lineart.png  # 开机首帧：发光银紫星辉线稿
│   │   ├── boot_climax_wing_dance.png   # 可选高潮帧：暗夜展翼轻舞
│   │   └── boot_end_dark_idle.png       # 开机尾帧/待机帧：暗夜完整立绘
│   └── action-9x16-green/           # 【9:16 / 4:3 绿幕动作垫图（#00B140），全部已像素级等高+脚底对齐】
│       ├── 01_idle_front.png        # 标准正面待机（所有动作的统一起点/终点）
│       ├── 02_heart.png             # 双手比心
│       ├── 03_bow.png               # 优雅俯身问候礼
│       ├── 04_wing_dance.png        # 展翼轻舞
│       ├── 05_side_smile.png        # 侧身回眸微笑
│       ├── 06_look_back.png         # 优雅回头看镜头
│       └── 07_sit_floor.png         # 坐姿休息待机（4:3 画幅）
├── raw/                             # 你从 AI 平台下载的原始 MP4 放到这里
└── webm/                            # 转换后的透明 VP9 WebM 与棋盘格透明预览图会自动输出到这里
```

### 建议先做的「3 条 MVP 首发试产」
第一次生成建议**先只做这 3 条**，跑通「生成 → 放进 `raw/` → 转透明 WebM → 看预览图」全链路后再批量生成其余 6 条，最省积分：
1. `raw/boot_intro.mp4`（16:9 开机线稿苏醒大片）
2. `raw/idle_loop.mp4`（9:16 桌宠默认待机循环）
3. `raw/action_heart.mp4`（9:16 首尾帧比心 + `--pingpong` 往返测试）

### 一键后期转换步骤
把平台下载的视频按本指南的**目标文件名**放进 `video-production/raw/` 后，在终端执行：

```bash
cd /home/s/Projects/astra-companion/video-production

# 1. 批量转换无缝闭环视频（自动跳过 boot_*.mp4，不破坏暗夜开机大片）
./convert_greenscreen_to_webm.sh raw/idle_loop.mp4 raw/action_shy_kiss.mp4 raw/action_sit_loop.mp4

# 2. 半程首尾帧动作转「去程 + 停顿展示 + 丝滑倒放回待机」透明 WebM
./convert_greenscreen_to_webm.sh raw/action_heart.mp4 --pingpong --hold 0.5
./convert_greenscreen_to_webm.sh raw/action_bow.mp4 --pingpong --hold 0.4
./convert_greenscreen_to_webm.sh raw/action_wing_dance.mp4 --pingpong --hold 0.4
./convert_greenscreen_to_webm.sh raw/action_side_turn.mp4 --pingpong --hold 0.5
```

每次转换都会在 `webm/` 里同时生成 `<名称>.webm` 和 `<名称>_preview.png`（棋盘格背景抽帧图），直接点开 `_preview.png` 即可一眼确认**无绿边、无白裙穿孔、发丝干净**。

---

## 2. 推荐 AI 视频平台与参数设置

| 视频类型 | 首选平台 | 画幅 / 分辨率 | 时长 | 关键设置 |
| --- | --- | --- | --- | --- |
| **开机动画 (`boot_*`)** | 即梦 Seedance / 可灵 Kling / Gemini Veo / Vidu | `16:9` · 1080p | `5s` 或 `8s` | 开启**首尾帧模式**；允许极轻微推近光晕感，但保持角色居中稳定 |
| **桌宠绿幕动作 (`idle_*`, `action_*`)** | **可灵 Kling（首尾帧）** / **即梦 Seedance（首尾帧）** / **Vidu Q1/Q2（首尾帧）** | `9:16` · 1080p（坐姿用 `4:3`） | `5s` | 必须**关闭运镜 / 固定机位**；若有动作幅度滑块选 `中等偏柔和 (0.4~0.55)`；**关闭背景音乐/音效** |

> **为什么全部绿幕垫图都已提前等高+脚底对齐？**
> 6 张 9:16 竖屏垫图（`01`～`06`）已按角色真实站立高度精准统一到 `1240px`（鞠躬自然微低至 `1202px`）、脚底统一锚定在 `y=1750`，3 张 16:9 开机垫图统一为 `900px` 居中对齐。这样在「首帧 → 尾帧」插值时，模型**完全不会出现镜头忽远忽近的缩放穿帮**。

---

## 3. Astra 角色一致性锚定词（防崩坏参考）

以下特征已融入每条 Prompt 中；如你后期自定义新动作，可直接复用：

- **中文锚定**：`细腻清晰的日系二次元插画风格，银白色长卷发带头顶小呆毛，两只珍珠白色弧形龙角，尖耳，左侧佩戴银白中国结流苏发饰，淡紫罗兰色眼眸，身穿中式幻想风高领露肩白色轻纱绣纹长裙、飘逸大水袖与银色中国结流苏腰饰，背后一对半透明珍珠白龙翼与粗壮白鳞龙尾，保持角色五官、服装纹饰与二次元平涂赛璐璐质感完全一致。`
- **English Anchor**: `Crisp 2D anime illustration style, silver-white long wavy hair with a small ahoge, two curved pearl-white segmented dragon horns, pointed elf ears, silver Chinese-knot hairpin with tassel on her left, soft pale lilac-violet eyes, sleeveless high-collar white silk Chinese-fantasy gown with silver embroidery, billowing detached chiffon sleeves and silver knot tassels, translucent pearl-white dragon wings and thick white-scaled dragon tail, strict character and art-style consistency.`

### 通用负向提示词（若平台提供 Negative Prompt 框，所有绿幕动作统一粘贴）

```text
3D, realistic, photorealistic, live action, camera movement, zoom, pan, tilt, shake, floor shadow, drop shadow, cast shadow, reflection, gradient background, lighting flicker, background color change, glowing particles on green screen, extra horns, extra wings, extra fingers, deformed hands, blurry lineart, watermark, text, logo
```

---

## 4. 全套 9 条视频分镜与 Prompt 配方

---

### 模块 A：开机动画（16:9 暗夜星空底，直接保留 MP4，无需抠绿幕）

#### 01. 开机觉醒大片 `raw/boot_intro.mp4`
- **画幅 / 时长**：`16:9` · 推荐 `8s`（若平台仅支持 `5s` 也可直接用）
- **模式**：首尾帧图生视频
- **首帧垫图**：`plates/boot-16x9/boot_start_glow_lineart.png`
- **尾帧垫图**：`plates/boot-16x9/boot_end_dark_idle.png`
- **后期处理**：无需抠绿幕，直接作为开机启动视频使用

**中文 Prompt（直接复制）：**
> 固定居中构图，电影级二次元开机觉醒动画。画面从深邃暗夜中散发银紫色星辉的精致发光线稿开始，细碎的银白与淡紫色星尘光粒沿线稿缓缓流动并点亮全身；随后柔和的珍珠白与淡紫罗兰色彩从心口与发梢如月华般平滑晕染、逐步为白龙娘完整上色呈现细腻的二次元插画质感；在她完全实体化的瞬间，淡紫色眼眸温柔睁开并轻眨，背后珍珠白龙翼与宽大白纱水袖随微风轻盈舒展后优雅垂落，长发与裙摆泛起淡淡星光，最终平稳定格在温柔微笑注视镜头的完整站姿。背景保持深邃暗夜蓝黑与柔和靛蓝微光氛围，画质锐利流畅，绝不变形不转写实。

**English Prompt（直接复制）：**
> Locked centered composition, cinematic 2D anime startup awakening animation. Begins from the luminous silver-lavender glowing wireframe lineart of the white dragon girl against a deep midnight obsidian background; delicate silver and pale violet stardust particles flow along the glowing contours as soft pearl-white and pastel lilac colors bloom smoothly outward from her heart and hair, seamlessly painting her into crisp, radiant 2D anime illustration form. As she fully materializes, her pale lilac-violet eyes open gently and blink, her pearl-white dragon wings and billowing white chiffon sleeves lift gracefully in a gentle astral breeze before settling calmly into her poised front-facing idle stance with a serene smile. Deep midnight blue-black backdrop with subtle indigo halo glow, ultra-clean 2D anime aesthetic, zero realism, no camera shake.

> **进阶玩法（10 秒两段式电影高潮版）**：如果你想开机动画更震撼，可以用两段 5s 拼接：
> - 第一段：首帧 `boot_start_glow_lineart.png` → 尾帧 `boot_climax_wing_dance.png`（线稿上色觉醒并盛大展翼）
> - 第二段：首帧 `boot_climax_wing_dance.png` → 尾帧 `boot_end_dark_idle.png`（展翼星辉轻散，优雅收翼回归标准站姿）

---

#### 02. 开机后无缝待机循环 `raw/boot_loop.mp4`
- **画幅 / 时长**：`16:9` · `5s`
- **模式**：首尾帧图生视频（**首帧与尾帧上传同一张图**，确保无缝循环）
- **首帧垫图**：`plates/boot-16x9/boot_end_dark_idle.png`
- **尾帧垫图**：`plates/boot-16x9/boot_end_dark_idle.png`
- **后期处理**：无需抠绿幕，直接循环播放

**中文 Prompt（直接复制）：**
> 固定镜头，无缝循环的二次元待机动画。深邃暗夜靛蓝微光背景下，白龙娘保持优雅的正面站姿，胸口随缓慢平稳的呼吸轻微起伏，淡紫罗兰色眼眸自然轻眨一次并保持温柔凝视；银白色长卷发、白色大水袖与轻纱裙摆在微不可察的夜风中柔和飘拂，背后珍珠白龙翼微微舒张轻颤，白鳞龙尾缓缓轻微摆动，背景中偶有极细微的淡银色星尘光点缓缓上升。镜头完全静止，动作克制柔美，首尾帧自然衔接无跳帧，严格保持原始二次元插画线稿与色彩。

**English Prompt（直接复制）：**
> Static locked camera, seamless looping 2D anime idle animation. Against a deep midnight dark-indigo glowing backdrop, the white dragon girl maintains her graceful front-facing standing pose with gentle rhythmic breathing, one natural soft blink of her pale lilac eyes, and a calm serene gaze. Her silver-white wavy hair, flowing white chiffon sleeves, and sheer gown hem sway delicately in a subtle night breeze while her pearl-white dragon wings subtly flutter and her white scaled tail sways slowly behind her. Faint silver stardust motes drift upward softly in the dark background. Completely stationary camera, subtle refined motion, seamless start-to-end loop, strict 2D anime illustration fidelity.

---

### 模块 B：桌宠透明动作库（绿幕 `#00B140` → 一键转透明 VP9 WebM）

> **所有绿幕动作统一铁律**：保持背景为纯平均匀的摄影棚绿幕（`#00B140`），**绝不加地面投影、绝不加发光粒子特效、绝不移动镜头**。

---

#### 03. 核心标准待机循环 `raw/idle_loop.mp4`（必做 MVP）
- **画幅 / 时长**：`9:16` · `5s`
- **模式**：首尾帧（**首帧 = 尾帧**）
- **首帧垫图**：`plates/action-9x16-green/01_idle_front.png`
- **尾帧垫图**：`plates/action-9x16-green/01_idle_front.png`
- **后期命令**：`./convert_greenscreen_to_webm.sh raw/idle_loop.mp4`

**中文 Prompt（直接复制）：**
> 完全固定机位，纯平均匀无阴影的摄影棚绿幕背景（#00B140），无缝循环的二次元立绘待机动画。画面中的白龙娘保持双脚稳立与原始正面站姿，胸口随自然呼吸轻微起伏，头部极轻微温柔微倾，淡紫罗兰色眼眸自然轻眨一次、神情温和亲切；银白色长卷发发梢、垂落的白色大水袖和裙摆边缘随柔和微风轻盈飘动，背后一对珍珠白龙翼轻轻微微扇动呼吸，白色龙尾在身后缓慢舒缓地轻摆，最后平稳回到初始姿态。严格保持原始2D二次元插画线稿、龙角与中国结饰品不变形；背景绿幕绝对纯色均匀，严禁出现任何地面阴影、反光、渐变或镜头缩放移动。

**English Prompt（直接复制）：**
> Completely static locked camera, flat uniform studio chroma-key green screen background (#00B140), seamless looping 2D anime sprite idle animation. The white dragon girl stands planted in her original front-facing pose with gentle natural breathing, a very subtle relaxed head sway, and one soft natural blink of her pale lilac eyes with a warm gentle expression. Tips of her silver-white wavy hair, draped white chiffon sleeves, and gown hem drift lightly in a soft breeze; her pearl-white dragon wings subtly lift and relax, and her white dragon tail sways slowly behind her before returning smoothly to the exact starting stance. Preserve exact 2D anime lineart, two white horns, and silver Chinese-knot ornaments. Pure solid flat green background with zero floor shadow, zero gradient, zero particles, zero camera zoom or pan.

---

#### 04. 互动动作：双手比心 `raw/action_heart.mp4`（必做 MVP）
- **画幅 / 时长**：`9:16` · `5s`
- **推荐模式（方案 A · 最稳零崩坏）**：首帧 `plates/action-9x16-green/01_idle_front.png` → 尾帧 `plates/action-9x16-green/02_heart.png`
- **后期命令（方案 A）**：`./convert_greenscreen_to_webm.sh raw/action_heart.mp4 --pingpong --hold 0.5`
  （自动拼成「站立 → 举手比心 → 定格甜笑 0.5 秒 → 丝滑放下回归站立」的完美闭环，不浪费生成时长！）

**中文 Prompt（方案 A · 首帧待机 → 尾帧比心，直接复制）：**
> 完全固定机位，纯平均匀无阴影的摄影棚绿幕背景（#00B140），细腻流畅的2D二次元角色互动动画。白龙娘双脚稳立原地不动，从初始温柔站姿开始，眉眼弯起露出开心甜美的浅笑，双臂优雅轻盈地抬至胸前，白皙修长的双手手指精准自然地合拢比出一个完整清晰的小爱心贴在胸口；抬手过程中飘逸的白色大水袖随手臂顺滑垂落摆动，银白长发与背后珍珠白龙翼欢快地微微轻颤，白鳞龙尾在身后轻轻摆动。手指结构清晰自然不粘连，严格保持原始2D二次元插画风格、两只白龙角与银色中国结饰品完全一致；绿幕背景绝对纯平无渐变、无任何投影与光效、镜头完全静止不缩放。

**English Prompt（方案 A · First=Idle -> Last=Heart，直接复制）：**
> Completely static locked camera, flat uniform studio chroma-key green screen background (#00B140), smooth crisp 2D anime character emote animation. Keeping her feet firmly planted in place, the white dragon girl transitions gracefully from her calm idle pose into a sweet happy smile, gently raising both hands to her chest and joining her slender fingers cleanly to form a clear heart shape in front of her chest. Her billowing white chiffon sleeves drape and sway naturally with her arms, her silver-white hair and pearl-white dragon wings flutter happily, and her white tail gently curls behind her. Clean anatomical hands with five fingers each, exact 2D anime illustration lineart and silver knot details preserved. Pure solid flat green screen, zero floor shadow, zero glowing hearts or sparkles, completely stationary camera.

> **可选方案 B（单段全闭环，无需 `--pingpong`）**：若想让放下手的动作不是倒放，可将首帧与尾帧都设为 `01_idle_front.png`，在上面 Prompt 末尾追加一句：`保持比心甜笑片刻后，双臂再轻柔优雅地缓缓放下，平稳回到初始正面待机站姿。` 后期直接执行 `./convert_greenscreen_to_webm.sh raw/action_heart.mp4`。

---

#### 05. 互动动作：优雅俯身问候礼 `raw/action_bow.mp4`
- **画幅 / 时长**：`9:16` · `5s`
- **模式**：首帧 `plates/action-9x16-green/01_idle_front.png` → 尾帧 `plates/action-9x16-green/03_bow.png`
- **后期命令**：`./convert_greenscreen_to_webm.sh raw/action_bow.mp4 --pingpong --hold 0.4`

**中文 Prompt（直接复制）：**
> 完全固定机位，纯平均匀无阴影的摄影棚绿幕背景（#00B140），优雅端庄的2D二次元问候动画。白龙娘双脚稳立，先温柔浅笑并轻轻垂下淡紫色眼眸，右手优雅轻抚于锁骨胸前，左手自然舒展向身侧下方微抬，上身随之舒缓而富有仪式感地向前优雅俯身行问候礼；俯身时银白色长卷发顺着肩头柔和垂滑，宽大白纱水袖与长裙褶皱流畅垂坠，背后一对珍珠白龙翼同步微微向前收拢护持，龙尾安稳轻摆。动作柔美丝滑富有贵族仙气，严格保持原始2D二次元插画画风与服装饰品完整一致；绿幕背景纯平无投影、无渐暗、无镜头移动。

**English Prompt（直接复制）：**
> Completely static locked camera, flat uniform studio chroma-key green screen background (#00B140), graceful 2D anime greeting bow animation. Standing planted, the white dragon girl softens her expression into a gentle respectful smile, lowers her pale lilac eyes gracefully, places her right hand delicately over her upper chest, extends her left hand poised to the side, and inclines her upper body forward into an elegant courteous bow. Her silver-white wavy hair cascades smoothly over her shoulders, her flowing white chiffon sleeves and layered gown folds drape naturally, and her pearl-white dragon wings gently fold slightly forward in harmony. Fluid refined 2D anime motion preserving exact lineart, white horns, and silver knot ornaments. Pure flat uniform green screen, zero floor shadow, zero camera zoom or tilt.

---

#### 06. 互动动作：开心展翼轻舞 `raw/action_wing_dance.mp4`
- **画幅 / 时长**：`9:16` · `5s`
- **模式**：首帧 `plates/action-9x16-green/01_idle_front.png` → 尾帧 `plates/action-9x16-green/04_wing_dance.png`
- **后期命令**：`./convert_greenscreen_to_webm.sh raw/action_wing_dance.mp4 --pingpong --hold 0.4`

**中文 Prompt（直接复制）：**
> 完全固定机位，纯平均匀无阴影的摄影棚绿幕背景（#00B140），灵动华丽的2D二次元欢喜展翼动画。白龙娘眉眼含笑神采轻扬，双脚轻稳站立，背后一对半透明珍珠白龙翼舒缓而充满美感地向两侧舒展扬起；同时左手优雅舒展轻扬，右侧宽大白色轻纱水袖顺着微风与姿态大幅度轻盈飞舞飘扬，银白色长卷发如丝绸般随风散开飘动，白鳞龙尾欢快地微微上翘摇摆，裙摆轻拂生姿。整个动作轻盈仙逸、流畅自然，严格保留原始2D二次元插画线稿与每一处银色中国结流苏细节；背景绿幕绝对纯色均匀无投影，严禁任何粒子特效，镜头纹丝不动。

**English Prompt（直接复制）：**
> Completely static locked camera, flat uniform studio chroma-key green screen background (#00B140), graceful joyful 2D anime wing-spread dance animation. With a bright delighted smile, the white dragon girl keeps her feet gracefully planted as her translucent pearl-white dragon wings unfurl smoothly and majestically outward to both sides. Her left arm extends gracefully while her wide draped white chiffon sleeves billow dramatically as if lifted by a gentle breeze, her long silver-white wavy hair flows airily outward, and her white scaled dragon tail lifts slightly with cheerful energy. Fluid ethereal 2D anime animation maintaining strict character, white horn, and silver Chinese-knot consistency. Solid flat studio green screen, zero shadows, zero sparkles, completely locked camera.

---

#### 07. 互动动作：娇羞眨眼甜笑 / 轻掩飞吻 `raw/action_shy_kiss.mp4`
- **画幅 / 时长**：`9:16` · `5s`
- **模式**：首尾帧（**首帧 = 尾帧**，单段完整闭环）
- **首帧垫图**：`plates/action-9x16-green/01_idle_front.png`
- **尾帧垫图**：`plates/action-9x16-green/01_idle_front.png`
- **后期命令**：`./convert_greenscreen_to_webm.sh raw/action_shy_kiss.mp4`

**中文 Prompt（直接复制）：**
> 完全固定机位，纯平均匀无阴影的摄影棚绿幕背景（#00B140），可爱娇羞的2D二次元微表情互动动画。白龙娘保持原地站立，双颊渐渐浮现一抹细腻柔和的浅粉红晕，头部向一侧微微俏皮歪斜，右手手指轻柔抬起至下颌唇畔、宽大白纱水袖顺势轻掩半边甜美笑颜，随后俏皮地向镜头眨动一只淡紫色眼睛（wink）露出害羞又宠溺的笑容；背后一对珍珠白龙翼因害羞轻轻羞怯地向内微颤收拢一下，银白发梢与龙尾轻晃，随后右手缓缓放下、红晕渐淡，平稳回到初始温柔正面站姿。手部清晰自然，严格维持原2D插画画风与细节；绿幕纯平无投影无特效，镜头完全静止。

**English Prompt（直接复制）：**
> Completely static locked camera, flat uniform studio chroma-key green screen background (#00B140), cute shy 2D anime emote animation. Standing in place, the white dragon girl develops a soft delicate pink blush across her cheeks, tilts her head playfully to one side, and gently raises her right hand near her lips so her flowing white chiffon sleeve partly frames her sweet shy smile; she gives a charming playful wink with one pale lilac eye while her pearl-white dragon wings give a tiny bashful flutter inward and her white tail wags gently. After holding the endearing expression briefly, she lowers her hand gracefully as the blush fades, returning smoothly to her exact starting front idle pose. Clean hand anatomy, strict 2D anime style, flat uniform green screen, zero floor shadow, zero floating hearts, completely stationary camera.

---

#### 08. 互动动作：轻转身侧眸微笑 / 优雅回眸 `raw/action_side_turn.mp4`
- **画幅 / 时长**：`9:16` · `5s`
- **模式**：首尾帧（以下两个尾帧任选其一，或两条都生成！）
  - **版本 8A（优雅侧身微笑）**：首帧 `plates/action-9x16-green/01_idle_front.png` → 尾帧 `plates/action-9x16-green/05_side_smile.png`
  - **版本 8B（背侧回眸一瞥）**：首帧 `plates/action-9x16-green/01_idle_front.png` → 尾帧 `plates/action-9x16-green/06_look_back.png`
- **后期命令**：`./convert_greenscreen_to_webm.sh raw/action_side_turn.mp4 --pingpong --hold 0.5`

**中文 Prompt（8A 侧身微笑 / 8B 优雅回眸通用，直接复制）：**
> 完全固定机位，纯平均匀无阴影的摄影棚绿幕背景（#00B140），优雅灵动的2D二次元转身回眸动画。白龙娘在原地顺滑优雅地轻转身体展现修长身姿，随着转身动作，银白色长卷发、垂坠的白色大水袖与高开叉白色轻纱裙摆划出柔美流畅的弧度，背后珍珠白龙翼与粗壮白鳞龙尾协调随身转动；与此同时她优雅地侧转脸庞回眸看向镜头，淡紫罗兰色眼眸轻眨一次，唇角扬起温柔从容的浅笑。转身连贯自然不穿模，严格保持原始2D插画线稿、两只白龙角与银色流苏纹饰高度一致；绿幕背景绝对纯平均匀无阴影，镜头完全静止不跟随旋转。

**English Prompt（直接复制）：**
> Completely static locked camera, flat uniform studio chroma-key green screen background (#00B140), fluid elegant 2D anime turn-and-glance animation. The white dragon girl gracefully pivots her body in place into a poised three-quarter side profile; as she turns smoothly, her long silver-white wavy hair, flowing white chiffon sleeves, and slit white gown sweep in a soft silk arc while her pearl-white dragon wings and thick white scaled dragon tail follow naturally without clipping. Keeping her gaze engaged, she glances gracefully over her shoulder back at the camera, blinking softly with her pale lilac eyes and offering a serene poised smile. Strict 2D anime illustration fidelity, exact white horns and silver knot accessories, completely flat solid green background, zero shadows, zero camera movement.

---

#### 09. 休息模式：优雅坐地待机循环 `raw/action_sit_loop.mp4`
- **画幅 / 时长**：`4:3` · `5s`（**注意：这条必须选 4:3 画幅，不要选 9:16！**）
- **模式**：首尾帧（**首帧 = 尾帧**）
- **首帧垫图**：`plates/action-9x16-green/07_sit_floor.png`
- **尾帧垫图**：`plates/action-9x16-green/07_sit_floor.png`
- **后期命令**：`./convert_greenscreen_to_webm.sh raw/action_sit_loop.mp4`

**中文 Prompt（直接复制）：**
> 完全固定机位，纯平均匀无阴影的摄影棚绿幕背景（#00B140），安静治愈的2D二次元坐姿无缝循环待机动画。画面中的白龙娘保持优雅惬意的坐姿，肩颈放松、胸口随平静呼吸轻微起伏，淡紫罗兰色眼眸舒缓轻眨一次、带着温柔安宁的微笑望向镜头；银白色长卷发发梢与披垂的白色轻纱裙摆、大水袖边缘随微风轻轻拂动，身后的珍珠白龙翼安然轻颤，盘绕在身侧的粗壮白鳞龙尾尾尖悠闲缓慢地轻柔摆动，随后平稳回归初始画面。严格保持原2D二次元插画风格与服装饰品完整不变形；背景绿幕绝对纯平无任何坐地投影或反光，镜头完全静止。

**English Prompt（直接复制）：**
> Completely static locked camera, flat uniform studio chroma-key green screen background (#00B140), peaceful seamless looping 2D anime seated idle animation. The white dragon girl rests gracefully in her seated pose with calm gentle breathing, one slow serene blink of her pale lilac eyes, and a warm tranquil smile toward the camera. Ends of her silver-white wavy hair, draped white chiffon sleeves, and spread white gown folds sway subtly in a faint breeze; her pearl-white dragon wings rest with tiny gentle flutters while the tip of her coiled white scaled dragon tail sways leisurely and smoothly back to its exact starting position. Strict 2D anime illustration lineart and color consistency, pure flat uniform green screen with zero floor shadow or reflection, completely locked camera.

---

## 5. 避坑铁律与抽卡质检清单

### 绝对不要踩的 5 个坑
1. **绝不用纯白底生成桌宠动作**：Astra 通体都是珍珠白（白发、白角、白裙、白翼、白尾），白底几乎无法抠出干净透明通道；而她全身**零绿色**，用 `#00B140` 绿幕抠图最干净。
2. **绝不开运镜**：无论平台默认多想帮你加「微推镜」「环绕」，做桌宠透明动作时一定要关掉运镜，确保 `Static locked camera`，否则切换动作时人物会在桌面上忽大忽小。
3. **绿幕动作绝不加发光粒子/爱心特效**：半透明光点、发光爱心叠加在绿幕上，抠绿时会变成脏绿块；特效应该以后由前端 Canvas/CSS 叠加，角色视频只做纯洁动作。
4. **不要用超长提示词塞 3 个动作**：5 秒视频里只塞 1 个明确动作，模型手部和衣袖最不容易崩；用「首帧待机 → 尾帧动作 + `--pingpong`」比硬塞「起手+定格+收手」成功率高 3 倍！
5. **保持画幅一致**：竖屏动作全选 `9:16`，坐姿选 `4:3`，开机动画全选 `16:9`，不要让平台自动裁切垫图。

### 抽卡 10 秒快速质检清单
生成完一段视频下载前，快速瞄 4 眼：
- [ ] **双角与发饰**：是不是依然只有 2 只白龙角、左侧银色中国结发饰没乱跑？
- [ ] **手部**：比心/抚胸的手指有没有融成一团或多出手指？
- [ ] **绿幕背景**：背景有没有突然变暗、出现明显大块渐变或脚底黑影？
- [ ] **首尾衔接**：待机循环的最后一帧和第一帧会不会明显跳变？

### 绿幕转 WebM 参数微调速查
`convert_greenscreen_to_webm.sh` 默认已经自动采样每条视频左上角的实际绿色（防止 AI 压缩轻微偏色）并开启去绿边溢色（`despill`）。如果看 `webm/<名称>_preview.png` 时发现细微瑕疵，按下面对症微调即可：

| 预览图现象 | 调整参数示例 |
| --- | --- |
| 角色边缘或发丝缝隙残留一丝绿边 | 调大 `--similarity` 和 `--blend`，例如：`--similarity 0.20 --blend 0.10` |
| 白色纱袖/头发边缘微微泛绿光 | 调大去溢色强度：`--despill 0.75` |
| 边缘略微偏锯齿/不够柔和 | 适当提高 `--blend 0.12` |
| 想保留原始 1080p 不缩放到 720x1280 | 加 `--keep-size`（默认缩到长边 `1280px`，在 Electron 桌宠里足够清晰且极其省 CPU） |
| 觉得动作回弹时峰值停顿太短/太长 | 调整 `--hold 0.3` ~ `--hold 0.8` |
