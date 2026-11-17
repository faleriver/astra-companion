# Astra 母版定稿与锁定参考生产

用户将选优交给执行方。正式生产参考选用 **D4 正面 A-Pose** 与 **A 原始不对称待机**。D4 的鞋尖轮廓较干净，胸前交叉纹保留较细的笔触，双手和双脚可辨。D5 保留为返修对照。原姿 A 来自原始 PSD 的透明合成，43 层注册 ORA 含随附 PSD 的 42 个像素层。

[图二身份源、母版及哈希](../00_IDENTITY/APPROVAL.json) · [三版本局部对照](../00_IDENTITY/MASTER_00/candidates/D5/matte-detail-comparison.jpg) · [身份核验](../00_IDENTITY/MASTER_QA.md)

## 可编辑露出面候选

| 部位 | 可独立编辑的画片 | ORA 读回 |
| --- | --- | --- |
| 袖下肩腋到肘 | 左右各一张 RGBA，配准到 D4 | 4 层 |
| 左右翼根 | 左右各一张 RGBA，局部配准到外露翼骨 | 4 层 |
| 裙后尾根和局部衬底 | 尾根与局部衬布各一张 RGBA，另有原画可见衬布样本 | 5 层 |

实际回读了全部栅格图层并重合成到可见预览。补绘基于同视角对位和重叠区域。深侧肩腋、真实关节中心、骶骨连接与整裙隐藏裁片仍待进一步核验。D4 与 A 的注册 PNG 沿用批准记录中的字节。

[肩腋和肘](../00_IDENTITY/MASTER_00/structure-candidates/shoulders/D4-shoulder-elbow-structure.ora) · [左右翼根](../00_IDENTITY/MASTER_00/structure-candidates/wing-roots/D4-wing-root-structure.ora) · [尾根与局部衬底](../00_IDENTITY/MASTER_00/structure-candidates/tail-root/D4-tail-root-and-lining.ora)

## 关键画

六个动作共生成 31 张锁定参考的全身新稿。原画、D4、A 和帧位的动作参考都实际提供给了内置图像工具。本机校验原图、完整提示词、实际输入、参考锁和 SHA-256。正式队列已有 4 张比心关键画，F0024、F0048、F0060、F0086，均通过 Q5 文件和画布检查，逐帧美术与动作连续性待审，正式 PASS 为 0。独立图像 API 调用数为 0。

抱臂返修有时将远鞋抬得过高或将另一只手也带进胸前。行走已纠正若干换脚稿的腿部归属，但落脚深度和步幅仍有偏差。展翼和跳跃的新稿调整过边距，脸、镜头与脚位变化仍待控制。舞蹈转轴稿的远脚摆动高度和回落节奏待校。旧的六动作试片仍可连看，共 94 张独立画，其余为播放保持与原姿。桌宠当前运行资产未部署这批试片。

[31 份回执与 Q5 实测](MASTER_VISUAL_LOCK_VERIFIED.json) · [六动作试片和逐动作差异](BUILTIN_BATCH01_SIX_ACTIONS.md)

## 导入已核验的画稿

`python3 -m factory.queue_cli local-references FRAME_ID` 返回该帧生成前应实际使用的锁定参考。稿件配准后，可运行 `python3 -m factory.builtin_ingest DRAFT_MANIFEST FRAME_ID`。工具核对实际引用、配准文件及 Q5，存为待审尝试。已签署的锚帧是对应分解画和中间画的输入。

```bash
python3 -m factory.review --port 8765
```

在本机审核台按帧检查透明原图、身份参考、局部结构和邻帧，可记录签署或返修原因。[打开审核台](http://127.0.0.1:8765/)
