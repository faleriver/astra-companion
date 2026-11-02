# 完整本机访问与管理员通道

2026-11-02 已按用户明确授权部署。用户选择：**写文件和运行命令逐次确认**。完整本机功能开启，`approval_mode=per_action`；root管理员会话是否活跃以权限页为准，按当前Core生命周期管理。

## 实际能力

新增结构化工具：`host_access_status`、`host_list`、`host_read`、`host_write`、`host_exec`、`host_last_result`。本机通道接受所有绝对路径，不套用旧项目目录白名单。普通操作以用户s运行；需要系统权限时调用`as_root:true`，由独立执行器以实际UID0运行。Electron、模型、语音与Core仍以UID1000运行。

读取/列目录在已授权通道中直接进行；写入与任意终端命令先进入待确认，尚未执行。原生确认展示真实路径、命令、工作目录、用户/root身份、内容与参数hash。审批绑定冻结参数、一次消费和90秒有效期，模型口头说“同意/完成”不能代替确认。非零退出、超时、取消与未知状态不报告成功。

使用示例：

- “以管理员身份读取 /etc/hosts 的前1024字节。”
- “列出本机 /home/s/Projects 目录。”
- “运行命令 `git status`，工作目录 /home/s/Projects/astra-companion。”
- “以管理员身份运行命令 `id -u`。”——会产生待审批项，点击确认前不会运行。
- 批准并执行后问“执行结果呢？”——读取Core真实回执，不重新执行，也不相信口头完成声明。

确认与回执在 **Astra助手 → 审批**；管理员状态、关闭与停止命令在 **权限** 页。常规操作无需以root运行；系统级访问明确请求管理员身份。

## 开关和生命周期

权限页“停止本机命令”取消本Core启动的命令进程组，保留管理员会话；“关闭管理员通道”同时停止命令并撤销后续root访问。底部停止按钮也会发出命令取消，不只是停止模型和语音。

退出Core或整套Astra会关闭root执行器；管理员会话不跨Core重启或系统重启自动继承。重新开启请在原生权限页点击开启，审核范围后按系统认证提示操作。首次部署会话依据本轮明确授权从终端开启，后续无需安装另一套服务。

彻底停止：

```bash
cd /home/s/Projects/astra-companion
./scripts/stop.sh
```

若要恢复为仅原项目工具：先在权限页关闭管理员，再将`config/host-access.json`的`enabled`改为`false`。这不恢复数据库或旧源码，不切模型。旧`project_*`工具继续保留原范围；新`host_*`通道关闭后不再提供完整文件/命令能力。

## 实现与边界

`host_runtime.py`读取当前用户拥有、不可组/全局写的受控配置。生产配置固定为per_action，未打开session_auto。用户记忆、语音、云模型及项目授权设置保持原值，没有自动导入文件或历史。

root执行器安装在`/usr/local/libexec/astra-companion-admin`，root:root、0755，独立Python隔离模式、仅stdlib，不从用户项目导入root代码。没有添加NOPASSWD sudoers规则、系统级Ollama、常驻systemd服务或登录自启，密码未保存到程序/配置或交给Gemma。

执行器只监听`/run/astra-companion-admin/<uid>/core-<pid>-<startticks>.sock`，通过SO_PEERCRED与PID/startticks绑定唯一Core；其他同UID进程也不能直接使用此socket。session ID防旧会话请求落入新会话，epoch防停止后的迟到执行。界面开启使用pkexec与可取消stdin lease，取消后迟到的系统认证不能重新开启旧请求。终端安装器采用hash核验后的原子安装，并等到真实root socket就绪再报告启用。

写入使用明确的新建或完整旧sha256、临时文件+fsync+原子发布，保留权限/所有者/扩展属性，拒绝最终symlink及多硬链接的隐式替换；高级文件操作可明确提出终端命令供用户审核。文本读写上限32768字节、目录最多200项，读支持offset分页；这限制输出与单次操作大小，不是目录白名单。大文件/binary操作使用明确命令，不把全部文件塞进4K模型上下文。

命令单次最长300秒、输出最多32768字节，脚本经管道传入，不把正文放在argv，使用非阻塞I/O避免长stdin堵住停止。普通命令额外设置NoNewPrivs；root命令经专用通道。Core退出和取消会清理本任务进程组，包括shell先退出的后台子进程。已经提交的文件写入、包管理、由系统服务接管或自行脱离进程组的效果不能靠停止按钮撤回，不能把停止误称为回滚。

完整root命令本身可改变系统、网络和Astra源码，所以这不是对任意root代码的OS沙箱。确认前应核对完整命令。云LLM仍禁用，但经用户批准的主机命令能够访问网络；不能声称所有网络出境被隔离。

命令、写入正文和完整输出只留本Core内存；数据库只保存ID/hash/退出码等执行元数据。重启后的旧输出明确标为不可用，不伪造或自动重跑。当前最多20份完整回执，可在批准后显式查询最新结果。

## 实测证据

- 全套回归：[458通过、0失败、0跳过，typecheck通过](../tests/host_regression_summary.json)，原381项保留。包括37项Core主机、12项独立执行器、18项后端主机及10项新增桌面测试；包含批准后、执行前停止的竞态回归。[完整日志](../tests/host_regression.log)。
- [真实root＋隔离Core五项最终验证](../tests/host_root_live_final_results.json)：UID0、root专属0600文件读写、批准前无写入、退出9不报成功、运行中取消、关闭root后拒绝新root读取。[初次验证](../tests/host_root_live_results.json)保留。审批仅在隔离fixture中模拟，不冒充真人点击或生产审批。
- [生产状态与未执行提案](../tests/host_production_permissions.json)：完整访问与root活跃、per_action；真实`id -u`提案先停pending后作为诊断取消，没有代用户批准运行。保留一条已拒绝的升级自检记录。
- [真实Gemma根权限读取](../tests/host_model_live_fixed_results.json)：自然语言→native结构化host_read→Core→root执行器，读取公开helper首200字节，回复首行。实际工具回执SHA与包含`uid=0/as_root=true/authority=root_broker`的Core原报文匹配。没有运行生产命令或写用户文件。
- [首个失败样本](../tests/host_model_live_results.json)保留：混合“读取文件，不执行命令”曾被误分到旧project通道；修复为保留只读工具、剔除写入/exec后，原请求复测通过。未换模型或参数。
- [安装文件校验](../tests/host_installed_helper.json)、[当前服务与权限状态](../tests/host_final_status.json)、[固定上游基线补丁重建检查](../tests/host_source_repro.json)。原GNOME入口已启动新版，Live2D首帧就绪；没有再请求物理设备人验。
- [最终进程重启后实测](../tests/host_final_read_results.json)：生产Core再次通过root执行器读取公开helper，实际UID0，当前仍为per_action；没有执行命令或写用户文件。

本轮仍固定Gemma，原技术准确性未达标记录保留。开放权限提高可执行范围，不作为模型判断必然正确的证据。
