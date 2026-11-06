# 白龙分层动作改造 · 2026-11-06

## 本轮范围

从“平时一张立绘、特殊动作换另一套人物图”改为同一套身体、面容和服装持续运动。新增精细动作版本，并保留原有版本可在角色设置中切回。完整三维人物没有在本轮制作完成。

- 21 个固定绘制部件、64 根控制骨骼：躯干、肩肘腕、髋膝踝、前后发束、四组裙摆、衣袖、翼和尾。
- 身体各段保持长度，关节位置连续；原生桌面移动的实际路程驱动步态，脚底驻留，停止时分步收脚。
- 发束、袖子和裙摆随上游关节延迟跟随；不是每个部件各自播放无关的摆动。
- 挥手、害羞、收臂等共享同一形象。真实 CPU TTS 的 RMS 继续驱动口型，眨眼与情绪叠加保留。
- 修正肩颈硬拼缝、关节顶点误差、折腕翻面和停步时躯干补偿突然消失。
- 每个白龙精细实例使用一个 WebGL2 上下文，纹理与网格缓冲只在初始化创建；逐帧更新顶点。图形上下文丢失时保留原白龙静态外观和聊天入口，不自动换回魔女。
- 外观版本切换具有独立尝试编号；旧实例的迟到回调不能使新实例误报成功或失败。

## 素材与保留的面容

使用内置 image_gen 生成并保存三份透明分层素材。输入原图文件保持不变；精细版面容直接取原图像素。只有颈部下缘的运行时透明度做融合，面部区域颜色与透明度均有逐字节检查。

| 生成素材（项目内最终位置） | 完整生成提示词 |
| --- | --- |
| [costume-parts.png](/home/s/Projects/astra-companion/apps/desktop/src/renderer/public/characters/white-dragon-v4/costume-parts.png) | [costume-parts-prompt.txt](/home/s/Projects/astra-companion/docs/white-dragon-unified-20261106/costume-parts-prompt.txt) |
| [hair-parts.png](/home/s/Projects/astra-companion/apps/desktop/src/renderer/public/characters/white-dragon-v4/hair-parts.png) | [hair-parts-prompt.txt](/home/s/Projects/astra-companion/docs/white-dragon-unified-20261106/hair-parts-prompt.txt) |
| [shoulder-bodice.png](/home/s/Projects/astra-companion/apps/desktop/src/renderer/public/characters/white-dragon-v4/shoulder-bodice.png) | [shoulder-bodice-prompt.txt](/home/s/Projects/astra-companion/docs/white-dragon-unified-20261106/shoulder-bodice-prompt.txt) |

## 观看与切换

动作入口仍在桌宠下方的羽毛菜单。角色设置 → 角色外观 → 白龙动作，提供“精细动作 · 预览”和“原有版本”。切换只重新挂载角色绘制，不卸载聊天、语音、权限或模型服务。未保存过版本选择时默认使用精细版；明确选择过原版则尊重本机选择。

精细版的菜单将“转身回眸”称为“侧头回望”，因为它只实现正面形象的侧头与重心变化，不能假装已完成真实背身转动。

## 验证与部署

- 桌面源码提交：`3fb2925`。402 项前端 CPU 回归全部通过，main/node/web 三组类型检查通过。
- Electron 与 web 分别构建，两套构建各自验证 15 项必需运行资产。未重新生成 deb/AppImage 安装包；现有桌面入口使用的项目构建已更新。
- [24 秒连续样片](/home/s/Projects/astra-companion/docs/white-dragon-unified-20261106/white-dragon-unified-preview.mp4) 共 720 帧，采用单进程、串行 SwiftShader 软件渲染。最终招手可见，颈肩硬边改善，12.8 秒停步的近景变化指标由 5.62 降至 0.98。首轮失败样片保存在 `first-pass/`，没有用挑选的正确单帧代替完整动作检查。
- 只重启 desktop worker；Core、Ollama、聊天/CPU 语音 backend 的进程身份保持一致。61 条原有聊天消息的逐条摘要核对一致。持久记忆及预览库重启前后均为 0 行，未创建或删除任何记忆。见 [保存核验](/home/s/Projects/astra-companion/docs/white-dragon-unified-20261106/preservation-verification.json)。
- 从已运行的 Astra 原生窗口做一次只读 XGetImage 采样，确认正在显示精细白龙、720×1040 窗口具有真实 alpha（约 58.6% 透明像素）、无加载失败。未捕获桌面或其他应用，未操纵鼠标。见 [原生窗口图](/home/s/Projects/astra-companion/docs/white-dragon-unified-20261106/native-pet.png) 与 [元数据](/home/s/Projects/astra-companion/docs/white-dragon-unified-20261106/native-window.json)。
- 部署后 NVIDIA 状态采样为 961 MiB 显存、14% GPU 利用率、52°C；这是当时全系统的瞬时值，不是性能基准。图形预览的 30 fps 是输出采样率，不代表 NVIDIA 实测帧率。本轮未重新进行物理麦克风、扬声器听感和真实鼠标操作验收。

汇总见 [validation-summary.json](/home/s/Projects/astra-companion/docs/white-dragon-unified-20261106/validation-summary.json)。完整源代码补丁和精确版本更新至 `patches/desktop.patch`、`docs/upstream-lock.json`。

## 关闭新外观与回退

日常回退在设置中选择“原有版本”即可立即生效，聊天和后台服务继续运行。再次选择“精细动作 · 预览”即可恢复新版。

部署前的 Electron/web 完整构建保存在 `/home/s/Projects/astra-companion/.runtime/backups/dragon-unified-before-20261106/`。这是本轮纯前端备份，不需要运行历史 G12/Q9 全工程回退。已打开网页可能继续使用缓存的前端，刷新一次后加载新构建。

## 仍然存在的美术边界

这是二维分层预览版。正面立绘的横向步行仍带有舞台式侧移感；长裙遮挡腿部，真正的侧面迈步、完整转背和复杂手指抓握需要补齐真实几何或更多角度素材。收臂动作目前是胸前拢臂，不能等同于完整三维交叉抱臂。

如果下一阶段要求自然侧面行走与 360° 转身，应制作保持这张脸与礼服设计的完整 VRM/三维人物，再完成蒙皮、关节修形、表情与裙发碰撞。实际资产缺口与官方接入资料见 [三维路径调研](/home/s/Projects/astra-companion/docs/white-dragon-unified-20261106/README.md)。
