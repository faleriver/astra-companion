import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { FiChevronRight, FiMessageSquare, FiPlus, FiRefreshCw, FiSearch, FiTrash2, FiX } from 'react-icons/fi';
import { useChatHistory } from '@/context/chat-history-context';
import { useWebSocket } from '@/context/websocket-context';
import { useInterrupt } from '@/hooks/utils/use-interrupt';
import { wsService } from '@/services/websocket-service';
import { historyNavigation } from '@/utils/history-navigation';
import { loadConversation, startNewConversation } from '@/utils/conversation-actions';
import { conversationGroups, conversationRows, filterConversations } from '@/utils/conversation-history';
import './conversation-sidebar.css';

export default function ConversationSidebar({ onNavigate }: { onNavigate?: () => void } = {}): JSX.Element {
  const { historyList, currentHistoryUid, messages } = useChatHistory();
  const { wsState, chatPersistence } = useWebSocket(); const { interrupt } = useInterrupt();
  const navigation = useSyncExternalStore(historyNavigation.subscribe, historyNavigation.getSnapshot);
  const [query, setQuery] = useState('');
  const [ready, setReady] = useState(historyList.length > 0);
  const [listError, setListError] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [deleteNotice, setDeleteNotice] = useState('');
  const [calendarDay, setCalendarDay] = useState(() => new Date());
  const searchRef = useRef<HTMLInputElement>(null);
  const listTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const deletion = useRef<{ uid: string; nonce: string; timer: ReturnType<typeof setTimeout> } | null>(null);
  const onNavigateRef = useRef(onNavigate); onNavigateRef.current = onNavigate;
  const lastMessage = [...messages].reverse().find(message => message.type !== 'tool_call_status');
  const rows = useMemo(() => conversationRows(historyList, currentHistoryUid, lastMessage, calendarDay), [historyList, currentHistoryUid, lastMessage, calendarDay]);
  const filtered = useMemo(() => filterConversations(rows, query), [rows, query]);
  const online = wsState === 'OPEN'; const busy = navigation.pending || deleting !== null;
  const refresh = () => {
    setListError(false);
    if (listTimer.current) clearTimeout(listTimer.current);
    if (!wsService.sendMessage({ type: 'fetch-history-list' })) { setListError(true); return; }
    listTimer.current = setTimeout(() => { setListError(true); setReady(true); }, 8000);
  };
  const finishDeletion = () => {
    if (deletion.current) clearTimeout(deletion.current.timer);
    deletion.current = null;
    setDeleting(null);
  };
  const deleteConversation = (uid: string, title: string) => {
    if (!online || busy || deletion.current || uid === currentHistoryUid || !/^[A-Za-z0-9_-]{1,128}$/.test(uid)) return;
    if (!window.confirm(`删除本机保存的对话“${title}”？`)) return;
    setDeleteNotice('');
    const nonce = crypto.randomUUID();
    if (!wsService.sendMessage({ type: 'delete-history', history_uid: uid, navigation_id: nonce })) return;
    const timer = setTimeout(() => { finishDeletion(); setDeleteNotice('删除结果尚未确认，请刷新对话列表。'); }, 8000);
    deletion.current = { uid, nonce, timer };
    setDeleting(uid);
  };
  useEffect(() => {
    const focus = () => searchRef.current?.focus();
    window.addEventListener('astra-focus-history-search', focus);
    const subscription = wsService.onMessage(message => {
      if (message.type === 'history-list' || message.type === 'new-history-created') {
        setReady(true); setListError(false);
        if (listTimer.current) clearTimeout(listTimer.current);
      }
      if (message.type === 'history-list') setDeleteNotice('');
      const pending = deletion.current;
      if (pending && message.navigation_id === pending.nonce
        && (message.type === 'history-error' || message.type === 'history-deleted' && message.history_uid === pending.uid)) {
        finishDeletion();
        if (message.type === 'history-error') setDeleteNotice('删除结果尚未确认，请刷新对话列表。');
        else if (!message.success) setDeleteNotice('未能删除这段对话，请刷新列表后重试。');
      }
    });
    let wasPending = historyNavigation.getSnapshot().pending;
    const unsubscribe = historyNavigation.subscribe(() => {
      const next = historyNavigation.getSnapshot();
      if (wasPending && !next.pending && !next.error) onNavigateRef.current?.();
      wasPending = next.pending;
    });
    return () => {
      window.removeEventListener('astra-focus-history-search', focus); subscription.unsubscribe(); unsubscribe();
      if (listTimer.current) clearTimeout(listTimer.current);
      if (deletion.current) clearTimeout(deletion.current.timer);
    };
  }, []);
  useEffect(() => {
    const update = () => setCalendarDay(previous => { const now = new Date(); return previous.toDateString() === now.toDateString() ? previous : now; });
    const timer = setInterval(update, 60000); window.addEventListener('focus', update);
    return () => { clearInterval(timer); window.removeEventListener('focus', update); };
  }, []);
  useEffect(() => {
    if (!online) {
      if (listTimer.current) clearTimeout(listTimer.current);
      if (deletion.current) { finishDeletion(); setDeleteNotice('删除结果尚未确认，请重新连接。'); }
      return;
    }
    refresh();
  }, [online]);
  const navigationError = navigation.error === 'HISTORY_STORAGE_ERROR' ? '暂时无法读取本机对话存档。'
    : navigation.error ? navigation.error === 'BACKEND_OFFLINE' ? '连接后即可继续打开对话。' : '对话尚未确认，请重新打开或新建。'
    : navigation.blocked && !busy && online ? '正在确认当前对话…' : '';
  const retentionNote = chatPersistence === true ? '对话保存在本机，重启后可以继续。长期记忆单独管理。'
    : chatPersistence === false ? '对话暂存于内存，重启对话服务后清空。长期记忆单独管理。'
    : '长期记忆与对话记录分开管理。';
  return <section className="conversation-sidebar" aria-label="最近对话">
    <button type="button" className="conversation-new" disabled={!online || busy} onClick={() => startNewConversation(interrupt)}><FiPlus aria-hidden="true" /><span>{busy && navigation.kind === 'new' ? '正在新建…' : '新对话'}</span><kbd>Ctrl N</kbd></button>
    <label className="conversation-search"><FiSearch aria-hidden="true" /><input ref={searchRef} aria-label="搜索对话" placeholder="搜索会话摘要" value={query} onChange={event => setQuery(event.target.value)} />{query && <button type="button" title="清空搜索" aria-label="清空搜索" onClick={() => { setQuery(''); searchRef.current?.focus(); }}><FiX /></button>}</label>
    <div className="conversation-list-heading"><span>最近对话</span><button type="button" title="刷新对话列表" aria-label="刷新对话列表" disabled={!online || busy} onClick={refresh}><FiRefreshCw /></button></div>
    {!online && <p className="conversation-list-note" role="status">对话服务未连接，连接后可打开会话。</p>}
    {navigationError && <p className="conversation-list-note" role="status">{navigationError}</p>}
    {listError && <p className="conversation-list-note" role="status">暂未取得列表，请连接后刷新。</p>}
    {deleteNotice && <p className="conversation-list-note" role="status">{deleteNotice}</p>}
    <nav className="conversation-history-list" aria-label="对话列表" aria-busy={busy}>
      {filtered.length ? conversationGroups.map(group => {
        const items = filtered.filter(row => row.group === group); if (!items.length) return null;
        return <div className="conversation-history-group" key={group}><h3>{group}</h3>{items.map(row => <div className="conversation-history-row" key={row.uid}><button type="button"
          className={`conversation-history-item ${row.uid === currentHistoryUid ? 'selected' : ''}`}
          aria-current={row.uid === currentHistoryUid ? 'page' : undefined} disabled={!online || busy}
          title={row.preview || '空白对话'} onClick={() => { if (row.uid !== currentHistoryUid || navigation.blocked) loadConversation(row.uid, interrupt); }}>
          <FiMessageSquare aria-hidden="true" /><span>{row.title}</span>{busy && navigation.targetUid === row.uid ? <span className="conversation-opening">打开中</span> : row.uid === currentHistoryUid ? <FiChevronRight className="conversation-current" aria-hidden="true" /> : null}
        </button>{chatPersistence === true && <button type="button" className="conversation-delete"
          aria-label={`删除对话 ${row.title}`} title={row.uid === currentHistoryUid ? '切换对话后删除' : '删除对话'}
          disabled={!online || busy || row.uid === currentHistoryUid} onClick={() => deleteConversation(row.uid, row.title)}>
          <FiTrash2 aria-hidden="true" />
        </button>}</div>)}</div>;
      }) : <div className="conversation-list-empty"><FiMessageSquare aria-hidden="true" /><strong>{query ? '没有找到相关对话' : !online ? '连接后查看对话' : ready ? '从一段新对话开始' : '正在读取对话…'}</strong><p>{query ? '搜索仅匹配列表中的最近内容。' : online ? '已有对话会显示在这里。' : '连接恢复后，再重新取得对话列表。'}</p></div>}
    </nav>
    <p className="conversation-retention-note">{retentionNote}</p>
  </section>;
}
