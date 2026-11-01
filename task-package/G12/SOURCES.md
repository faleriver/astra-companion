# 来源清单与核验范围

外部查询日期：2026-11-01。这里分开列出用户工程事实、公开发布信息和本任务的工程选择，避免把计划写成已实施成果。

## 官方公开资料

**[S1] Ollama 官方 library：Gemma 4 12B QAT**  
https://ollama.com/library/gemma4:12b-it-qat  
核验：标签存在；页面短ID为38044be4f923；约7.2GB；模型详情11.9B、Q4_0；Apache-2.0标注；包含projector；默认temperature=1、top_k=64、top_p=0.95。页面短ID不能替代完整模型digest。这里只用其发布/参数事实，不引用不同尺寸模型的评测推定12B表现。

**[S2] Ollama FAQ**  
https://docs.ollama.com/faq  
核验：本地API上下文覆盖、GPU/CPU/混合状态含义、进程级代理与本地部署相关设置。任务没有采用文档中的系统级安装方式。

**[S3] Ollama thinking controls**  
https://docs.ollama.com/capabilities/thinking  
核验：通过/api/show发现支持的控制；think=false仅在模型支持时请求关闭；thinking与content分字段。没有假设所有模型/所有运行器版本都有完全相同返回。

**[S4] Ollama chat API / show API**  
https://docs.ollama.com/api/chat  
https://docs.ollama.com/api-reference/show-model-details  
核验：model、messages、tools、options、think、keep_alive；响应中的结束原因和时间/token字段；show可返回capabilities及有效模板/renderer/parser元数据。网页示例是接口示例，不能拿其中的Gemma旧许可证文字或8B数字当目标12B的真实详情。

**[S5] Ollama tool calling**  
https://docs.ollama.com/capabilities/tool-calling  
核验：结构化tool_calls与role=tool结果回传。是否真正成功仍需目标模型在本机执行无害/合成测试；文档支持不等于全部工具意图可靠。

**[S6] Ollama running models API**  
https://docs.ollama.com/api/ps  
核验：运行中的模型、digest、size_vram、context_length等诊断字段。API示例数字不是用户机器的实测数值。

**[S7] Ollama CLI**  
https://docs.ollama.com/cli  
核验：pull、list/ls、ps、stop等操作；stop不等于删除磁盘权重。本任务通过项目已有包装器运行，不要求全局PATH配置。

**[S8] Ollama Modelfile parameters**  
https://docs.ollama.com/modelfile  
核验：num_ctx、num_predict、采样参数与模板含义。本次直接用官方包，不手写或替换目标聊天模板。

补充背景：Google Gemma 4 12B Developer Guide  
https://developers.googleblog.com/gemma-4-12b-the-developer-guide/  
官方说明模型的本地部署、代码与多模态定位，但其设备描述不能证明用户8GB显卡全GPU可运行。本任务按CPU/GPU混合且保留原语音链路实施。

## 用户材料

[P1] README(9).md：本机工程、启动入口、Qwen3 4B旧配置和CPU语音、安全边界。  
[P2] TEST_REPORT.md：上一阶段交付记录，包括99项回归与历史人验。本包没有重新运行这些测试。  
[P3] Astra-Companion-AC1-source.tar.gz：本包制作时只读核查现有脚本与model-lock；这些定位可能随本机后续改动变化。  
[P4] AC1_REVIEW.md / AC1_M1_CODEX_TASK.md：上一版审阅与升级建议；本次明确替代其中的选型对照、大范围平台化和长压测要求。

主机资源数值来自用户粘贴的nvidia-smi/free输出，而非网页推算。4K、输出上限、测试数量、10秒体验目标、512MiB资源保护线均为本任务工程约束，不是厂商保证或已测结果。
