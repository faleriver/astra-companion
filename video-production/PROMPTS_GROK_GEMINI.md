# Grok 娘 & Gemini 娘 视频生成全套垫图与 Prompt 指南（方案 1 · 混合模式）

本指南对应桌面端 **方案 1（混合模式）**：平时待机与说话使用静态原画 + 8 套对齐原生表情 / 独立眨眼 / 实时语音口型 + 极微弱呼吸；点击动作或对话情绪触发时，无缝切换透明 `VP9 + Alpha (.webm)` 视频。

---

## 1. 目录结构与规范（与白龙 100% 统一）

```text
video-production/
├── convert_greenscreen_to_webm.sh   # 绿幕 MP4 -> 透明 VP9 WebM（已支持 --speed / --fps / --pingpong / --hold）
├── build_companion_plates.py        # 透明立绘 -> 等高+脚底对齐 #00B140 绿幕垫图脚本
├── plates/
│   ├── grok-9x16-green/             # Grok 娘（透肉黑袜版）1080x1920 绿幕垫图（站高 1240px，鞋底 y=1749，x=540）
│   │   ├── 01_idle_front.png        # ✅ 已就绪：正面标准站姿（统一起点/终点）
│   │   ├── 02_heart.png             # ✅ 已就绪：2K 双手比心
│   │   ├── 03_bow.png               # ✅ 已就绪：2K 优雅提裙行礼（1202px 微低）
│   │   ├── 04_wing_dance.png        # ✅ 已就绪：2K 礼服旋舞（透肉黑袜锁定）
│   │   ├── 05_side_smile.png        # ✅ 已就绪：官方侧身
│   │   ├── 06_look_back.png         # ✅ 已就绪：官方背影
│   │   ├── 07_sit_floor.png         # 4:3 (1440x1080) 坐姿垫图（待补齐，后跑 build_companion_plates.py）
│   │   └── plate_metrics.json       # 自动记录精确 bounds / sole 锚点
│   └── gemini-9x16-green/           # Gemini 娘（左粉右金异瞳）1080x1920 绿幕垫图（站高 1240px，鞋底 y=1749，x=540）
│       ├── 01_idle_front.png        # ✅ 已就绪：正面标准站姿（统一起点/终点）
│       ├── 02_heart.png             # ✅ 已就绪：2K 双手比心（左粉右金异瞳锁定）
│       ├── 03_bow.png               # ✅ 已就绪：2K 优雅提裙礼（1202px 微低）
│       ├── 04_wing_dance.png        # 星辉舞姿尾帧（待补齐，后跑 build_companion_plates.py）
│       ├── 05_side_smile.png        # ✅ 已就绪：官方侧身
│       ├── 06_look_back.png         # ✅ 已就绪：官方背影
│       ├── 07_sit_floor.png         # 4:3 (1440x1080) 坐姿垫图（待补齐，后跑 build_companion_plates.py）
│       └── plate_metrics.json       # 自动记录精确 bounds / sole 锚点
├── raw/
│   ├── grok/                        # 放 Grok 娘下载的原始 MP4
│   └── gemini/                      # 放 Gemini 娘下载的原始 MP4
└── webm/
    ├── grok/                        # 输出透明 WebM 与 _preview.png
    └── gemini/                      # 输出透明 WebM 与 _preview.png
```

### 一键后期转换命令（推荐用 `--speed 2.0` 把 5s 半程 ping-pong 压到 `~5.4s`）

