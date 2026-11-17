# 比心第二轮补画

继续用 ChatGPT 内置生图逐张制作全身画，并在本地清边、配准、组装。首轮 PNG 与试带留存。本轮实际生成 21 张独立全身透明画，成片选用其中 18 张补上新帧位、1 张替换 F0078。F0080 和 F0091 各保留两张原稿，成片选用重画版。独立图像 API 调度为 0 次。

[新版 24 FPS 预览](../drafts/HEART_001/builtin-round-02/HEART_001-builtin-blocking-24fps.mp4) · [同节奏前后对照](../drafts/HEART_001/builtin-round-02/HEART_001-before-after-24fps.mp4) · [接触与松手局部](../drafts/HEART_001/builtin-round-02/hands-and-wrists.jpg)

## 动作调整

- 起势加上先松开领口再抬另一只手的过渡。F0014、F0015、F0021、F0027、F0033 让腕和前臂先后到达胸前。F0039、F0045 补上指尖逐渐靠近的两个时刻，F0048 仍是首次闭合成心。
- F0054、F0066、F0071 补出闭合手型下的细微落腕、保持和卸力。食指和拇指的接触成立，心内可以看见礼服。裙饰仍有细小形状漂移。
- 重画 F0078，让原先突然落到体侧的右腕先停在腰的上缘。F0075、F0077、F0079、F0080、F0081 增加松指、腕外翻和回落的经过。F0084、F0091 延续手腕和袖边的收势。相邻的 F0076→F0077 仍是身体与手部差异明显的切点，F0079→F0080 的右腕回落仍偏快。

## 验证

| 项目 | 上一版 | 新版 |
| --- | ---: | ---: |
| 真实独立画面 | 13 | 31 |
| 新画间隔中位数 | 6 帧 | 3 帧 |
| 最长连续同画面 | 14 帧 | 6 帧 |
| 新画保持曝光 | 70 | 58 |
| 原姿参考曝光 | 13 | 7 |

两版实测 4.000 秒、24 FPS、96 个播放时刻。新版保留各生成源的 PNG、独立提示词、参与生成的参考与哈希。31 张配准图均为 2048×3072 RGBA，近鞋窗下缘实测 y2690–2691。远鞋承重与衣饰遮挡待美术验收。

固定区域统计的最大画面变化下降。相邻新画之间，脸区超过差异阈值的像素占比从 58.2% 到 54.7%，手区从 56.0% 到 50.5%，礼服区从 41.1% 到 37.9%。脸区仍含发束和轮廓变化，这些数字用于定位跳动。当前 96 个帧位中 31 个有独立新画，正式 PASS 为 0。[逐切点数据](HEART_001-continuity.json) · [组装清单](../drafts/HEART_001/builtin-round-02/manifest.json) · [源文件校验](../generated/HEART_001/SHA256SUMS)

```bash
python3 -m factory.builtin_assembly --action HEART_001 \
  --source-dir generated/HEART_001/round-02 \
  --selection generated/HEART_001/selection-02.json \
  --placements-dir generated/HEART_001/placements-02 \
  --rest-anchor 00_IDENTITY/MASTER_01/candidates/A/registered.png \
  --clean-alpha --output drafts/HEART_001/builtin-round-02-rebuild
```
