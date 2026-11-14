Astra V2 Phase 0 — 2026-11-14 本机资产冻结与事实清单

这份输出只证明来源、字节完整性、坐标合同和旧证据保留，不代表素材已绑定或连续动画已验收。
已读取 root / desktop / backend 的 Git 状态，没有修改源码、原图、用户配置或历史证据。

实际冻结：5843 个文件（含重复版本/外层下载包），5209 个不同 SHA256。
58 个历史 ZIP 路径对应 50 个不同内容；10973 个成员已逐个读取 SHA256 和 CRC，无错误。
archive_members.jsonl 记录成员级来源；content_aliases.json 记录同字节别名，不按文件名强行合并。

核心文件：
canonical_identity_source.json — 运行原图与归档原图 RGBA 完全相同；字节 hash 差异已区分。
asset_manifest.json / archive_manifest.json / asset_version_map.json — 文件/版本/内容清单。
component_ownership.json — 部件归属与禁止联动合同；尚未实现的挂点保持 null。
coordinate_manifest.json — 原图、运行裁切、C00、Q1、手臂、手、面部与 Q4 坐标。
compatibility_manifest.json — 保留 Q1 有限静态组合、Q3 拒收、Q4 46 次拒收。
test_evidence_manifest.json — 本次新验证和历史结果分开记录。
task_tracker.json — V2 全部阶段与 3D 的 167 条记录，分别跟踪素材/实现/单项测试/实机状态。

关键结论：
1. 原画 906×1400；运行裁切 xywh=[0,21,903,1379] 得到 903×1379。
   C00 包的相同四数字却是 xyxy，得到 903×1358。两者共同原点相同，覆盖高度不同。
   正式 renderer 和比心使用正确运行裁切；托掌只用共同原点的上半身局部 patch。
   未发现该 21 行差异导致当前身体尺寸跳变，但禁止未来把 C00 整图拉伸成运行尺寸。
2. Q1/腿脚统一画布 1200×1800，原图偏移 [147,180]。
3. 手部 P00–P11 与额外视角存在；P12–P16 在原合同明确为预留缺失，不得登记已完成。
4. Q2 已有 8 份可编辑 PSD，但复用旧手臂/可见服装区，不等于独立十姿态基础结构完成。
5. C00–C51 是 52 条状态规划；原包记录已通过服饰 corrective 为 0。
6. 读取 Q4 七份旧兼容报告，实际 SHA 全部与历史记录一致，46 次拒收未覆盖。

可复现：
python3 freeze_assets.py
python3 build_contracts.py
python3 -m unittest -v test_coordinate_contract.py

最后一项 9 个针对性测试通过：歧义裁切拒绝、画布不匹配拒绝、同原点不拉伸、
原图/Q1/手臂腕位往返、C00 缺失底部区域拒绝、未知骨点保持 null、非有限输入拒绝。
重跑会更新此目录的派生清单，不改来源。归档检查可有较大磁盘读取量。
