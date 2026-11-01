# 表情与 emoji 修复 · 2026-11-01

截图中的 `[joy]` 是 Live2D 控制标签，不是缺少 emoji 字体。本机已有 Noto Color Emoji。真正问题有三处：后端提取动作但没清除显示文字；前端在无音频时提前返回，丢失单独表情帧；回复完成后立即恢复默认表情。

现已修复：

- 当前模型已知标签转为结构化表情动作，不进入聊天、字幕或TTS。未知方括号、真正Unicode emoji、代码块、反引号、Markdown链接/引用、转义与常见数组索引保持文本语义。
- 表情独立于语音，静音和无音频帧都可触发。纯动作帧不插入空聊天、不抹掉上一条字幕。单帧多个标签以最后一个为准；停止或失效请求的旧动作不能进入新轮。
- 回答完成后保留表情约2.5秒再恢复默认；停止时立即复位。SDK只追加被动的表情名/计数诊断，无聊天正文或新控制接口。

后端提交 `ac9cd91d0fbca1a9731a4d8a61b3a171d2dd1cb4`，桌面提交 `6a5eddc`；更新的可重建补丁及完整SHA在 `upstream-lock.json`。固定Gemma、MT1模式/记忆、审批及CPU语音配置未更改。

## 验证

完整 `bash scripts/test.sh` 重新执行，381通过、0失败、0跳过，typecheck通过。其中表情后端12项、桌面动作投递3项覆盖句末/跨chunk/相邻标签、无音频、静音、代码保护和停止隔离。Electron/Web均重建并通过必需资源校验，原GNOME入口已重新启动，原生Live2D首帧就绪。

真实Gemma＋真实后端＋Chrome重建页面实测：回复与字幕正常显示“你好，今天真开心😊”；助手文本没有`[joy]`；真实SDK记录 `exp_01 → exp_04 → exp_01`，`exp_04`正是当前模型joy映射。浏览器语音开关关闭，没有改用户记忆、语音或授权设置。

证据：[实际界面结果](../tests/expression_live_results.json)、[回归分组](../tests/expression_regression_summary.json)、[完整日志](../tests/expression_regression.log)。没有重新进行物理麦克风或听音验收。旧窗口中已经显示的历史文字不会被这次修复追溯改写。

## 桌宠建议（尚未实施）

建议下一步先实现约300×420的透明无边框角色窗，去掉壁纸、侧栏、大字幕与常驻输入框；点击角色展开聊天，用短气泡显示回复，右键提供静音、返回完整窗口和退出。审批、项目授权和记忆管理仍在完整窗口。保持一个对话会话/生成槽/语音队列，不重复加载角色或模型。

本机GNOME50.1 Wayland已安装Xwayland。优先仅对Astra验证Electron `--ozone-platform=x11` 兼容启动，整机继续Wayland；成功后再验证置顶、角落吸附与跨屏。原生Wayland可退到手动摆放的小窗。官方明确原生Wayland限制定位和置顶：[BrowserWindow](https://www.electronjs.org/docs/latest/api/browser-window)、[BaseWindow](https://www.electronjs.org/docs/latest/api/base-window)。

首版保留角色区域可点击。透明不自动等于穿透；Linux没有用于恢复hover的鼠标移动forward选项，穿透要有独立可靠恢复入口再开启，见[窗口鼠标交互](https://www.electronjs.org/docs/latest/tutorial/custom-window-interactions)。现有pet模式只切换布局，尚不是上述完整桌宠；本轮没有安装扩展、改全局窗口系统或宣告悬浮能力已通过。
