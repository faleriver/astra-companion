# 比心首批全身新画

依照用户确认的流程，用 ChatGPT 内置生图逐张生成新全身画，再用本地工具清理 Alpha、对齐制作画布、编排时间轴。正式图二原画用于身份参考，相邻新画用于中间画姿态控制。本轮独立图像 API 请求为 0。

## 生成和组装结果

- 内置工具实际返回 14 张不同的全身 PNG，均为 1015×1550 RGBA，并含透明像素。原图、独立 Prompt 和来源文件哈希已逐一校验。`F0024` 的第一张把两手高度画反，组装采用重做稿。第一张原件仍然可复查。
- 组装试带选用 13 个独立新画，覆盖启动、靠近、未接触、成心、保持、释放和回落。`F0042` 靠近时仍有间隙，`F0048` 形成心形，`F0060` 保持接触，`F0076` 明显分开，`F0082` 回落。
- 使用相同的 1.56 倍缩放，按测得的可见近鞋尖对齐 A 原姿。远鞋部分受裙遮挡，其轮廓仍须复核。清边只用于派生画，所选画面在原尺寸处理阶段保持原 RGB。13 张主轮廓在 2048×3072 配准画布内。
- 试带实际为 4 秒、24 FPS、96 个播放时刻，含 13 个新画时刻、70 个新画保持时刻和 13 个原姿参考时刻。中间画继续按缺位编号生产。正式通过为 0，当前母版仍待批准。

[组装 MP4](../drafts/HEART_001/builtin-round-01/HEART_001-builtin-blocking-24fps.mp4) · [动作联图](../drafts/HEART_001/builtin-round-01/contact-sheet.jpg) · [逐帧清单](../drafts/HEART_001/builtin-round-01/manifest.json) · [生成源与提示校验表](../generated/HEART_001/SHA256SUMS)

## 当轮图像复核

成心画可读出两拇指和两食指的接触，心形间隙显示胸衣。停留和松手仍需补画细小的指节和翻腕位移，特别是 F0074 食指仍相接，而 F0076 已明显分开。跨帧的发束、袖褶及吊坠轮廓仍有轻微差异。近鞋尖的图像对齐用于对照，实际承重与服装遮挡待连贯动作验收。

从相邻画继续补中间画时，根据 `motion_design/actions.json` 保留关节顺序、落点、腕饰与飘袖。每次生成记录真实独立图像、两侧参考、帧位及审核缺陷，组装清单给重复曝光单独记录。

```bash
python3 -m factory.builtin_assembly --action HEART_001 \
  --source-dir generated/HEART_001/round-01 \
  --selection generated/HEART_001/selection-01.json \
  --placements-dir generated/HEART_001/placements-01 \
  --rest-anchor 00_IDENTITY/MASTER_01/candidates/A/registered.png \
  --clean-alpha --output drafts/HEART_001/builtin-round-01-rebuild
```
