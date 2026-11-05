export interface ConnectionInput {
  socketState: string;
  errorCode?: string;
  coreConnected: boolean;
  native: boolean;
  connectingMs?: number;
  hadConnection?: boolean;
}
export interface ConnectionPresentation {
  kind: 'ready' | 'partial' | 'connecting' | 'slow' | 'closing' | 'offline' | 'authentication' | 'capacity';
  tone: 'ready' | 'quiet' | 'attention';
  label: string;
  description: string;
  action: 'retry' | 'settings' | null;
  actionLabel: string;
}

/** These labels describe confirmed transport metadata, never operation results. */
export function presentConnection(value: ConnectionInput): ConnectionPresentation {
  const result = (kind: ConnectionPresentation['kind'], tone: ConnectionPresentation['tone'], label: string,
    description: string, action: ConnectionPresentation['action'] = null, actionLabel = ''): ConnectionPresentation =>
    ({ kind, tone, label, description, action, actionLabel });
  if (value.socketState === 'OPEN') {
    if (value.native && !value.coreConnected) return result('partial', 'attention', '对话已连接',
      '记忆与操作服务尚未连接。可以继续聊天，相关设置暂不可更改。', 'settings', '查看状态');
    return result('ready', 'ready', '本地服务已连接', '对话在本机处理。操作仍按你的确认规则执行。');
  }
  if (value.socketState === 'CONNECTING') {
    if ((value.connectingMs || 0) >= 12000) return result('slow', 'attention', '连接时间较长',
      '本机服务可能仍在启动。草稿会保留，可以稍候或重新连接。', 'retry', '重新连接');
    return result('connecting', 'quiet', value.hadConnection ? '正在重新连接' : '正在连接本机服务',
      '等待对话服务建立连接。草稿会保留，不会自动发送。');
  }
  if (value.socketState === 'CLOSING') return result('closing', 'quiet', '正在断开连接',
    '等待连接关闭，未发送的内容仍留在输入框。');
  if (value.errorCode === 'AUTH_REQUIRED') return result('authentication', 'attention', '连接需要重新验证',
    value.native ? '本机会话验证已失效。可以重连；若仍失败，请从原桌面入口重新打开 Astra。'
      : '浏览器会话验证已失效。请重新使用本机授权入口连接。', 'retry', '重新连接');
  if (value.errorCode === 'CLIENT_LIMIT') return result('capacity', 'attention', '连接数量已达上限',
    '请关闭多余的 Astra 窗口或浏览器会话，再尝试连接。', 'retry', '重试连接');
  return result('offline', 'attention', value.hadConnection ? '对话连接已断开' : '尚未连接本机服务',
    '请确认 Astra 的本机服务已启动。草稿会保留，重连不会自动重发消息。', 'retry', '重新连接');
}