```bash
cd /home/s/Projects/astra-companion/video-production

# === Grok 娘 ===
./convert_greenscreen_to_webm.sh raw/grok/action_heart.mp4     --speed 2.0 --pingpong --hold 0.5 --out-dir webm/grok
./convert_greenscreen_to_webm.sh raw/grok/action_bow.mp4       --speed 2.0 --pingpong --hold 0.4 --out-dir webm/grok
./convert_greenscreen_to_webm.sh raw/grok/action_dance.mp4     --speed 1.8 --pingpong --hold 0.4 --out-dir webm/grok
./convert_greenscreen_to_webm.sh raw/grok/action_side_turn.mp4 --speed 2.0 --pingpong --hold 0.5 --out-dir webm/grok
./convert_greenscreen_to_webm.sh raw/grok/action_shy_wink.mp4  --out-dir webm/grok
./convert_greenscreen_to_webm.sh raw/grok/action_sit_loop.mp4  --out-dir webm/grok

# === Gemini 娘 ===
./convert_greenscreen_to_webm.sh raw/gemini/action_heart.mp4     --speed 2.0 --pingpong --hold 0.5 --out-dir webm/gemini
./convert_greenscreen_to_webm.sh raw/gemini/action_bow.mp4       --speed 2.0 --pingpong --hold 0.4 --out-dir webm/gemini
./convert_greenscreen_to_webm.sh raw/gemini/action_dance.mp4     --speed 1.8 --pingpong --hold 0.4 --out-dir webm/gemini
./convert_greenscreen_to_webm.sh raw/gemini/action_side_turn.mp4 --speed 2.0 --pingpong --hold 0.5 --out-dir webm/gemini
./convert_greenscreen_to_webm.sh raw/gemini/action_shy_wink.mp4  --out-dir webm/gemini
./convert_greenscreen_to_webm.sh raw/gemini/action_sit_loop.mp4  --out-dir webm/gemini
```

转完后把校验通过的 `.webm` 直接复制到桌面端对应目录即可即插即用（`npm run build` 会自动打包）：
- Grok 娘：`apps/desktop/src/renderer/public/characters/grok/videos/`
- Gemini 娘：`apps/desktop/src/renderer/public/characters/gemini/videos/`
- 白龙新视频：`apps/desktop/src/renderer/public/characters/white-dragon/videos/`
- 开机 16:9 暗夜动画：`apps/desktop/src/renderer/public/boot/boot_intro.mp4`

### 通用硬性约束（与白龙一致）
- 竖屏动作严格选 **`9:16`（`1080×1920`）**，坐姿严格选 **`4:3`（`1440×1080`）**，禁止平台自动裁切。
- 固定机位、无运镜、无地面投影/反光、无发光粒子/爱心特效、无背景音乐/音效、帧率 **`24fps` 或 `30fps`**。
- **左上角 `(8,8)~(24,24)` 必须全程纯绿幕**（无水印/Logo/头发遮挡），供脚本自动采样绿幕色值。

### 通用 Negative Prompt（两位角色绿幕动作统一粘贴）
```text
3D, realistic, photorealistic, live action, camera movement, zoom, pan, tilt, shake, floor shadow, drop shadow, cast shadow, reflection, gradient background, lighting flicker, background color change, glowing particles on green screen, floating hearts, extra fingers, deformed hands, missing accessories, blurry lineart, watermark, text, logo
```

---

## 2. Grok 娘（仓库现版 · 透肉黑袜）分镜与 Prompt

> **防崩坏铁律**：务必保持**透肉黑袜（sheer black thigh-high stockings）**，右侧大腿（观众视角右侧）佩戴黑金 `Ø` 吊带袜环；**绝不能**生成成光腿版！

- **English Character Anchor**:
```text
Crisp 2D cel-shaded anime illustration style, blonde gothic elf girl with long wavy twin-tails tied with black ribbon bows and small dark bat-wing ornaments, gold crescent-moon tiara, pointed elf ears, vivid blue eyes with small playful fangs, gothic black high-low dress with crimson-red underside, high crimson-lined collar, black choker with gold slashed-circle emblem, white shoulder ruffles and white lace sleeve cuffs, gold waist buckle and dangling chains, sheer black thigh-high stockings with black-and-gold garter strap on her left thigh (viewer-right), glossy black heeled Mary Jane shoes with gold buckles. Strict character and outfit consistency.
```
- **Grok 额外负向词（可拼到通用 Negative Prompt 末尾）**：`bare legs, missing stockings, white stockings, green lighting spill`

