# Astra 透明桌宠

## 使用

从原 GNOME **Astra 桌面伴侣** 入口启动，默认在右下角显示透明角色。
点击角色或底部 `✦` 展开聊天；聊天面板右上角 `×` 收起。拖动角色移动窗口。
右键角色或点击底部 `⋯` 可选择四个角落、切换置顶、返回普通窗口或退出。
每次重新启动默认回到右下角桌宠。

底部麦克风按钮仍先请求本次录音授权，再开始录音，再次点击结束并发送。
聊天区保留原本的本地语音开关、普通/深入模式和记忆入口；停止按钮中断生成、
播放和本 Core 跟踪的命令。文件写入与命令执行仍逐次确认，待审批时自动展开
助手中心。管理员会话的启停方式见 [HOST_ACCESS.md](HOST_ACCESS.md)。

## 同一会话

角色和聊天面板使用同一个 BrowserWindow、同一套 providers、WebSocket、VAD、
Footer 与 Live2D。展开和收起只改变布局，不重新连接对话或重新创建录音器。
白龙使用 360×520 的容器，聊天展开为最多 1060×720 的窗口。位置限制在屏幕
工作区内。白龙以设备像素绘制，自然模式下最高 60 帧，工作专注时降至 15 帧。
普通窗口的白龙栏宽 300 像素。魔女 Mao 的桌宠画布为 320×460，普通窗口栏宽 260 像素。

窗口和 WebGL 背景均为真实 alpha 透明，每帧清理旧颜色和深度。Linux 启动器在
Electron argv 指定 `--ozone-platform=x11`，只让 Astra 使用 XWayland，GNOME
继续使用 Wayland。仅在 main JS 里 appendSwitch 的首轮实测未形成可靠 X11
窗口，已修复。置顶和位置以本机实际窗口属性核验，不从配置值推断成功。

桌宠窗口保持可交互；尚未实现透明区域对其他应用的逐像素点击穿透。角色外的
透明部分不打开聊天，但可能占用该小窗口内的桌面鼠标区域。没有安装 GNOME
扩展、改变显示驱动、全局代理、Swap 或登录自启。

## Ubuntu 沙箱启动兼容

原入口在 Ubuntu 普通执行环境中暴露了 unprivileged userns 限制。当前安装了
`/etc/apparmor.d/astra-companion-electron`，root:root、0644，只匹配本工程的
Electron 可执行文件，授予其 Chromium 沙箱需要的 userns。全局限制仍为 1，
没有 `--no-sandbox`、新的 setuid 程序或 root GUI。

这沿用 [Ubuntu 的应用专用 profile 机制](https://documentation.ubuntu.com/release-notes/24.04/)
和 [Chromium 文档的路径匹配方案](https://chromium.googlesource.com/chromium/src/+/main/docs/security/apparmor-userns-restrictions.md)。
曾尝试仅设置 `CHROME_DEVEL_SANDBOX`，本机 Electron 未采用，未作为交付方案保留。

```bash
cd /home/s/Projects/astra-companion
python3 scripts/install-desktop-compat.py          # 只校验并显示计划
python3 scripts/install-desktop-compat.py --apply  # 本机已执行
```

撤销只会处理安装器能核验为自身原内容的 profile：

```bash
python3 scripts/install-desktop-compat.py --remove --apply
```

撤销后，Ubuntu 原入口可能再次拒绝创建 Chromium 沙箱。仅需普通窗口时，使用
桌宠菜单的“切回普通窗口”，无需移除兼容配置。

## 验证范围

最终[491 项回归通过，0 失败/跳过](../tests/pet_regression_summary.json)，其中桌面
94 项、Ubuntu 启动兼容 5 项，typecheck、Electron/Web 构建与资源检查通过。
[完整日志](../tests/pet_regression.log)。

- [最终实际窗口五项验证](../tests/pet_gui_live_results.json)：32-bit X11 置顶窗口、
  真实透明像素、空白不误触、角色展开同一会话、拖动不误开。[收起截图](../tests/pet_collapsed.png)、
  [展开截图](../tests/pet_expanded.png)只含本轮测试界面。
- 用户已明确回复 **“点击、文字和语音口型都正常”**，记录在
  [人工验收](../tests/pet_user_acceptance.json)。[原生音频诊断](../tests/pet_audio_live_results.json)
  同时记录实际 playing/ended、3 次播放和 lip_ready=true；没有重新进行物理麦克风人验。
- [真实待审批检查](../tests/pet_approval_live_results.json)：收起后提交一条合成
  `id -u` 提案，自动展开面板，在执行前拒绝；命令没有获准或执行，语音等设置保持原值。
- [普通 Ubuntu 原入口与沙箱](../tests/pet_entry_permissions_results.json)：从
  `unconfined` 环境启动原入口，精确 AppArmor profile 生效，实际沙箱子进程
  Seccomp=2/NoNewPrivs=1；全局 userns 限制仍为 1。
- [最终运行状态](../tests/pet_final_status.json)：四个服务与 Live2D 首帧正常，
  原入口以右下角收起桌宠启动，临时截图诊断关闭，用户启用的语音设置保留。
  [固定源码补丁重建检查](../tests/pet_source_repro.json)也已通过。

首轮的[自动化结果](../tests/pet_gui_initial_results.json)没有覆盖原入口限制和
真实鼠标焦点序列，用户仍报告打不开，因此未视为交付完成。最终用实际 MVP
矩阵逆变换与可见模型三角形命中，移除 GPU 点击读回；并修复焦点事件提前取消
单击、重复 pointer/mouse 按下路径。最初的[语音注入测试未完成](../tests/pet_voice_harness_attempt.json)
也原样标记；最终语音依据上述用户核验与实际播放诊断通过，没有把未完成结果改成通过。

原 CPU ASR/TTS、Gemma 身份与权限核心继续复用。技术回答准确性的历史未达标
结论不因这次桌面改造改变。旧 AppImage/deb 尚未按本轮重打包；交付使用原源码桌面入口。

开发诊断可显式设置 `AC1_PET_CAPTURE=1`，只捕获 Astra 自己的 renderer，
不读取桌面或其他窗口，图片保存在私有运行目录。正常启动不采集图片。
`tests/pet_gui_live.py --run` 仅向自有窗口发送 X11 测试鼠标事件，必须手动运行。
