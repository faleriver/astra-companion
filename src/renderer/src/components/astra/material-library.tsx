import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { FiArchive, FiArrowLeft, FiDownload, FiFile, FiFileText, FiFilm, FiFolder, FiImage, FiPlay, FiSearch } from 'react-icons/fi';
import type { MaterialLibraryItem, MaterialLibraryKind, MaterialLibraryPage, MaterialLibraryPreview } from '../../../../shared/material-library';
import { useCharacterMotion } from '@/hooks/utils/use-character-motion';
import { useGenerationSession } from '@/hooks/utils/use-generation-session';
import { characterModelPreferences } from '@/utils/character-model';
import { approvedAstraCubism, astraCubismPreference } from '@/utils/astra-cubism-release';
import { generationSession } from '@/utils/generation-session';
import { whiteDragonShows } from '@/utils/white-dragon-shows';
import './material-library.css';

// Mounted only by the native AstraPanel after its window.astra availability guard.
const kinds = {
  image: { label: '图片', icon: FiImage }, video: { label: '录像', icon: FiFilm },
  text: { label: '文档', icon: FiFileText }, archive: { label: '归档包', icon: FiArchive },
  file: { label: '源文件', icon: FiFile },
} as const;
const actionIds = new Set(whiteDragonShows.map(action => action.id));
const number = new Intl.NumberFormat('zh-CN');
const pageSize = 24;
const statusLabels = { static: '静态绘画', reference: '参考 / 候选', source: '源文件', recording: '历史录像' };
const statusLabel = (entry: MaterialLibraryItem) => statusLabels[entry.status ?? 'source'];
const messages: Record<string, string> = {
  MATERIAL_NOT_READY: '素材索引还未导入。',
  MATERIAL_TARGET_EXISTS: '这个文件名已经存在，请换一个新文件名另存；原文件未改动。',
  MATERIAL_NOT_AVAILABLE: '暂时无法读取这个素材。你可以在文件管理器中查看原件位置。',
  MATERIAL_PREVIEW_UNSUPPORTED: '这种格式可通过原文件查看。',
  MATERIAL_TOO_LARGE: '文件较大，可查看原件或导出包内文件。',
  MATERIAL_MISSING: '原文件已移动或暂时无法读取。',
  MATERIAL_UNSUPPORTED: '这种格式可通过原文件查看。',
  USER_ACTIVATION_REQUIRED: '请直接点击按钮重试。',
};
const message = (code?: string) => messages[code ?? ''] ?? messages.MATERIAL_NOT_AVAILABLE;