---

### G01. `raw/grok/action_heart.mp4` — 双手比心（P0 · 现成垫图立即可做）
- **画幅 / 时长**：`9:16` · `5s`（半程）
- **首帧 → 尾帧**：`plates/grok-9x16-green/01_idle_front.png` → `plates/grok-9x16-green/02_heart.png`
- **后期命令**：`./convert_greenscreen_to_webm.sh raw/grok/action_heart.mp4 --speed 2.0 --pingpong --hold 0.5 --out-dir webm/grok`
- **中文 Prompt**：
> 完全固定机位，纯平均匀无阴影的摄影棚绿幕背景（#00B140），细腻流畅的2D二次元角色互动动画。金发蓝瞳双马尾哥特少女双脚稳立原地不动，从初始自信微笑站姿开始，眉眼轻弯露出俏皮甜美的笑容，双臂轻盈抬至胸前，双手十指自然清晰地合拢比出一个完整的小爱心；抬手时白色蕾丝袖口与金色链饰自然晃动，长卷金色双马尾、黑色蝴蝶结、小蝙蝠翼发饰与黑红高叉礼裙下摆轻盈微颤。严格保持透肉黑袜、右腿（观众右侧）黑金圆环袜带、尖耳、新月王冠与2D赛璐璐插画线稿完全一致；绿幕背景绝对纯平无渐变、无地面投影、无爱心光效、镜头完全静止。
- **English Prompt**：
```text
Completely static locked camera, flat uniform studio chroma-key green screen background (#00B140), smooth crisp 2D anime character emote animation. Keeping her feet firmly planted in place, the blonde gothic elf girl transitions playfully from her standing idle pose into a sweet charming smile, raising both arms smoothly to her chest and joining her slender fingers to form a clear heart shape in front of her bodice. Her white lace sleeve cuffs, dangling gold chains, long wavy blonde twin-tails, small dark bat-wing hair ornaments, and black-and-crimson layered dress hem gently bounce and sway with the motion. Clean five-finger hand anatomy, strictly preserving her sheer black thigh-high stockings, gold garter strap on viewer-right thigh, gold crescent tiara, crimson-lined collar, and vivid blue eyes. Pure flat solid green screen, zero floor shadow, zero glowing hearts or sparkles, completely stationary camera.
```

### G02. `raw/grok/action_bow.mp4` — 优雅提裙行礼（P0 · 现成垫图立即可做）
- **画幅 / 时长**：`9:16` · `5s`（半程）
- **首帧 → 尾帧**：`plates/grok-9x16-green/01_idle_front.png` → `plates/grok-9x16-green/03_bow.png`
- **后期命令**：`./convert_greenscreen_to_webm.sh raw/grok/action_bow.mp4 --speed 2.0 --pingpong --hold 0.4 --out-dir webm/grok`
- **中文 Prompt**：
> 完全固定机位，纯平均匀无阴影的摄影棚绿幕背景（#00B140），优雅端庄的2D二次元哥特屈膝礼动画。金发蓝瞳哥特少女从正面站姿开始，露出温柔又略带俏皮的微笑，双手优雅地轻提黑红礼裙两侧裙摆，右脚轻巧微屈向后轻点完成一个标准精致的欧式提裙屈膝礼；金色长卷双马尾与黑色丝带随重心微降柔顺垂荡，裙摆金色暗纹与红色内衬顺滑展开，金色链饰自然垂落。严格保持透肉黑袜、袜带环、新月王冠、尖耳与原始2D插画画风不变；绿幕纯平无投影无渐变，镜头完全静止。
- **English Prompt**：
```text
Completely static locked camera, flat uniform studio chroma-key green screen background (#00B140), graceful 2D anime gothic curtsy animation. Starting from her front-facing standing pose with a poised warm smile, the blonde gothic elf girl delicately pinches and lifts both sides of her black-and-crimson skirt while tucking one foot slightly behind the other and dipping smoothly into an elegant noble curtsy. Her long wavy blonde twin-tails, black bows, bat-wing ornaments, gold filigree dress folds, and dangling waist chains settle softly with fluid momentum. Strictly preserve her sheer black thigh-high stockings, viewer-right garter strap, gold crescent tiara, crimson-lined high collar, and crisp 2D anime lineart. Pure solid flat green screen, zero floor shadow, zero particles, completely stationary camera.
```

