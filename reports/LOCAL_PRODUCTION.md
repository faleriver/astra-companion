# Astra 本地动画制作

这份记录保留本地旧画渲染试片。用户随后明确采用 ChatGPT 内置生图和本地组装。当前第一个实际批次见 [比心新画](BUILTIN_HEART_01.md)。

当前分支使用本地制作模式。`config/generation.json` 中 `local_only` 已启用，远程生成入口在构造服务客户端之前停止。正式任务使用本地导入。轮廓、动画和实际注册的预览来自工厂目录中的透明 PNG。[本机离线试片](http://127.0.0.1:8765/drafts/)

## 母版

D4 以 D 为基础修复 Alpha，低 Alpha 像素从 51,005 降至 6,754，原尺寸 RGB 和 Alpha≥128 主轮廓逐点一致。D4 和 A 均有 2048×3072 预览。D4 的遮罩 ORA 可独立编辑透明区域。A 有 43 层注册 ORA，内含 42 个来自随附 PSD 的像素层。两个母版的正式验收状态仍为待审。[清边和原姿对照](../00_IDENTITY/MASTER_REVIEW.html)

## 动作试片

| 动作 | 24 FPS 时间采样 | 实际制作与可见问题 |
| --- | ---: | --- |
| 双手比心 | 96 | 手臂继承 V4 图格，胸腰、膝、翼尾加入新时序。新版的近鞋采样窗底边全程贴合 y2690。峰值手势偏小，右腕松指和袖口接缝需逐帧复核。 |
| 优雅抱臂 | 96 | 60 Hz 源画按阶段重排，增加肩胸随动和骨盆移重。袖褶、手掌接触和前后臂遮挡待复核。 |
| 优雅行走 | 120 | 重做冻结足点与两循环的脚踝、膝和裙片轨迹。中段与制动时仍有明显鞋形及裙衩拉扯。 |
| 起跳与落地 | 120 | 使用本机二维关节求解和新时间轴，近侧鞋 F096 先落地，远侧 F100 跟进。F036、F084 的旧鞋残片来自形变网格重复采样，定位到具体像素与图层，仍待修复。 |
| 优雅舞蹈 | 96 | 新编排移重、胸髋反扭、膝与翼尾偏移，原姿鞋位已与 A 重新配准。现有脚位沿用双鞋锁，后续需要新换步与真实转体构图。 |
| 展翼与收翼 | 72 | 从原画实际膜层恢复左翼尖，加分阶段弯曲、翼尖滞后与胸背联动。隐藏翼根、悬接与尾巴惯性待补。 |

共 600 个计划时刻已实际导出离线全身试画。清除透明区域的不可见 RGB 后，以全批次逐像素去重，共有 592 幅不同画面。重复项都是原姿时刻。逐帧尺寸、透明度、SHA-256、重复像素和视频帧率检查结果列在本地验证记录。以上属于 `UNKNOWN` 草稿，正式 PASS 为 0。[验证记录](LOCAL_DRAFT_VALIDATION.json)

## 正式本地导入

母版正式签核后，可在工作树运行：

```bash
python3 -m factory.queue_cli local-references HEART_001_F0000
python3 -m factory.queue_cli import-local HEART_001_F0000 frame.png --provenance provenance.json
python3 -m factory.review --port 8765
python3 -m factory.export --video
```

`provenance.json` 包含 `schema: 1`、`frame_id`、`png_sha256`、`tool`、`method`、`reference_sha256`，可附制作人以及可编辑源文件 `source_files` 的路径与 SHA-256。`reference_sha256` 取自 `local-references` 的对应字段。导入核对参考及依赖帧、RGBA、Alpha、尺寸和原始 SHA-256。每次重修追加独立尝试号，原 PNG、制作来源和审核记录可追溯。

这轮的透明帧和 MP4 实际存放在工厂根目录下的 `drafts/`。复验使用 `python3 -m factory.local_draft_check`。正式交付包记录批次计划与验收计数，本地审核台单独播放草稿。
