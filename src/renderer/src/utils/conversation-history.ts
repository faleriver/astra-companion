import type { HistoryInfo } from '@/context/websocket-context';
import { chatBlocks, inlineParts, proseBlocks } from './chat-format';

export interface ConversationRow { uid: string; title: string; preview: string; searchText: string; timestamp: string | null; group: string; order: number; }
export const conversationGroups = ['今天', '昨天', '近 7 天', '更早', '其他日期'];
export function conversationPreview(content: string): string {
  const plainInline = (text: string) => inlineParts(text).map(part => part.text).join('');
  return chatBlocks(content).flatMap(block => block.kind === 'code' ? [block.code]
    : proseBlocks(block.text).flatMap(part => part.kind === 'list'
      ? part.items.map(item => plainInline(item.text)) : [plainInline(part.text)]))
    .join(' ').replace(/\s+/g, ' ').trim();
}
function timestamp(value: string | null | undefined): number | null {
  if (!value) return null;
  const time = new Date(value).getTime(); return Number.isFinite(time) ? time : null;
}
export function conversationRows(histories: HistoryInfo[], currentUid: string | null, latest: {content: string; timestamp: string} | undefined, now = new Date()): ConversationRow[] {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime();
  const week = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6).getTime();
  const seen = new Set<string>();
  return histories.filter(row => { if (!row.uid || seen.has(row.uid)) return false; seen.add(row.uid); return true; }).map(row => {
    const message = row.uid === currentUid && latest ? latest : row.latest_message;
    const content = message?.content || '';
    const preview = conversationPreview(content);
    const searchText = content.replace(/\s+/g, ' ').trim();
    const time = timestamp(message?.timestamp) ?? timestamp(row.timestamp);
    const group = time === null || time >= tomorrow ? '其他日期' : time >= today ? '今天' : time >= yesterday ? '昨天' : time >= week ? '近 7 天' : '更早';
    return { uid: row.uid, title: preview ? preview.slice(0, 72) : '新对话', preview, searchText,
      timestamp: time === null ? null : new Date(time).toISOString(), group, order: time ?? -1 };
  }).sort((a, b) => b.order - a.order);
}
export function filterConversations(rows: ConversationRow[], query: string): ConversationRow[] {
  const term = query.trim().toLocaleLowerCase();
  return term ? rows.filter(row => row.searchText.toLocaleLowerCase().includes(term) || row.preview.toLocaleLowerCase().includes(term) || row.title.toLocaleLowerCase().includes(term)) : rows;
}
export function messageTime(value: string): { label: string; full: string; iso?: string } {
  const time = timestamp(value);
  if (time === null) return { label: '时间未提供', full: '' };
  const date = new Date(time);
  return { label: date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }), full: date.toLocaleString('zh-CN'), iso: date.toISOString() };
}
