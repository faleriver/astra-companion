/* eslint-disable react/jsx-no-constructed-context-values */
import React, { useContext, useCallback, useEffect } from 'react';
import { wsService } from '@/services/websocket-service';
import { useState } from 'react';

const DEFAULT_BASE_URL = window.astra ? 'http://127.0.0.1:12393' : window.location.origin;
const DEFAULT_WS_URL = `${DEFAULT_BASE_URL.replace(/^http/, 'ws')}/client-ws`;

export interface HistoryInfo {
  uid: string;
  latest_message: {
    role: 'human' | 'ai';
    timestamp: string;
    content: string;
  } | null;
  timestamp: string | null;
}

interface WebSocketContextProps {
  sendMessage: (message: object) => void;
  wsState: string;
  wsError: string;
  chatPersistence: boolean | null;
  reconnect: () => void;
  wsUrl: string;
  setWsUrl: (url: string) => void;
  baseUrl: string;
  setBaseUrl: (url: string) => void;
}

export const WebSocketContext = React.createContext<WebSocketContextProps>({
  sendMessage: wsService.sendMessage.bind(wsService),
  wsState: wsService.getCurrentState(),
  wsError: '',
  chatPersistence: null,
  reconnect: () => wsService.connect(DEFAULT_WS_URL),
  wsUrl: DEFAULT_WS_URL,
  setWsUrl: () => {},
  baseUrl: DEFAULT_BASE_URL,
  setBaseUrl: () => {},
});

export function useWebSocket() {
  const context = useContext(WebSocketContext);
  if (!context) {
    throw new Error('useWebSocket must be used within a WebSocketProvider');
  }
  return context;
}

export const defaultWsUrl = DEFAULT_WS_URL;
export const defaultBaseUrl = DEFAULT_BASE_URL;

export function WebSocketProvider({ children }: { children: React.ReactNode }) {
  const [wsState, setWsState] = useState(wsService.getCurrentState());
  const [wsError, setWsError] = useState('');
  useEffect(() => {
    const sub = wsService.onStateChange((state) => { setWsState(state); setWsError(wsService.getLastError()); });
    wsService.connect(DEFAULT_WS_URL);
    return () => sub.unsubscribe();
  }, []);
  const [wsUrl, setWsUrl] = useState(DEFAULT_WS_URL);
  const [baseUrl, setBaseUrl] = useState(DEFAULT_BASE_URL);
  const handleSetWsUrl = useCallback((url: string) => {
    if (url !== DEFAULT_WS_URL) return;
    setWsUrl(DEFAULT_WS_URL);
    wsService.connect(DEFAULT_WS_URL);
  }, [setWsUrl]);

  const value = {
    sendMessage: wsService.sendMessage.bind(wsService),
    wsState,
    wsError,
    chatPersistence: null,
    reconnect: () => wsService.connect(wsUrl),
    wsUrl,
    setWsUrl: handleSetWsUrl,
    baseUrl,
    setBaseUrl: (url: string) => { if (url === DEFAULT_BASE_URL) setBaseUrl(url); },
  };

  return (
    <WebSocketContext.Provider value={value}>
      {children}
    </WebSocketContext.Provider>
  );
}
