# Astra 独立 3D / VRM 预览

这条支线只提供独立的模型检查窗口。**未附带 Astra 3D 模型，也未通过角色验收。** 二维正式桌宠、模型服务、聊天、记忆和权限不受此窗口控制。

```bash
cd /home/s/Projects/astra-companion/.runtime/astra-3d-vrm/experiments/astra-3d-vrm
npm test
npm run build
npm start
```

选择本地资源全部嵌入的 `.vrm`。左边保持图二原画对照，右边显示模型元数据、轻微转头、视线与已有 VRM 表情。默认保留 glTF 作者节点姿态，不调用 normalized T pose，不自动运行内置动画。若作者导出的默认姿态是 T 字，本窗口也会如实显示，需在源工程中制作正确的展示姿态。

这是加载策略，尚未用真实 Astra 模型比对原始 glTF。诊断中的 `sourcePosePreserved` 保持 `null`；加载后抓取的重置基线不算原文件姿态已验证。帧率按实际经过时间统计，动画积分单独限制最大步长，慢帧不会被算成虚高帧率。

翼尾只能从模型实际 bone 节点手动指定；不按名称猜，也不把手臂冒充翼根。演示为小幅骨节点旋转，不能替代长裙、翼膜、尾巴的成套模型和动作制作。皮肤权重、服饰碰撞、次级物理和动作接续均未验收。

输入检查包括 GLB magic/version/size/chunks、VRM 名称与作者、嵌入 BIN、bufferView 边界、贴图解码前尺寸、节点循环和外部 URI。上限 256 MiB，单贴图 8192 像素、总贴图 64 M 像素；不加载外部文件、网络链接或额外压缩解码器。所有模型资源必须在 GLB bufferView 内。界面只显示文本元数据。

Electron 使用独立临时 profile 和 session，禁用 Node integration、启用 context isolation/sandbox、禁止网络访问、弹窗和权限请求。没有通往主应用的 IPC。切换/卸载模型会释放几何体、材质、纹理、ImageBitmap 与 skeleton 资源；这一释放路径仍需真实大模型反复装卸实测。

解析得到的新场景由加载事务独立持有；尺寸、贴图或摄像机准备失败及过期返回时均释放该候选，保留旧模型。只有准备及挂载成功才转移所有权并释放旧模型。模拟回归覆盖失效竞态、准备失败、挂载失败、成功切换和重复卸载；不将模拟测试当作真实 GPU 模型循环测试。

构建读取原图后按已知 SHA-256 校验，只将同字节副本放入本支线 dist，不覆盖原图。开发依赖仅位于本支线目录，启动复用已有 Electron 二进制，不加入二维生产包。

本机已有 Blender：`/home/s/Projects/astra-companion/.runtime/white-dragon-reconstruction/blender-4.5.3-linux-x64/blender`。旧 `astra-jump-guide.blend` 是几何研究，不能当作 Astra 身份模型。下一次收到真正的 VRM/Blender 工程，再做正面身份、展示姿态、侧背、头手、翼尾、长裙和显存检查。

依赖：three 0.187.0、@pixiv/three-vrm 3.5.5、esbuild 0.27.4，版本锁在 package-lock.json。API 以本地已安装源码为依据：VRMLoaderPlugin 的 autoUpdateHumanBones=false、VRMHumanoid 原始骨节点、VRMLookAt、VRMExpressionManager、VRMUtils.deepDispose。

原生空状态烟测：`npm start -- --qa-dir /绝对路径/证据目录`。只截图独立窗口并保存初始化状态，**不构成任何模型通过验收**。
