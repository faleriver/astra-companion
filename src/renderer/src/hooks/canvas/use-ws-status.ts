import { useMemo, useCallback } from 'react';
import { useWebSocket } from '@/context/websocket-context';

interface WSStatusInfo {
  color: string
  textKey: string
  reason?: string
  isDisconnected: boolean
  handleClick: () => void
}

export const useWSStatus = () => {
  const { wsState, wsError, reconnect } = useWebSocket();

  const handleClick = useCallback(() => {
    if (wsState !== 'OPEN' && wsState !== 'CONNECTING') {
      reconnect();
    }
  }, [wsState, reconnect]);

  const statusInfo = useMemo((): WSStatusInfo => {
    switch (wsState) {
      case 'OPEN':
        return {
          color: 'green.500',
          textKey: 'wsStatus.connected',
          isDisconnected: false,
          handleClick,
        };
      case 'CONNECTING':
        return {
          color: 'yellow.500',
          textKey: 'wsStatus.connecting',
          isDisconnected: false,
          handleClick,
        };
      default:
        return {
          color: 'red.500',
          reason: wsError === 'CLIENT_LIMIT' ? '其他窗口已占满连接，请关闭一个窗口后点击重连' : wsError === 'AUTH_REQUIRED' ? 'Web 登录态已失效，请从启动器重新打开' : wsError ? '本机对话连接已断开，点击重连' : undefined,
          textKey: 'wsStatus.clickToReconnect',
          isDisconnected: true,
          handleClick,
        };
    }
  }, [wsState, wsError, handleClick]);

  return statusInfo;
};
