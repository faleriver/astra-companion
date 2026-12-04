import { useState } from 'react';
import { FiExternalLink } from 'react-icons/fi';
import type { WebSearchData, WebSearchSource } from '../../../../shared/web-search';
import CopyButton from '../conversation/copy-button';
import './web-search.css';

const searchErrors: Record<string, string> = {
  WEB_SEARCH_UNSAFE_QUERY: '搜索词含本机路径或隐私内容，未发送。',
  WEB_SEARCH_TIMEOUT: '搜索引擎响应超时，请稍后重试。',
  WEB_SEARCH_UNAVAILABLE: '暂时无法连接搜索引擎。',
  WEB_SEARCH_BLOCKED: '搜索引擎暂时拦截了搜索请求，请稍后重试。',
  WEB_SEARCH_RESPONSE_LIMIT: '搜索响应超出可处理大小。',
  WEB_SEARCH_NO_RESULTS: '没有找到可用结果，试试换一组搜索词。',
  WEB_SEARCH_INVALID_RESPONSE: '未收到有效的搜索回执。',
  WEB_FETCH_UNSAFE_URL: '该网址未通过公开安全检查，未读取。',
  WEB_FETCH_TIMEOUT: '读取网页正文超时。',
  WEB_FETCH_BLOCKED: '目标网站拒绝读取正文。',
  WEB_FETCH_UNAVAILABLE: '暂时无法打开目标网页。',
  WEB_FETCH_UNSUPPORTED_TYPE: '该链接不是可读取的网页文本。',
  INVALID_PARAMS: '请输入一行不超过 280 字的搜索词。',
  CORE_OFFLINE: '本地核心服务未连接，暂时无法搜索。',
  USER_ACTIVATION_REQUIRED: '请点击搜索按钮提交搜索词。',
};

export function searchErrorLabel(code: unknown): string {
  return typeof code === 'string' && Object.prototype.hasOwnProperty.call(searchErrors, code)
    ? searchErrors[code] : '网页搜索未完成，请稍后重试。';
}

export function searchReceiptError(content: string): string {
  if (typeof content !== 'string' || content.length > 4096) return searchErrorLabel(null);
  const value = content.replace(/^Error:\s*/, '');
  try { return searchErrorLabel(JSON.parse(value)?.error_code); }
  catch { return searchErrorLabel(value); }
}

function Source({ source, index }: { source: WebSearchSource; index: number }) {
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState('');
  const api = window.astra;
  const canOpen = typeof api?.openWebSource === 'function';
  const open = async () => {
    if (!canOpen || opening) return;
    setOpening(true); setError('');
    try {
      const result = await api.openWebSource(source.url);
      if (!result.ok) setError(result.error_code === 'UNSAFE_WEB_SOURCE'
        ? '此链接未通过公共网址检查。' : '暂时无法在系统浏览器打开此链接。');
    } catch { setError('暂时无法在系统浏览器打开此链接。'); }
    finally { setOpening(false); }
  };
  return <li className="web-search-source">
    <div className="web-search-source-heading"><span aria-hidden="true">{index + 1}</span><strong>{source.title}</strong></div>
    <small className="web-search-domain">{new URL(source.url).hostname}{source.excerpt ? ' · 已读正文' : ''}</small>
    {source.snippet && <p>{source.snippet}</p>}
    <div className="web-search-source-actions">
      {canOpen && <button type="button" disabled={opening} onClick={(event) => {
        if (event.nativeEvent.isTrusted) void open();
      }}><FiExternalLink aria-hidden="true" /> {opening ? '正在打开…' : '在浏览器打开'}</button>}
      <CopyButton label="复制来源" text={[source.title, source.url, source.snippet].filter(Boolean).join('\n')} />
    </div>
    {error && <p role="alert" className="web-search-error">{error}</p>}
  </li>;
}

export default function WebSearchResults({ data }: { data: WebSearchData }): JSX.Element {
  return <div className="web-search-results">
    <div className="web-search-result-summary"><strong>网页来源</strong><small>{data.provider} · {data.results.length} 条结果</small></div>
    <p className="web-search-query">搜索词「{data.query}」</p>
    <small>网页摘要来自公开搜索结果，重要信息请打开来源核实。</small>
    {typeof window.astra?.openWebSource !== 'function' && <p>请在 Astra 桌面版中打开来源。</p>}
    {data.results.length ? <ol aria-label="网页搜索结果">{data.results.map((source, index) =>
      <Source key={`${index}-${source.url}`} source={source} index={index} />)}</ol>
      : <p>没有找到可用结果。</p>}
  </div>;
}
