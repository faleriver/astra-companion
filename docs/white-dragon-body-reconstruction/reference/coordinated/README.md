# 白龙协同镜头的 Blender 参考

`white-dragon-coordinated-reference.blend` 沿用原画登记相机和 53 骨人体，加入可编辑的胸衣、飘袖、腕环、前后裙、鞋壳、鞋跟、尾和翼。使用时间轴的 K0 至 K5 标记比较同一镜头的换重、屈膝、致意和收势。A 相机保留 903×1379 的原画裁切，B 相机可查看体积和挂点。通过 A 相机的 Background Images 可查看工程内嵌的原画裁切。

| 姿态 | 秒 | 腿 | 臂 |
| --- | ---: | ---: | ---: |
| K0 | 0 | 0 | 0 |
| K1 | 0.6 | 0.30 | 0 |
| K2 | 1.2 | 1 | 0.12 |
| K3 | 1.8 | 0.64 | 1 |
| K4 | 2.8 | 0.08 | 0.15 |
| K5 | 3.8 | 0 | 0 |

袖根从上臂取位移，飘袖余韵通过可编辑修形给出。腕环取独立手腕骨。胸衣和后裙分别在胸背到骨盆、骨盆到静止拖尾之间渐变权重。前裙开衩的修形由屈膝权重驱动。鞋壳、鞋跟与各自的鞋底接触标记共享一根足骨，三个接触点分别保留原画登记位置。尾根和翼根由骨盆和胸背独立承载，隐藏连接及深度按现有视图推定。

`K0-gray.png` 至 `K5-gray.png` 是同相机、同画幅的灰模证据。`K3-diagnostic.exr` 包含该次渲染的 Object Index、Depth 和 Normal 通道，`coordinated-reference.json` 对应对象编号、可见性、根点、投影鞋底接触点和全部关键姿态。鞋底标记可在工程中显示，默认藏于成图。生成素材可引用这些数据审查结构，适用的控制方式取决于具体工具的接口。

灰模支持原画方向的装配和可见关系审查。轮廓深度、被遮挡形体和鞋壳厚度为推定，袖裙响应为手工修形。接触代理服务于姿态检查，衣褶、链饰、角色面部与服装原画的最终细节仍由二维证据审查。

从项目根目录，用 Blender 4.5 重新生成。去掉 `--with-passes` 可省去 EXR，改用 `--scene-only` 可只生成工程和测量数据。

```bash
blender --background docs/white-dragon-body-reconstruction/reference/white-dragon-anatomy.blend \
  --threads 4 --python-exit-code 1 \
  --python tests/build_white_dragon_coordinated_reference.py -- \
  docs/white-dragon-body-reconstruction/reference/coordinated --with-passes
```

人台来源、原画裁切和接点登记见[人体参考说明](../README.md)。
