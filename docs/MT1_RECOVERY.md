# MT1 新特性关闭与恢复

这里只调整 `config/mt1.json` 的新特性开关。固定 Gemma 模型、源码、用户记忆、审批与项目授权不回退；绝不恢复旧数据库。真实用户的 `enable_memory` 是独立的同意开关，启用 MT1 的记忆能力不会替用户打开它。

在 `/home/s/Projects/astra-companion` 执行：

```bash
# 默认只预检，没有 --apply 不写文件、不重启
python3 scripts/mt1-features.py --disable all

# 关闭两项新特性，保留 Gemma 普通聊天
python3 scripts/mt1-features.py --disable all --apply

# 分别关闭记忆增强或深入模式
python3 scripts/mt1-features.py --disable memory --apply
python3 scripts/mt1-features.py --disable thinking --apply

# 重新启用能力；用户记忆同意状态仍保持原值
python3 scripts/mt1-features.py --enable all --apply
```

应用时仅停止并重启本工程能够核实 PID 与启动身份的服务；发现同端口的外部服务会拒绝，不停止外部进程。关闭所有特性时也可修复损坏或缺失的 MT1 配置；符号链接或不属于当前用户的文件一律拒绝。原特性配置保存在 `.runtime/mt1/feature-history/`，其中没有用户数据库副本。

禁用后，深入入口不可用，下一轮继续使用 `think:false`、4K、768 生成预算；记忆召回为空。已有记忆仍可在权限允许的管理界面查看、删除、导出。未迁移的旧库可在特性关闭时按兼容方式启动，已经迁移的库保持新版本。不要使用历史 G12/Q9 整套回退脚本来关闭 MT1。

记忆删除会移除当前库中的正文及依赖摘要。迁移前的一致备份、此前手动导出或系统备份独立存在，不由一次条目删除自动改写；本工具不会把这些备份恢复回来。请按隐私文档管理备份。

本机实际关闭、普通请求、重新启用和数据状态核对的结果见 `MT1_DEPLOY_REPORT.md`；本文件中的命令本身不构成验收证据。
