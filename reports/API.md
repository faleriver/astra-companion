# 图像生成接口与费用

这份文档保留此前的接口设计与历史核验。当前工作树设为 `local_only: true`，执行入口使用本地帧导入。[本地制作说明](LOCAL_PRODUCTION.md)

## 当前状态

队列可离线初始化、查询、恢复和导出。生产配置请求 GPT-Image-2.6 Sunburst 以 2048×3072、高质量、高复杂度输出一张透明 PNG。2048×3072 的两边都是 16 的整数倍，总计 6,291,456 像素，长宽比为 3:2，符合官方文档列出的可配置尺寸范围。实际账号可用性、请求耗时、费用和返回的 alpha 仍待一帧实测。服务拒绝此配置时会保留失败记录。[OpenAI 图像生成指南](https://developers.openai.com/api/docs/guides/image-generation#customize-image-output)

每次使用 `POST https://api.openai.com/v1/images/edits`，在 JSON 的 `images` 数组中传送逐一核验 SHA-256 的本机图像。基准 `SOURCE`、两个经审批的母版和计划指定的已批准邻帧按序发送。服务端返回的 `b64_json` 解码后必须是单帧 PNG，满足约定尺寸，且同时包含透明与可见像素。校验通过后只进入视觉待验状态。输入走 API 规定的 data URL，单幅约 15 MiB 为本实现上限。超限文件在提交之前拦住。[OpenAI 图像编辑接口](https://developers.openai.com/api/reference/resources/images/methods/edit)

## 放行与指令

在本目录运行。配置 `OPENAI_API_KEY` 只使用进程环境。正式请求要求设定 `config/generation.json` 的 `budget_usd` 总额和 `daily_budget_usd` 自然日额度，身份锁中的原画哈希以及 `00_IDENTITY/APPROVAL.json` 中两张母版的批准、文件与 SHA-256 都要吻合。相邻帧引用需要经过审核台确认。

```bash
python3 -m factory.queue_cli init
python3 -m factory.queue_cli status
python3 -m factory.queue_cli export
python3 -m factory.queue_cli work --live --frame HEART_001_F0000
```

`--limit` 是单次进程最多处理的帧数，默认 1，可用 `--frame` 或 `--action` 指定。终态错误或不确定响应会结束本次进程的派发。全局并行上限由 SQLite 事务执行，默认 1。请求出发前保留估算额度并记录 Client Request ID。收到响应时另记服务端 Request ID、实际 usage、采用的模型参数与价格、每份参考的 SHA-256、精确提示词和原始返回图的 SHA-256。[OpenAI 请求标识文档](https://developers.openai.com/api/reference/overview#request-ids)

`generation/queue.sqlite3` 保存权威状态，`generation/ledger.jsonl` 为可由 `export` 重新导出的状态、事件和费用明细。每个返回 PNG 与对应回执写入 `frames/<action_id>/<frame_id>/attempt-NNNN.*`。每次返工增加独立编号，旧图和旧账本记录可复查。取消未提交帧立即停发，已发送的请求可能结算，迟到结果按原尝试留档。进程退出后，`recover` 可从完整回执恢复，仅有已发送记录的尝试设为 `uncertain`。限流 429 使用 `Retry-After` 和有上限的指数等待，额度 429 需要处理账户额度。超时、传输中断、服务端异常或响应丢失在人工核对账单后可明确解锁。若核对已实际计费或确认未计费，使用 `resolve FRAME --charged-usd AMOUNT --note EVIDENCE`，确需另发一张时再加 `--retry`。Request ID 用于对账与定位。已结算的失败或取消任务可用 `retry FRAME --reason REASON` 重新排队。

## 费用模型

标准请求的公开单价为每百万文本输入 token 5 美元、每百万图像输入 token 8 美元、每百万图像输出 token 30 美元。每次请求金额估算为 `(文本输入 token × 5 + 图像输入 token × 8 + 图像输出 token × 30) / 1000000` 美元。账本用返回的 usage 计算此金额。缺失用量的请求暂时占用预留额，人工依据实际账单可修改该结算记录。[OpenAI 图像价格](https://developers.openai.com/api/docs/pricing)

默认每次预留 0.50 美元，600 帧各提交一次时相当于 300 美元的规划预留。以下示例只用于验证公式，假设每帧 120 文本输入、5,000 图像输入、14,000 图像输出 token，计算得到 0.4606 美元/帧和 276.36 美元/600 帧。实际尺寸、质量和参考图会影响账号返回的 token。默认额度尚未启用，当前实际请求及费用均为零。提交以北京时间自然日入账，未结算请求保留预留额并计入总预算。领取任务和实际发送前都会检查两条预算。服务端一次请求的实际用量可高于预留额，收到后会按实记账并停发超过余额的后续请求。[OpenAI 图像用量指南](https://developers.openai.com/api/docs/guides/image-generation#cost-and-latency)

## 离线验证

`python3 -m unittest discover -s tests -p test_queue.py -v` 覆盖计划重放、身份和素材哈希、审批前不得引用、额外尝试和旧资产存留、限流冷却、预算、在途取消、超时与进程重启、透明 PNG 验证及模拟 HTTP 载荷。测试在临时目录运行，HTTP 都由测试替身接管。
