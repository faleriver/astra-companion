import { historyNavigation } from './history-navigation';
import { wsService } from '@/services/websocket-service';

type Interrupt = (sendSignal?: boolean, cancelHostCommands?: boolean) => void;
function navigate(kind: 'new' | 'load', interrupt: Interrupt, uid?: string): boolean {
  if (wsService.getCurrentState() !== 'OPEN') { historyNavigation.failed('BACKEND_OFFLINE'); return false; }
  const accepted = kind === 'new' ? historyNavigation.beginNew() : typeof uid === 'string' && historyNavigation.beginLoad(uid);
  if (!accepted) return false;
  try {
    interrupt(true, false);
    const navigationId = historyNavigation.getSnapshot().navigationId;
    const sent = wsService.sendMessage(kind === 'new'
      ? { type: 'create-new-history', navigation_id: navigationId }
      : { type: 'fetch-and-set-history', history_uid: uid, navigation_id: navigationId });
    if (!sent) historyNavigation.failed('BACKEND_OFFLINE');
    return sent;
  } catch { historyNavigation.failed('HISTORY_NAVIGATION_FAILED'); return false; }
}
export const startNewConversation = (interrupt: Interrupt): boolean => navigate('new', interrupt);
export const loadConversation = (uid: string, interrupt: Interrupt): boolean => navigate('load', interrupt, uid);
