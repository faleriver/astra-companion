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

使用内置 image_gen 生成并保存三份透明分层素材，没有调用收费 API 的本地 CLI。输入原图文件保持不变；精细版面容直接取原图像素，未用生成图替换。只有颈部下缘的运行时透明度做融合，面部区域颜色与透明度均有逐字节检查。

| 生成素材（项目内最终位置） | 完整生成提示词 |
| --- | --- |
| [costume-parts.png](/home/s/Projects/astra-companion/apps/desktop/src/renderer/public/characters/white-dragon-v4/costume-parts.png) | [costume-parts-prompt.txt](/home/s/Projects/astra-companion/docs/white-dragon-unified-20261106/costume-parts-prompt.txt) |
| [hair-parts.png](/home/s/Projects/astra-companion/apps/desktop/src/renderer/public/characters/white-dragon-v4/hair-parts.png) | [hair-parts-prompt.txt](/home/s/Projects/astra-companion/docs/white-dragon-unified-20261106/hair-parts-prompt.txt) |
| [shoulder-bodice.png](/home/s/Projects/astra-companion/apps/desktop/src/renderer/public/characters/white-dragon-v4/shoulder-bodice.png) | [shoulder-bodice-prompt.txt](/home/s/Projects/astra-companion/docs/white-dragon-unified-20261106/shoulder-bodice-prompt.txt) |

## 观看与切换

动作入口仍在桌宠下方的羽毛菜单。角色设置 → 角色外观 → 白龙动作，提供“精细动作 · 预览”和“原有版本”。切换只重新挂载角色绘制，不卸载聊天、语音、权限或模型服务。未保存过版本选择时默认使用精细版；明确选择过原版则尊重本机选择。

精细版的菜单将“转身回眸”称为“侧头回望”，因为它只实现正面形象的侧头与重心变化，不能假装已完成真实背身转动。

## 验证与部署

最终验证结果将在构建和部署完成后补齐。图形预览使用串行软件渲染，未同时启动多个 NVIDIA 图形测试进程；它证明连续帧能正确生成，不作为真实显卡性能或原生桌面肉眼验收。

## 仍然存在的美术边界

这是二维分层预览版。正面立绘的横向步行仍带有舞台式侧移感；长裙遮挡腿部，真正的侧面迈步、完整转背和复杂手指抓握需要补齐真实几何或更多角度素材。收臂动作目前是胸前拢臂，不能等同于完整三维交叉抱臂。

如果下一阶段要求自然侧面行走与 360° 转身，应制作保持这张脸与礼服设计的完整 VRM/三维人物，再完成蒙皮、关节修形、表情与裙发碰撞。本轮没有用通用人物或把 PNG 挤出厚度来替代白龙。实际资产缺口与官方接入资料见 [三维路径调研](README.md)。