### G03. `raw/grok/action_shy_wink.mp4` — 娇羞 / 俏皮眨眼（P0 · 现成垫图单程闭环）
- **画幅 / 时长**：`9:16` · `5s`（单程闭环，不加 `--pingpong`）
- **首帧 → 尾帧**：`plates/grok-9x16-green/01_idle_front.png` → **同图**
- **后期命令**：`./convert_greenscreen_to_webm.sh raw/grok/action_shy_wink.mp4 --out-dir webm/grok`
- **English Prompt**：
```text
Completely static locked camera, flat uniform studio chroma-key green screen background (#00B140), cute expressive 2D anime emote animation. Standing firmly in place, the blonde gothic elf girl tilts her head playfully to one side as a soft pink blush blooms on her cheeks, raises one gloved-free slender hand lightly near her chin with her white lace cuff fluttering softly, and gives a bright mischievous wink with one vivid blue eye and a tiny cheeky smile; her wavy blonde twin-tails and small bat-wing hair ornaments give a light bounce while her black-and-crimson skirt sways subtly. After holding the wink briefly, she smoothly lowers her hand as the blush fades, returning cleanly to her exact starting standing pose. Strictly preserve sheer black thigh-high stockings, garter strap, gold ornaments, and crisp 2D anime lineart. Flat uniform green screen, zero floor shadow, zero sparkles, completely stationary camera.
```

### G04. `raw/grok/action_side_turn.mp4` — 侧身陪伴 / 轻转（P1 · 现成垫图）
- **画幅 / 时长**：`9:16` · `5s`（半程）
- **首帧 → 尾帧**：`plates/grok-9x16-green/01_idle_front.png` → `plates/grok-9x16-green/05_side_smile.png`
- **后期命令**：`./convert_greenscreen_to_webm.sh raw/grok/action_side_turn.mp4 --speed 2.0 --pingpong --hold 0.5 --out-dir webm/grok`
- **English Prompt**：
```text
Completely static locked camera, flat uniform studio chroma-key green screen background (#00B140), fluid 2D anime side-turn animation. Standing planted in place, the blonde gothic elf girl smoothly pivots her body into a graceful left-facing side profile; her long wavy blonde twin-tails, layered black-and-crimson high-low dress, and dangling gold waist chains trail softly in an elegant arc while she maintains a poised gentle smile and soft blink. Strictly maintain her sheer black thigh-high stockings, black-and-gold garter strap, gold crescent tiara, bat-wing bows, and exact 2D cel-shaded anime style. Solid flat studio green screen, zero shadows, zero camera rotation or zoom.
```

### G05. `raw/grok/action_dance.mp4` — 礼服旋舞（P1 · 对应 `04_wing_dance.png`）
- **画幅 / 时长**：`9:16` · `5s`（半程）
- **首帧 → 尾帧**：`plates/grok-9x16-green/01_idle_front.png` → `plates/grok-9x16-green/04_wing_dance.png`
- **后期命令**：`./convert_greenscreen_to_webm.sh raw/grok/action_dance.mp4 --speed 1.8 --pingpong --hold 0.4 --out-dir webm/grok`
- **English Prompt**：
```text
Completely static locked camera, flat uniform studio chroma-key green screen background (#00B140), lively graceful 2D anime gothic waltz pose animation. With a joyful sparkling smile, the blonde gothic elf girl shifts lightly on her heels into an airy dancing flourish, gently lifting one hand high and holding out the billowing edge of her black-and-crimson high-low skirt with the other; her long wavy blonde twin-tails fan airily outward, her white lace cuffs and gold chains sweep gracefully, and the crimson-lined layered ruffles bloom wide with soft rhythm. Strictly keep her sheer black thigh-high stockings, gold garter strap, bat-wing ribbons, crescent tiara, and crisp 2D anime lineart. Pure solid flat green screen, zero floor shadow, zero glowing particles, locked camera.
```

