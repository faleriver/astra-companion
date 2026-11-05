import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { wsService } from '@/services/websocket-service';
import { companionStatus } from '@/utils/companion-status';
import { presentConnection } from '@/utils/connection-presenter';

const connectionKey = () => `${wsService.getCurrentState()}|${wsService.getLastError()}`;
const subscribeSocket = (listener: () => void) => {
  const subscription = wsService.onStateChange(listener);
  return () => subscription.unsubscribe();
};

export function useConnectionStatus() {
  const socket = useSyncExternalStore(subscribeSocket, connectionKey);
  const core = useSyncExternalStore(companionStatus.subscribe, companionStatus.getSnapshot);
  const [socketState, errorCode] = socket.split('|');
  const [connectingMs, setConnectingMs] = useState(0);
  const hadConnection = useRef(false);
  if (socketState === 'OPEN') hadConnection.current = true;
  useEffect(() => {
    setConnectingMs(0);
    if (socketState !== 'CONNECTING') return;
    const since = Date.now();
    const timer = window.setInterval(() => setConnectingMs(Date.now() - since), 1000);
    return () => window.clearInterval(timer);
  }, [socketState]);
  return presentConnection({ socketState, errorCode, connectingMs, hadConnection: hadConnection.current,
    coreConnected: core.connected, native: Boolean(window.astra) });
}
