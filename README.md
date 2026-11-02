# Astra Companion · AC1

Ubuntu 上的本地 Live2D AI 伴侣。基于可追溯的 Open-LLM-VTuber v1.2.1，
增加独立安全核心、中文助手面板、离线语音及本地数据管理。

当前增量按成熟助手的交互方式整理了“设置与活动”、记忆库、聊天级记忆控制、
权限与访问、真实操作记录和断线提示。使用方法与实测范围见
[设置、记忆与权限](docs/PRODUCT_UX.md)。全局记忆保持关闭，本机写入与命令仍逐次确认。

MT1 固定现有 Gemma，增加经采纳的相关记忆召回、跨会话使用、版本失效与真实
普通／深入模式。用户记忆仍默认关闭，候选必须预览采纳。技术准确性仍未达标，
不会因开启 Thinking 或工程测试通过就称为可靠编程助手。
见 [MT1 实测报告](docs/MT1_DEPLOY_REPORT.md)、[操作说明](docs/MT1_USAGE.md)
和[关闭新特性](docs/MT1_RECOVERY.md)。[Q9](docs/Q9_DEPLOY_REPORT.md)
与 [G12](docs/G12_DEPLOY_REPORT.md)报告保留为历史记录。

表情维护已修复`[joy]`泄漏、无音频帧不触发表情及完成后立即复位；
真实emoji和代码语义保留，见[表情修复记录](docs/EXPRESSION_FIX.md)。

按用户本轮明确授权，已开放[完整本机访问与root管理员通道](docs/HOST_ACCESS.md)。
写文件和运行命令仍逐次由用户确认；权限页可随时停止命令或关闭管理员通道。

## 启动和停止

本机工程目录：`/home/s/Projects/astra-companion`。

```bash
cd /home/s/Projects/astra-companion
./scripts/launch.sh
python3 scripts/ac1.py status
./scripts/stop.sh
```

安装桌面入口后，可从 GNOME 应用列表打开 **Astra 桌面伴侣**。登录自启默认关闭。
默认进入右下角透明桌宠，点击角色展开聊天；右键菜单可切回普通窗口。
操作与 Ubuntu 启动兼容说明见 [PET_MODE.md](docs/PET_MODE.md)。
关闭窗口与退出程序以客户端菜单的实际行为为准；彻底停止可运行 `scripts/stop.sh`。

首次恢复依赖或在同类 Linux 环境重建：

```bash
./scripts/setup-local.sh
./scripts/test.sh
```

需要已有 git、uv、Node.js 24、npm、ffmpeg 和 zstd。安装脚本只准备用户级环境、
模型和桌面入口，不修改 NVIDIA 驱动、系统 Python、GNOME 会话或全局代理。
上游源码通过固定 tag/commit 与 `patches/` 恢复；已有冲突修改会保留并报错。
首次下载模型需要联网，LLM/ASR/TTS 正常推理均在本机进行。

## 使用

- 直接输入中文聊天；停止按钮中断生成和语音。本地语音输出可单独开关。
- 麦克风默认关闭，点击后明确授权本次录音；结束、取消或断线后释放设备。
- 聊天面板的 **设置** 或普通窗口右上角 **Astra 助手** 打开设置、权限、待办、记忆、学习和操作记录。
- 项目默认全部未授权。在权限页用目录选择器添加具体项目，随时撤销。
  原项目通道的代码问答只读；需要构建或修改时，明确请求完整本机工具并审核提案。
- 用户主动启用的完整本机工具是独立通道，支持任意绝对路径与终端命令，
  系统级操作走root执行器；写入/运行需原生单次确认，待审批表示尚未执行。
- 模型提出启动白名单应用、修改待办/记忆等操作时，确认前不会执行。
- 记忆默认关闭。启用后仍须逐条预览和采纳；可以更正、删除、导出和关闭。
- 输入区可控制本聊天是否参考记忆、是否允许提出保存候选；调整须后端确认，
  会停止当前回复并从新的模型上下文继续。可见聊天保留，不代表无痕模式。
- 输入旁选择“深入 · 仅本轮”会真正使用原生 Thinking，发送后回到普通。
  思考正文不会显示、朗读或保存；可能等待较久，随时可以停止。
- 记忆页支持本人消息或手输候选、选定聊天范围摘要，及本轮实际记忆来源。
  更正、删除、禁用会使旧引用失效；可见聊天与备份独立存在。
- 学习页提供 Java、Go、408、C 数据结构基础参考题库、确定性批改和错题记录。
  当前未实现自适应高级题或模型生成题，界面与结果会标注来源。
- 提醒保存在本地数据库。休眠或退出期间错过的提醒标记为错过，不重复补发。

Web 版本只提供本机对话；完整助手中心在 Electron 桌面版。后端需要认证，
浏览器首次访问使用运行目录 `bootstrap.code` 对应的一次性入口。认证过期或
后端重启后需要重新建立浏览器会话；普通裸地址未认证时拒绝访问是预期行为。

## 运行配置

- 默认模型：`gemma4:12b-it-qat`，Gemma 4 12B QAT（本地），官方 Q4_0。
- 受控配置：`config/local-model.json`；启动时核验完整 digest，缺失或不符明确拒绝。
- 历史 Qwen 权重保留在磁盘，MT1不选择、不加载；关闭新特性仍使用 Gemma。
- 推理：4096 上下文、单模型、单次生成并发，允许 GPU/CPU 混合；驻留 300 秒。
  普通 think=false/768，深入 think=true/2048；摘要 think=false/512、无工具/记忆。
  模式和预算在 `config/mt1.json`，不由聊天文本或任意前端options控制。
  采样 temperature=1.0、top_k=64、top_p=0.95；深入默认180秒总时限。
  模型身份和参数锁见 `docs/model-lock.json`；助手总览显示实际请求与驻留状态。
- ASR：SenseVoiceSmall INT8，CPU；TTS：Piper 普通话 Huayan，CPU。
- 云模型、在线 TTS、截图、摄像头与自动登录启动均关闭；本机 Shell 按逐次确认开放。
- 项目资料、数据目录、模型资源、运行日志分别存储，详见 `docs/ROLLBACK.md`。

## 验收与边界

本次记忆与Thinking结果记录在 `docs/MT1_DEPLOY_REPORT.md`；原阶段历史结果在
`TASK_STATUS.md`、`docs/TEST_REPORT.md`、`docs/model-smoke.json`
和 `docs/UPSTREAM_PATCHES_BACKEND.md`。运行中的进程或构建成功不等于全部功能
通过；原生窗口可见性、音频设备与 Wayland 能力分别记录。

透明桌宠通过 Astra 自身的 XWayland 兼容启动，在本机核验角落定位、透明与置顶；
普通窗口可从菜单恢复。透明空白区域尚未实现对其他应用的逐像素点击穿透。
当前使用上游样例人物，并非定制建模。

本地模型与语音识别均可能出错。代码判断应核对返回的文件和行号；语音识别
可改用文字。许可范围、第三方素材和模型限制见 `docs/THIRD_PARTY_NOTICES.md`。
