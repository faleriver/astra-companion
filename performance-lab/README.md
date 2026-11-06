# 白龙动作实验室

独立预览当前白龙的 12 个新版动作。侧身欠礼以图二的站姿起止，视线、头颈、胸腰和局部收势使用各自的时间曲线。保留一张原画作为画面来源，通过连续形变保持肩袖、手腕与翼根周围的像素衔接。膝、鞋和裙底保持原位。当前模型适用于同一视角下的交流反应，完整步态与背面需要另外制作素材。

预览中可以定格、对照原画和重播。对话预演用同一段字幕对照原版与新版动作。勾选模拟打断，或在第一点期间点击「现在打断」，可以检查第二次强调是否被取消，以及视线先转入倾听、身体随后收势的过程。

从 `apps/desktop` 构建离线预览并运行专项检查。

```sh
node performance-lab/build-preview.mjs ../../output/white-dragon-performance/preview.html
./node_modules/.bin/tsc --noEmit -p performance-lab/tsconfig.json
node --test tests/white-dragon-performance-motion.test.mjs
```

HTML 内嵌原画、样式和脚本，可直接在本机浏览器打开。对话预演使用固定字幕，动作实验室与正式桌宠的入口分离。