### G06. `raw/grok/action_sit_loop.mp4` — 坐姿休息循环（P1 · `4:3` 画幅）
- **画幅 / 时长**：**`4:3`（`1440×1080`）** · `5s`（单程闭环）
- **首帧 → 尾帧**：`plates/grok-9x16-green/07_sit_floor.png` → **同图**
- **后期命令**：`./convert_greenscreen_to_webm.sh raw/grok/action_sit_loop.mp4 --out-dir webm/grok`
- **English Prompt**：
```text
Completely static locked camera, flat uniform studio chroma-key green screen background (#00B140), calm seamless looping 2D anime seated idle animation. The blonde gothic elf girl sits comfortably with her black-and-crimson layered skirt spread gracefully around her and her legs tucked neatly in sheer black thigh-high stockings; she breathes gently, blinks her vivid blue eyes softly once with a relaxed affectionate smile, while the wavy tips of her blonde twin-tails, white lace cuffs, and skirt ruffles drift delicately before returning smoothly to the exact starting frame. Pure flat uniform green screen, zero floor shadow or reflection, completely locked camera.
```

---

## 3. Gemini 娘（紫发星辉猫耳 · 粉金异瞳）分镜与 Prompt

> **防崩坏铁律**：**严格锁定异瞳方向——观众视角左眼为粉红/洋红（magenta/pink），观众视角右眼为琥珀金（amber/gold）**，绝不互换、绝不变成同色！

- **English Character Anchor**:
```text
Crisp 2D cel-shaded anime illustration style, cute cosmic cat-girl with long wavy periwinkle-violet-to-pink ombre hair, small top ahoge curl, fluffy purple cat ears with pale pink inner fur, small twin side hair buns, large four-pointed iridescent star hair clip on her left side (viewer-right), STRICT heterochromia eyes (viewer-left eye magenta-pink, viewer-right eye amber-gold — never swap), dark indigo-navy and white midriff star outfit with gold trim, detached wide white-and-navy sleeves with white lace cuffs, long hanging indigo ribbon tails tipped with iridescent star charms, pleated navy-and-white ruffled skirt, thigh strap on her right thigh (viewer-left), fluffy periwinkle-to-pink cat tail curving out behind her, white slouchy leg warmers with star charms, glossy dark purple chunky platform Mary Jane shoes. Strict character consistency.
```
- **Gemini 额外负向词（可拼到通用 Negative Prompt 末尾）**：`matching eye colors, swapped eye colors, human ears, missing cat ears, missing tail, green lighting spill`

---

