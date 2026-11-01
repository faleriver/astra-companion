# Astra Companion · AC1

Ubuntu 上的本地 Live2D AI 伴侣。基于可追溯的 Open-LLM-VTuber v1.2.1，
增加独立安全核心、中文助手面板、离线语音及本地数据管理。

本轮 Q9 候选 `qwen3.5:9b-q4_K_M` 未通过固定技术题和提醒提案验收，
已实际增量恢复 Gemma 4 12B QAT，保留工程与新增安全检查。
Gemma 的既有技术准确性验收失败状态仍保留。
详见 [Q9 实测与恢复报告](docs/Q9_DEPLOY_REPORT.md)；
[G12 报告](docs/G12_DEPLOY_REPORT.md)为上一阶段记录。

## 启动和停止

本机工程目录：`/home/s/Projects/astra-companion`。

```bash
cd /home/s/Projects/astra-companion
./scripts/launch.sh
python3 scripts/ac1.py status
./scripts/stop.sh
```

安装桌面入口后，可从 GNOME 应用列表打开 **Astra 桌面伴侣**。登录自启默认关闭。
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
- 右上角 **Astra 助手** 打开系统、权限、待办、记忆、学习和审批面板。
- 项目默认全部未授权。在权限页用目录选择器添加具体项目，随时撤销。
  代码问答只读，不运行构建、修改文件或操作数据库。
- 模型提出启动白名单应用、修改待办/记忆等操作时，确认前不会执行。
- 记忆默认关闭。启用后仍须逐条预览和采纳；可以更正、删除、导出和关闭。
- 学习页提供 Java、Go、408、C 数据结构基础参考题库、确定性批改和错题记录。
  当前未实现自适应高级题或模型生成题，界面与结果会标注来源。
- 提醒保存在本地数据库。休眠或退出期间错过的提醒标记为错过，不重复补发。

Web 版本只提供本机对话；完整助手中心在 Electron 桌面版。后端需要认证，
浏览器首次访问使用运行目录 `bootstrap.code` 对应的一次性入口。认证过期或
后端重启后需要重新建立浏览器会话；普通裸地址未认证时拒绝访问是预期行为。

## 运行配置

- 默认模型：`gemma4:12b-it-qat`，Gemma 4 12B QAT（本地），官方 Q4_0。
- 受控配置：`config/local-model.json`；启动时核验完整 digest，缺失或不符明确拒绝。
- 旧 Qwen 4B 权重仅作完整故障回退，不参与对比、不同时驻留。
- 推理：4096 上下文、单模型、单次生成并发，允许 GPU/CPU 混合；驻留 300 秒。
  无独立工作/学习生成入口，统一输出上限 768 token，达到上限会明确提示继续。
  采样 temperature=1.0、top_k=64、top_p=0.95，原生 think=false。
  模型身份和参数锁见 `docs/model-lock.json`；助手总览显示实际请求与驻留状态。
- ASR：SenseVoiceSmall INT8，CPU；TTS：Piper 普通话 Huayan，CPU。
- 云模型、在线 TTS、截图、摄像头、任意 Shell 与自动登录启动均关闭。
- 项目资料、数据目录、模型资源、运行日志分别存储，详见 `docs/ROLLBACK.md`。

## 验收与边界

本次换模结果记录在 `docs/Q9_DEPLOY_REPORT.md`；原阶段历史结果在
`TASK_STATUS.md`、`docs/TEST_REPORT.md`、`docs/model-smoke.json`
和 `docs/UPSTREAM_PATCHES_BACKEND.md`。运行中的进程或构建成功不等于全部功能
通过；原生窗口可见性、音频设备与 Wayland 能力分别记录。

普通窗口是稳定入口。Wayland 下的透明桌宠视图不承诺全局置顶、右下角自动定位
或完整点击穿透；失败时回到普通窗口。当前使用上游样例人物，并非定制建模。

本地模型与语音识别均可能出错。代码判断应核对返回的文件和行号；语音识别
可改用文字。许可范围、第三方素材和模型限制见 `docs/THIRD_PARTY_NOTICES.md`。
