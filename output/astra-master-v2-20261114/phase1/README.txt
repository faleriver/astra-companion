Astra B00–B39 统一材料工程索引 / 2026-11-14

用途：把现有真实文件统一到可追溯的材料索引，避免再把不同姿态、衣料、手臂或失败候选直接拼在一起。
本目录没有改原始美术、正式桌宠、生产依赖、聊天或记忆；没有生成新姿态。

入口：upperbody_material_project.json
每个姿态包含：来源/元数据 SHA-256、PSD 引用、独立画布及变换、按真实顺序排列的材料层、所属可见材料、实算静态重组结果、明确缺项。
anatomical_anchors 未经测量仍为 null。Q4 的表面代理点保留原记录/误差，不升级为骨骼中心。

实际重新验证：
- 40 个姿态编号全部有记录。
- 32 个姿态具备可编辑静态材料分件，共 42 个视图：Q1 20、Q2 8、Q3 4、Q4 10。
- 42 个视图重新读取 PNG 并按原层序合成，与对应目标的可见 RGBA 一致；透明像素下的 RGB 单独归零后比较。
- 40 份不同内容的 PSD 重新读取并核对 SHA-256 和 RGB/位深/画布文件头。未宣称本轮在 Cubism 实际导入。
- 479 个索引层，其中 449 个当前可见。它们是可见分区、上下文和隐藏参考，不是 479 个合格骨骼部件。
- Q3 7 次与 Q4 46 次旧组合拒绝记录均保留，不被数值通过覆盖。

重要边界：
1. composition_gate.allowed=true 只允许当前同一静态视图的完整、原顺序重组；不能换姿态、换层、改变换或直接放进动画。
2. Q1 服装视图仍有大块未分离上下文；结构图是基础衣参考，不能替换原礼服。
3. Q2 B10–B17 是旧胳膊素材重用的静态工程；B18/B19 后来的独立原服图片已升级登记，但没有因此补齐十姿态独立基础衣、隐藏面或 PSD。
4. Q3 B23/B25/B26/B27 使用后交付的四幅独立素材。其余六姿态的基础衣仍是图板裁片；接触、遮挡、隐藏面未验收。
5. Q4 的 20 份 PSD、163 个可见区和九张独立过渡分镜有实际文件引用；分镜不当作连续动画。Q4 到 Q1 的完整身体配准仍为 null。

2026-11-14 校验加固：
check_material_selection.py 在允许前会重新读取所选视图的源图、目标、可见 PNG、遮罩、所属材料/配准元数据和相关 PSD，计算实际 SHA-256，并与索引保存的冻结值比较。
索引中的 hash_verified=true 只表示建索引时通过，不再作为当前文件未改动的证明。CLI 输出 fresh_source_check 和 UTC checked_at。
upperbody_material_project.json 中的 composition_gate 是建索引当时的结果；当前使用必须经过带 --view 的 CLI 检查，许可只对应 checked_at 时刻。
源文件缺失、大小/内容改变、ZIP 内成员缺失/重复、路径越界或异常均拒绝。ZIP 只读取所需成员，不解压、不重跑全部 698 个文件。
所选元数据里的来源/配准路径只有在 Phase0 冻结清单里有对应条目时才继续读取；旧环境绝对路径不猜测替代。静态检查通过仍不批准动画。

文件：
- historical_asset_versions.json：2,656 条历史 B 相关归档成员引用，按 SHA 保留版本，不将重复内容算新资产。
- compatibility_trials.json：保留 53 次实际拒绝组合和拒绝门禁。
- q2_structure_gap_evidence.json：全 Q2 包中结构命名图的去重索引与实际原说明，区分板上裁片、改色覆盖图与独立绘画。
- verified_source_refs.json：本轮实际重新读取并核对 SHA 的文件；没有只信旧报告。
- validation_summary.json：真实数量、未完成项与失败项。

从主仓库复现：
.runtime/heart-polish-venv/bin/python output/astra-master-v2-20261114/phase1/build_material_index.py
.runtime/heart-polish-venv/bin/python -m unittest discover -s output/astra-master-v2-20261114/phase1 -p 'test_*.py' -v
python3 output/astra-master-v2-20261114/phase1/check_material_selection.py B10 --view clothed-reused-visible
python3 output/astra-master-v2-20261114/phase1/check_material_selection.py B10 --view clothed-reused-visible --mode animation
最后一条预期退出 2：静态材料可重组并不允许直接登记为动画。
