import { useRef, useState } from 'react';
import { FiSearch } from 'react-icons/fi';
import { parseWebSearchData, webSearchQuery, webSearchQueryLimit, type WebSearchData } from '../../../../shared/web-search';
import WebSearchResults, { searchErrorLabel } from './web-search-results';

export default function WebSearchPanel({ available }: { available: boolean }): JSX.Element {
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [results, setResults] = useState<WebSearchData | null>(null);
  const running = useRef(false);
  const api = window.astra;
  const ready = typeof api?.webSearch === 'function';
  const search = async () => {
    if (!ready || !available || running.current) return;
    const requested = webSearchQuery(query);
    if (!requested) return;
    running.current = true;
    setBusy(true); setError(''); setResults(null);
    try {
      const reply = await api.webSearch({ query: requested });
      if (!reply.ok) { setError(searchErrorLabel(reply.error_code)); return; }
      const data = parseWebSearchData(reply.data);
      if (!data || data.query !== requested) { setError(searchErrorLabel('WEB_SEARCH_INVALID_RESPONSE')); return; }
      setResults(data);
    } catch { setError(searchErrorLabel(null)); }
    finally { running.current = false; setBusy(false); }
  };
  if (!ready) return <p>网页搜索仅在 Astra 桌面版可用。</p>;
  return <section className="web-search-panel" aria-busy={busy}>
    <form className="web-search-form" onSubmit={(event) => event.preventDefault()}>
      <label htmlFor="astra-web-search-query">搜索词</label>
      <p id="astra-web-search-consent">通过本机 SearXNG 聚合搜索公开信息（DuckDuckGo 兜底）；私密文件请在本机聊天中处理。</p>
      <div className="web-search-input">
        <input id="astra-web-search-query" aria-describedby="astra-web-search-consent" type="search"
          value={query} maxLength={webSearchQueryLimit} placeholder="输入要查询的公开信息"
          onChange={(event) => setQuery(event.target.value)} disabled={busy} />
        <button type="submit" disabled={!available || busy || !webSearchQuery(query)}
          onClick={(event) => { if (event.nativeEvent.isTrusted) void search(); }}>
          <FiSearch aria-hidden="true" /> {busy ? '正在搜索…' : '搜索'}
        </button>
      </div>
    </form>
    {!available && <p>连接本地核心服务后即可搜索。</p>}
    {busy && <p role="status">正在等待搜索引擎返回结果…</p>}
    {error && <p role="alert" className="web-search-error">{error}</p>}
    {results && <WebSearchResults data={results} />}
  </section>;
}
