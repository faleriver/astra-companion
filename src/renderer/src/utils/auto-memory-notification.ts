import type { AstraAPI, AstraState } from '../../../shared/astra';
import { toaster } from '@/components/ui/toaster';
import { generationSession, type AutoMemoryReceipt } from './generation-session';
import { historyNavigation } from './history-navigation';
import { sessionMemoryControls } from './session-memory';

const prefix = 'astra-auto-memory-';
const notified = new Set<string>();
let noticeEpoch = 0;

function currentSession(): string | null {
  const memory = sessionMemoryControls.getSnapshot();
  if (!memory.confirmed || memory.pending || memory.blocked || historyNavigation.getSnapshot().blocked) return null;
  return memory.session_id;
}

async function readCoreState(api: AstraAPI): Promise<AstraState | undefined> {
  try {
    const result = await api.state();
    return result.ok ? result.data : undefined;
  } catch {
    return undefined;
  }
}

function savedContent(receipt: AutoMemoryReceipt, state?: AstraState): string | null {
  if (typeof state?.memory_revision !== 'number' || !Number.isSafeInteger(state.memory_revision)
    || state.memory_revision < receipt.saved_memory_revision || !Array.isArray(state.memories)) return null;
  const row = state.memories.find((item) => item.id === receipt.memory_id && item.version === receipt.version);
  const source = row?.source_ref;
  if (row?.status !== 'accepted' || row.type !== 'preference' || row.source_kind !== 'auto_user_statement'
    || source?.kind !== 'auto_user_statement' || source.session_id !== receipt.session_id
    || source.request_id !== receipt.request_id || typeof row.content !== 'string') return null;
  return row.content.trim() || null;
}

export function dismissAutoMemoryNotices(): void {
  noticeEpoch++;
  for (const { id } of toaster.getVisibleToasts()) {
    if (id?.startsWith(prefix)) toaster.dismiss(id);
  }
}

async function undoAutoMemory(api: AstraAPI, receipt: AutoMemoryReceipt): Promise<void> {
  if (currentSession() !== receipt.session_id) return;
  const state = await readCoreState(api);
  if (currentSession() !== receipt.session_id) return;
  if (!state) {
    toaster.create({ title: '暂时无法读取记忆，请在记忆设置中重试', type: 'error' });
    return;
  }
  if (!savedContent(receipt, state)) {
    toaster.create({ title: '这条记忆已变化，请在记忆设置中查看', type: 'warning' });
    return;
  }
  try {
    const result = await api.deleteMemory({ memory_id: receipt.memory_id, expected_version: receipt.version });
    if (currentSession() !== receipt.session_id) return;
    if (result.ok && result.data?.id === receipt.memory_id && result.data.deleted === true) {
      toaster.create({ title: '已撤销这条记忆', type: 'success' });
    } else if (result.error_code === 'VERSION_CONFLICT' || result.error_code === 'NOT_FOUND') {
      toaster.create({ title: '这条记忆已变化，请在记忆设置中查看', type: 'warning' });
    } else {
      toaster.create({ title: '撤销未完成，请在记忆设置中重试', type: 'error' });
    }
  } catch {
    if (currentSession() === receipt.session_id) {
      toaster.create({ title: '撤销未完成，请在记忆设置中重试', type: 'error' });
    }
  }
}

/** WebSocket events are hints. Display only the matching committed Core record. */
export async function notifyAutoMemorySaved(value: Record<string, unknown>): Promise<void> {
  const api = window.astra;
  const receipt = generationSession.autoMemoryReceipt(value, currentSession());
  if (!api || !receipt) return;
  const id = `${prefix}${receipt.memory_id}-${receipt.version}`;
  if (notified.has(id)) return;
  const epoch = noticeEpoch;
  const content = savedContent(receipt, await readCoreState(api));
  if (!content || epoch !== noticeEpoch || notified.has(id)
    || !generationSession.autoMemoryReceipt(receipt, currentSession())) return;
  notified.add(id);
  if (notified.size > 128) notified.delete(notified.values().next().value!);
  toaster.create({
    id,
    title: '已记住你的偏好',
    description: content,
    type: 'success',
    duration: 12000,
    meta: { closable: true },
    action: { label: '撤销', onClick: () => undoAutoMemory(api, receipt) },
  });
}