### M01. `raw/gemini/action_bow.mp4` — 优雅提裙礼（P0 · 现成垫图立即可做）
- **画幅 / 时长**：`9:16` · `5s`（半程）
- **首帧 → 尾帧**：`plates/gemini-9x16-green/01_idle_front.png` → `plates/gemini-9x16-green/03_bow.png`
- **后期命令**：`./convert_greenscreen_to_webm.sh raw/gemini/action_bow.mp4 --speed 2.0 --pingpong --hold 0.4 --out-dir webm/gemini`
- **中文 Prompt**：
> 完全固定机位，纯平均匀无阴影的摄影棚绿幕背景（#00B140），甜美优雅的2D二次元提裙行礼动画。紫粉长卷发猫耳少女从正面站姿开始，露出温柔灿烂的浅笑，双手轻轻提起靛蓝星辉裙摆与宽袖飘带两侧，膝盖轻巧微屈完成一个俏丽优雅的提裙礼；头顶毛绒猫耳柔和轻颤，紫粉渐变长卷发、四角星垂坠飘带与身后毛绒猫尾顺滑轻摆。严格保持异瞳方向（观众左眼粉红、观众右眼琥珀金）、右侧星形发夹、白色堆堆袜与紫色厚底鞋及原始2D赛璐璐线稿不变；绿幕纯平无投影无特效，镜头完全静止。
- **English Prompt**：
```text
Completely static locked camera, flat uniform studio chroma-key green screen background (#00B140), sweet graceful 2D anime curtsy animation. Starting from her calm front-facing idle stance, the purple-haired cosmic cat-girl offers a warm gentle smile, delicately holds out both sides of her indigo-and-white star-trimmed skirt and ribbon tails, and dips lightly with one knee slightly bent into an adorable poised curtsy. Her fluffy purple cat ears twitch softly, her long wavy violet-to-pink ombre hair cascades smoothly, her hanging four-pointed star charms sway naturally, and her fluffy periwinkle-to-pink cat tail curls happily behind her. Strictly keep heterochromia (viewer-left eye magenta-pink, viewer-right eye amber-gold), star hair clip on viewer-right, white slouchy leg warmers, and crisp 2D anime lineart. Pure flat solid green screen, zero floor shadow, zero sparkles, locked camera.
```

### M02. `raw/gemini/action_shy_wink.mp4` — 猫耳轻抖 + 害羞 Wink（P0 · 现成垫图单程闭环）
- **画幅 / 时长**：`9:16` · `5s`（单程闭环，不加 `--pingpong`）
- **首帧 → 尾帧**：`plates/gemini-9x16-green/01_idle_front.png` → **同图**
- **后期命令**：`./convert_greenscreen_to_webm.sh raw/gemini/action_shy_wink.mp4 --out-dir webm/gemini`
- **English Prompt**：
```text
Completely static locked camera, flat uniform studio chroma-key green screen background (#00B140), adorable shy 2D anime emote animation. Standing firmly planted in place, the purple-haired cosmic cat-girl develops a soft rosy blush on her cheeks, tilts her head cutely to one side as her fluffy purple cat ears fold slightly with a playful twitch, raises one hand gently toward her cheek with her wide white-trimmed sleeve draping softly, and gives a sweet playful wink with her amber-gold right eye (viewer-right) while her magenta-pink eye (viewer-left) sparkles warmly. Her fluffy cat tail gives a happy gentle wag and her hanging star ribbons sway subtly before she lowers her hand, fades the blush, and settles cleanly back into her exact starting front pose. Strictly preserve heterochromia (viewer-left pink, viewer-right gold) and 2D anime style. Pure flat solid green screen, zero floor shadow, zero floating hearts, completely locked camera.
```

### M03. `raw/gemini/action_side_turn.mp4` — 侧身陪伴 / 轻转（P0 · 现成垫图立即可做）
- **画幅 / 时长**：`9:16` · `5s`（半程）
- **首帧 → 尾帧**：`plates/gemini-9x16-green/01_idle_front.png` → `plates/gemini-9x16-green/05_side_smile.png`
- **后期命令**：`./convert_greenscreen_to_webm.sh raw/gemini/action_side_turn.mp4 --speed 2.0 --pingpong --hold 0.5 --out-dir webm/gemini`
- **English Prompt**：
```text
Completely static locked camera, flat uniform studio chroma-key green screen background (#00B140), fluid elegant 2D anime side-turn animation. Standing planted in place, the purple-haired cosmic cat-girl smoothly pivots her body into a graceful left-facing side profile; her long billowing violet-to-pink ombre hair, wide navy-and-white sleeves, hanging four-pointed star ribbons, and fluffy periwinkle-to-pink cat tail flow gracefully behind the turn while she maintains a sweet gentle smile and blinks softly. Strictly preserve her cat ears, star hair clip, white leg warmers, dark purple platform shoes, and crisp 2D cel-shaded anime lineart. Pure solid flat green screen, zero shadows, zero camera movement.
```