function fileSize(bytes: number): string {
  if (bytes >= 2 ** 30) return `${(bytes / 2 ** 30).toFixed(1)} GB`;
  if (bytes >= 2 ** 20) return `${(bytes / 2 ** 20).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function MaterialTile({ entry, select }: { entry: MaterialLibraryItem; select(): void }): JSX.Element {
  const tile = useRef<HTMLButtonElement>(null);
  const [thumbnail, setThumbnail] = useState('');
  const Icon = kinds[entry.kind].icon;
  useEffect(() => {
    const node = tile.current;
    if (!node || !entry.hasThumbnail) return;
    let alive = true;
    const observer = new IntersectionObserver(([visible]) => {
      if (!visible.isIntersecting) return;
      observer.disconnect();
      void window.astra!.materialPreview({ id: entry.id, thumbnail: true }).then(result => {
        if (alive && result.ok && result.data?.kind === 'image') setThumbnail(result.data.dataUrl);
      }).catch(() => {});
    }, { rootMargin: '100px' });
    observer.observe(node);
    return () => { alive = false; observer.disconnect(); };
  }, [entry.id, entry.hasThumbnail]);
  return <button ref={tile} type="button" className="material-tile" onClick={select} title={entry.member || entry.label}>
    {thumbnail ? <img src={thumbnail} alt="" onError={() => setThumbnail('')} /> : <span className="material-file-icon"><Icon aria-hidden="true" /></span>}
    <span className="material-tile-copy"><strong>{entry.label}</strong>
      <small>{entry.group} · {statusLabel(entry)}</small>{(entry.duplicateCount ?? 1) > 1 && <small>{entry.duplicateCount} 个来源 · 相同内容</small>}</span>
  </button>;
}

function MaterialDetail({ entry, back, openArchive, openDuplicates }: { entry: MaterialLibraryItem; back(): void; openArchive(): void; openDuplicates(): void }): JSX.Element {
  const root = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<MaterialLibraryPreview>();
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState(false);
  const [loading, setLoading] = useState(false);
  const { mode, reducedMotion } = useCharacterMotion();
  useGenerationSession();
  const { model } = useSyncExternalStore(characterModelPreferences.subscribe, characterModelPreferences.getSnapshot);
  const originalPlayback = useSyncExternalStore(astraCubismPreference.subscribe, astraCubismPreference.getSnapshot);
  useEffect(() => { root.current?.closest('.astra-body')?.scrollTo({ top: 0 }); }, [entry.id]);
  const canBrowse = entry.kind === 'archive' && !entry.member;
  const action = entry.runtimeStatus === 'linked' && entry.action === 'palm-explain' && actionIds.has(entry.action) ? entry.action : undefined;
  const clip = action;
  const canPlay = model === 'white-dragon' && (!approvedAstraCubism || originalPlayback)
    && mode !== 'off' && !reducedMotion && !generationSession.isBusy();
  useEffect(() => {
    if (!['image', 'video', 'text'].includes(entry.kind)) return;
    let alive = true;
    setLoading(true);
    void window.astra!.materialPreview({ id: entry.id }).then(result => {
      if (!alive) return;
      if (result.ok && result.data) setPreview(result.data);
      else setNotice(message(result.error_code));
    }).catch(() => { if (alive) setNotice(message()); }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [entry.id, entry.kind]);

  const reveal = async () => {
    const result = await window.astra!.materialReveal(entry.id).catch(() => undefined);
    if (!result?.ok) setNotice(message(result?.error_code));
  };
  const exportMember = async () => {
    setPending(true);
    try {
      const result = await window.astra!.materialExport(entry.id);
      if (!result.ok) setNotice(message(result.error_code));
      else if (result.data?.saved) setNotice('原文件已保存。');
    } catch { setNotice(message()); }
    finally { setPending(false); }
  };

  return <div ref={root} className="material-detail">
    <button type="button" className="material-back" onClick={back}><FiArrowLeft aria-hidden="true" />返回素材列表</button>
    <h3>{entry.label}</h3>
    <p className="material-meta">{entry.group} · {kinds[entry.kind].label} · {fileSize(entry.size)}</p>
    <div className="material-badges"><span>{statusLabel(entry)}</span><span>{action ? '有关联桌宠动作' : '尚未登记运行兼容'}</span></div>
    <p className="material-note">{entry.expression ? '固定视角静态表情，尚未用于实时语音，不影响聊天口型与眨眼。'
      : action ? '静态素材与桌宠动作分开保留；下方可试播当前已接入的关联动作。' : entry.description}</p>
    {preview?.sourceChanged && <p className="material-notice" role="status">原件已更新，当前预览与冻结记录不同。</p>}
    {loading && <p role="status">正在读取预览…</p>}
    {notice && <p className="material-notice" role="status">{notice}</p>}
    {preview?.kind === 'image' && <img className="material-preview" src={preview.dataUrl} alt={entry.label}
      onError={() => { setPreview(undefined); setNotice('图片无法解码，可定位原文件查看。'); }} />}
    {preview?.kind === 'video' && <video className="material-preview" src={preview.dataUrl} controls playsInline preload="metadata"
      aria-label={entry.label} onError={() => { setPreview(undefined); setNotice('录像无法解码，可定位原文件查看。'); }} />}
    {preview?.kind === 'text' && <><pre className="material-text">{preview.text}</pre>{preview.truncated && <small>预览仅显示文档开头。</small>}</>}
    <div className="material-actions">
      {clip && <button type="button" className="material-play" disabled={!canPlay} onClick={event => {
        if (!event.isTrusted || !canPlay || generationSession.isBusy()) return;
        window.dispatchEvent(new CustomEvent('astra-original-dragon-action', { detail: clip }));
        setNotice('已发送到桌宠。');
      }}><FiPlay aria-hidden="true" />播放关联桌宠动作</button>}
      {(entry.duplicateCount ?? 1) > 1 && <button type="button" onClick={openDuplicates}>查看 {entry.duplicateCount} 个来源</button>}
      {canBrowse && <button type="button" onClick={openArchive}><FiArchive aria-hidden="true" />浏览包内素材</button>}
      <button type="button" onClick={event => { if (event.isTrusted) void reveal(); }}><FiFolder aria-hidden="true" />{entry.member ? '定位归档包' : '定位原文件'}</button>
      {entry.member && <button type="button" disabled={pending} onClick={event => { if (event.isTrusted) void exportMember(); }}>
        <FiDownload aria-hidden="true" />{pending ? '正在导出…' : '导出包内原件'}</button>}
    </div>
    {clip && !canPlay && <small>{generationSession.isBusy() ? '语音或回复结束后可预览动作。' : '启用白龙原画与角色动作后可播放。'}</small>}
    <details className="material-source-details"><summary>来源与制作信息</summary>
    <dl className="material-provenance">
      <dt>原件来源</dt><dd>{entry.sourceLocation}</dd>
      <dt>画布</dt><dd>{entry.canvas ? `${entry.canvas[0]} × ${entry.canvas[1]} px` : '未测量 / 不适用'}</dd>
      <dt>坐标与配准</dt><dd>{entry.coordinateSpace ?? '未登记'}<small>{entry.coordinateNote ?? '无经核实的通用变换，未知锚点保持为空。'}</small></dd>
      <dt>冻结 SHA-256</dt><dd>{entry.sha256 ?? '未记录'}</dd>
      {preview?.actualSha256 && <><dt>当前 SHA-256</dt><dd>{preview.actualSha256}</dd></>}
    </dl>
    </details>
  </div>;
}

export default function MaterialLibrary(): JSX.Element {
  const [featured, setFeatured] = useState(true);
  const [group, setGroup] = useState('');
  const [kind, setKind] = useState<MaterialLibraryKind | ''>('');
  const [query, setQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [duplicates, setDuplicates] = useState<MaterialLibraryItem>();
  const [archive, setArchive] = useState<MaterialLibraryItem>();
  const [selected, setSelected] = useState<MaterialLibraryItem>();
  const [page, setPage] = useState<MaterialLibraryPage>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    const timer = window.setTimeout(() => {
      void window.astra!.materialList({ featured: archive || duplicates || query.trim() ? false : featured,
        group: group || undefined, kind: kind || undefined, query: query.trim() || undefined,
        archiveId: archive?.id, duplicateOf: duplicates?.id, offset, limit: pageSize }).then(result => {
        if (!alive) return;
        if (result.ok && result.data) setPage(result.data);
        else { setPage(undefined); setError(message(result.error_code)); }
      }).catch(() => { if (alive) { setPage(undefined); setError(message()); } })
        .finally(() => { if (alive) setLoading(false); });
    }, query ? 160 : 0);
    return () => { alive = false; clearTimeout(timer); };
  }, [archive, duplicates, featured, group, kind, offset, query, retry]);

  if (selected) return <MaterialDetail key={selected.id} entry={selected} back={() => setSelected(undefined)} openArchive={() => {
    setArchive(selected); setDuplicates(undefined); setSelected(undefined); setOffset(0); setQuery(''); setGroup(''); setKind('');
  }} openDuplicates={() => { setDuplicates(selected); setArchive(undefined); setSelected(undefined); setOffset(0); setQuery(''); setGroup(''); setKind(''); }} />;
  const rangeEnd = page && Math.min(page.total, page.offset + page.entries.length);
  return <div className="material-library" aria-busy={loading}>
    <p className="material-note">同一内容的重复文件自动合并，来源全部保留。图片、候选与已接入动作分别标明；只按需读取本页预览。</p>
    {archive || duplicates ? <><button type="button" className="material-back" onClick={() => {
      setArchive(undefined); setDuplicates(undefined); setOffset(0); setQuery(''); setKind(''); setFeatured(false);
    }}><FiArrowLeft aria-hidden="true" />返回全部素材</button><h3>{archive?.label ?? `${duplicates?.label} · 相同内容的来源`}</h3></> :
      <div className="material-switch" role="group" aria-label="素材范围">
        <button type="button" aria-pressed={featured && !query.trim()} onClick={() => { setFeatured(true); setQuery(''); setOffset(0); }}>常用素材</button>
        <button type="button" aria-pressed={!featured || Boolean(query.trim())} onClick={() => { setFeatured(false); setOffset(0); }}>全部素材</button>
      </div>}
    <div className="material-search"><FiSearch aria-hidden="true" /><input type="search" aria-label="搜索素材" value={query} maxLength={120}
      placeholder={archive ? '搜索包内文件' : duplicates ? '搜索来源名称' : '搜索素材名称、编号或动作'} onChange={event => { setQuery(event.target.value); setOffset(0); }} /></div>
    <div className="material-filters">
      {!archive && !duplicates && <select aria-label="素材分类" value={group} onChange={event => { setGroup(event.target.value); setOffset(0); }}>
        <option value="">所有分类</option>
        {page?.groups.map(item => <option key={item.group} value={item.group}>{item.group}</option>)}
      </select>}
      <select aria-label="文件类型" value={kind} onChange={event => { setKind(event.target.value as MaterialLibraryKind | ''); setOffset(0); }}>
        <option value="">所有类型</option>
        {Object.entries(kinds).map(([key, value]) => <option key={key} value={key}>{value.label}</option>)}
      </select>
    </div>
    {loading ? <p className="material-meta" role="status">正在读取素材索引…</p> : error ?
      <div role="status"><p>{error}</p><button type="button" onClick={() => setRetry(value => value + 1)}>重试</button></div> : page && <>
        <p className="material-meta" role="status">{page.total ? `${number.format(page.offset + 1)}–${number.format(rangeEnd ?? 0)} / ${number.format(page.total)} 项` : '没有匹配的素材'}
          {!archive && !duplicates && ` · ${number.format(page.totalUnique)} 份不同内容 / ${number.format(page.totalCatalog)} 个来源`}</p>
        <div className="material-grid">{page.entries.map(entry => <MaterialTile key={entry.id} entry={entry} select={() => setSelected(entry)} />)}</div>
        {page.total > page.limit && <div className="material-pagination" role="group" aria-label="素材分页">
          <button type="button" disabled={page.offset === 0} onClick={() => setOffset(Math.max(0, page.offset - page.limit))}>上一页</button>
          <button type="button" disabled={page.offset + page.limit >= page.total} onClick={() => setOffset(page.offset + page.limit)}>下一页</button>
        </div>}
      </>}
  </div>;
}
