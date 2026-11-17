# Astra Extreme Frame Factory

独立工作树 `work/astra-extreme-frame-factory`。施工令负责定义生产目标，随附交接档案用于追溯历史设计、本机工程及过去的验收限制。

## 查阅

- [输入与母版审计](00_IDENTITY/MASTER_QA.md) · [母版对照](00_IDENTITY/MASTER_REVIEW.html)
- [六动作的分镜与坐标说明](motion_design/README.md) · [逐帧任务](generation/jobs/batch01.jsonl)
- [母版选优、可编辑补绘和锁定后的关键画](reports/MASTER_VISUAL_LOCK.md)
- [六动作试片、当前返修与母版对照](reports/BUILTIN_BATCH01_SIX_ACTIONS.md)
- [比心精修、抱臂及展翼试带](reports/BUILTIN_ACTIONS_03.md)
- [比心补画与连贯度对照](reports/BUILTIN_HEART_02.md) · [比心首批新画](reports/BUILTIN_HEART_01.md) · [正式批次交付报告](ASTRA_EXTREME_BATCH01/FINAL_REPORT.md)

## 本机审核

从此工作树运行。安装依赖时可使用项目自己的虚拟环境。普通审核、生产编排和打包只依赖 Pillow。重做 PSD / ORA 读回时另外需要 psd-tools。FFmpeg 用于完整动作的选配视频输出。

```bash
python3 -m factory.motion --check
python3 -m factory.queue_cli init
python3 -m factory.queue_cli status
python3 -m factory.review --port 8765
```

在 [本机工作台](http://127.0.0.1:8765/) 按动作打开计划和图片，空槽显示当前状态。可以核对正式原画、放大局部、以 24 FPS 目标速率播放和逐帧查看。审核记录绑定实际 PNG 的 SHA-256。修复请求记录缺陷并以新尝试编号保存。工具将相同可见像素的平移、镜像和文件重复列为问题，自动相似度及邻帧诊断辅助人工确认。身体结构、服饰、身份与时间连续性的人工判定逐项留档。

## 生产和出包

六个动作的制作画布固定为 2048×3072，24 FPS。图二原画为身份依据。用户委托选优后，D4 正面和 A 原姿作为制作参考绑定注册 PNG 和 SHA-256。按用户确认，由 ChatGPT 内置工具生成整张关键画和中间画，在本机配准并组装。独立付费 API 的调度开关继续关闭。[母版批准与结构记录](00_IDENTITY/APPROVAL.json)

从全身关键画开始审核，并使用相邻已检查的图作中间画参考。头、手、脚、肩臂、服饰和翼尾在画面里分别验收，动画的重心、接触、姿态与遮挡在时间线上验收。通过后用 `factory.queue_cli local-references` 核查当前参考文件，用 `import-local` 提交带有源文件和制作方法记录的本地透明 PNG。[首批生图与组装说明](reports/BUILTIN_HEART_01.md)

```bash
python3 -m factory.queue_cli export
python3 -m factory.export
python3 -m factory.export --video
```

出包只发布逐项审核通过且文件哈希相符的帧。完整动作才生成 24 FPS 播放清单或视频。输出包括角色源图层、候选、六段时间线、生成状态、测试与费用、被退回的尝试记录、清单和 SHA-256。当前出包为预生产阶段，动作目录中收录计划。

## 扩到 2,400、5,000、10,000 帧

动作源 JSON 与逐帧任务分离。后续批次采用唯一动作 ID、独立批次目录及固定任务清单。每个活动批次使用独立 SQLite 账本与完整配置快照。已绑定队列会拒绝另一份计划，已提交或通过的任务可按账本恢复。每个账号需要在批次之间分配额度，同一活动队列内由每日、总额和并发限流约束。不同批次可用同一工作树中的工厂代码分别启动。全量检验按动作和成批文件处理，播放使用有界预览缓存，完整 PNG 与回执保存在逐帧目录。扩展批次以真实可审核的动作产能推进。[动作时间轴生成方式](motion_design/README.md)

## 复核

```bash
python3 -m unittest discover -s tests -v
python3 -m factory.identity --archive '/home/s/图片/Astra-WhiteDragon-Original-and-Layers.zip'
python3 -m factory.editable_master
```
