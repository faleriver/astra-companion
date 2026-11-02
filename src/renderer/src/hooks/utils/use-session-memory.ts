import {useSyncExternalStore} from 'react';
import {sessionMemoryControls} from '@/utils/session-memory';
import {companionStatus} from '@/utils/companion-status';
export const useSessionMemory=()=>useSyncExternalStore(sessionMemoryControls.subscribe,sessionMemoryControls.getSnapshot);
export const useCompanionStatus=()=>useSyncExternalStore(companionStatus.subscribe,companionStatus.getSnapshot);