### M04. `raw/gemini/action_heart.mp4` — 双手比心（P1 · 对应 `02_heart.png`）
- **画幅 / 时长**：`9:16` · `5s`（半程）
- **首帧 → 尾帧**：`plates/gemini-9x16-green/01_idle_front.png` → `plates/gemini-9x16-green/02_heart.png`
- **后期命令**：`./convert_greenscreen_to_webm.sh raw/gemini/action_heart.mp4 --speed 2.0 --pingpong --hold 0.5 --out-dir webm/gemini`
- **English Prompt**：
```text
Completely static locked camera, flat uniform studio chroma-key green screen background (#00B140), sweet crisp 2D anime emote animation. Keeping her feet firmly planted, the purple-haired cosmic cat-girl brightens into a radiant affectionate smile, gently raises both hands in front of her chest, and forms a clear cute heart shape with her slender fingers. Her wide white-and-navy sleeves drape naturally around her wrists, her fluffy cat ears perk up happily, her wavy violet-to-pink hair and hanging star ribbons sway lightly, and her fluffy cat tail curls cheerfully to viewer-right. Clean five-finger hand anatomy, strictly keep heterochromia (viewer-left eye magenta-pink, viewer-right eye amber-gold) and exact 2D anime lineart. Flat solid studio green screen, zero floor shadow, zero glowing hearts or sparkles, locked camera.
```

### M05. `raw/gemini/action_dance.mp4` — 星辉舞姿（P1 · 对应 `04_wing_dance.png`）
- **画幅 / 时长**：`9:16` · `5s`（半程）
- **首帧 → 尾帧**：`plates/gemini-9x16-green/01_idle_front.png` → `plates/gemini-9x16-green/04_wing_dance.png`
- **后期命令**：`./convert_greenscreen_to_webm.sh raw/gemini/action_dance.mp4 --speed 1.8 --pingpong --hold 0.4 --out-dir webm/gemini`
- **English Prompt**：
```text
Completely static locked camera, flat uniform studio chroma-key green screen background (#00B140), joyful airy 2D anime dance flourish animation. With a bright delighted smile, the purple-haired cosmic cat-girl shifts smoothly into an expressive starry dance pose, raising one arm gracefully while opening the other out to the side; her long wavy violet-to-pink ombre hair fans outward like silk waves, her detached wide sleeves and star-tipped indigo ribbons sweep lightly in motion, her ruffled skirt flutters, and her fluffy cat tail swishes happily. Strictly keep heterochromia (viewer-left magenta-pink, viewer-right amber-gold), star hair clip, cat ears, and crisp 2D anime lineart. Pure solid flat green screen, zero floor shadow, zero sparkles or star effects, locked camera.
```

### M06. `raw/gemini/action_sit_loop.mp4` — 坐姿休息循环（P1 · `4:3` 画幅）
- **画幅 / 时长**：**`4:3`（`1440×1080`）** · `5s`（单程闭环）
- **首帧 → 尾帧**：`plates/gemini-9x16-green/07_sit_floor.png` → **同图**
- **后期命令**：`./convert_greenscreen_to_webm.sh raw/gemini/action_sit_loop.mp4 --out-dir webm/gemini`
- **English Prompt**：
```text
Completely static locked camera, flat uniform studio chroma-key green screen background (#00B140), cozy seamless looping 2D anime seated idle animation. The purple-haired cosmic cat-girl sits peacefully with her legs tucked to the side and her wavy violet-to-pink hair spread softly around her; she breathes calmly, blinks once with a gentle tranquil smile, one fluffy purple cat ear gives a tiny relaxed flick, and the tip of her fluffy periwinkle-to-pink cat tail sways slowly back and forth before settling seamlessly back to frame zero. Strictly preserve heterochromia (viewer-left magenta-pink, viewer-right amber-gold) and exact 2D anime lineart. Pure flat solid green screen, zero floor shadow or reflection, completely stationary camera.
```
