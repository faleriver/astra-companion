/* eslint-disable global-require */
/* eslint-disable @typescript-eslint/no-var-requires */
/* eslint-disable no-use-before-define */
import { Subject, BehaviorSubject } from 'rxjs';
import i18next from 'i18next';
import { ModelInfo } from '@/context/live2d-config-context';
import { HistoryInfo } from '@/context/websocket-context';
import { ConfigFile } from '@/context/character-config-context';
import { toaster } from '@/components/ui/toaster';

export interface DisplayText {
  text: string;
  name: string;
  avatar: string;
}

interface BackgroundFile {
  name: string;
  url: string;
}

export interface AudioPayload {
  type: 'audio';
  audio?: string;
  volumes?: number[];
  slice_length?: number;
  display_text?: DisplayText;
  actions?: Actions;
}

export interface Message {
  id: string;
  content: string;
  role: "ai" | "human";
  timestamp: string;
  name?: string;
  avatar?: string;
  request_id?: string;
  memory_revision?: number;
  memory_invalidated?: boolean;

  // Fields for different message types (make optional)
  type?: 'text' | 'tool_call_status'; // Add possible types, default to 'text' if omitted
  tool_id?: string; // Specific to tool calls
  tool_name?: string; // Specific to tool calls
  status?: 'running' | 'completed' | 'error'; // Specific to tool calls
}

export interface Actions {
  expressions?: string[] | number [];
  emotions?: string[];
  pictures?: string[];
  sounds?: string[];
}

export interface MessageEvent {
  request_id?: string;
  mode?: 'normal' | 'deep' | 'summary';
  state?: string;
  elapsed_seconds?: number;
  profile_revision?: number | string;
  memory_revision?: number;
  reason_code?: string;
  saved_memory_revision?: number;
  memory_id?: string;
  session_id?: string;
  final_content_seen?: boolean;
  mt1?: {enabled:boolean;memory_enabled:boolean;thinking_enabled:boolean;profile_revision?:number};
  items?: unknown[];
  message_id?: string;
  role?: 'user' | 'assistant';
  source_kind?: string;
  proposal_id?: string;
  content_hash?: string;
  version?: number;
  tool_id: any;
  tool_name: any;
  name: any;
  status: any;
  content: string;
  timestamp: string;
  type: string;
  audio?: string;
  volumes?: number[];
  slice_length?: number;
  files?: BackgroundFile[];
  actions?: Actions;
  text?: string;
  model_info?: ModelInfo;
  conf_name?: string;
  conf_uid?: string;
  uids?: string[];
  messages?: Message[];
  history_uid?: string;
  success?: boolean;
  histories?: HistoryInfo[];
  configs?: ConfigFile[];
  message?: string;
  members?: string[];
  is_owner?: boolean;
  client_uid?: string;
  forwarded?: boolean;
  display_text?: DisplayText;
  live2d_model?: string;
  browser_view?: {
    debuggerFullscreenUrl: string;
    debuggerUrl: string;
    pages: {
      id: string;
      url: string;
      faviconUrl: string;
      title: string;
      debuggerUrl: string;
      debuggerFullscreenUrl: string;
    }[];
    wsUrl: string;
    sessionId?: string;
  };
}

// Get translation function for error messages
const getTranslation = () => {
  try {
    return i18next.t.bind(i18next);
  } catch (e) {
    // Fallback if i18next is not available
    return (key: string) => key;
  }
};

class WebSocketService {
  private static instance: WebSocketService;

  private ws: WebSocket | null = null;

  private messageSubject = new Subject<MessageEvent>();

  private stateSubject = new BehaviorSubject<'CONNECTING' | 'OPEN' | 'CLOSING' | 'CLOSED'>('CLOSED');

  private initializing=false;

  private lastError = '';

  getLastError() { return this.lastError; }

  private currentState: 'CONNECTING' | 'OPEN' | 'CLOSING' | 'CLOSED' = 'CLOSED';

  static getInstance() {
    if (!WebSocketService.instance) {
      WebSocketService.instance = new WebSocketService();
    }
    return WebSocketService.instance;
  }

  private initializeConnection() {
    this.initializing=true;
    this.sendMessage({
      type: 'fetch-backgrounds',
    });
    this.sendMessage({
      type: 'fetch-configs',
    });
    this.sendMessage({
      type: 'fetch-history-list',
    });
    this.sendMessage({
      type: 'create-new-history',
    });
    this.initializing=false;
  }

  connect(url: string) {
    const allowed = window.astra ? 'ws://127.0.0.1:12393/client-ws' : `${window.location.origin.replace(/^http/, 'ws')}/client-ws`;
    if (url !== allowed) return;
    if (this.ws?.readyState === WebSocket.CONNECTING || this.ws?.readyState === WebSocket.OPEN) return;
    this.lastError = '';
    this.currentState = 'CONNECTING'; this.stateSubject.next('CONNECTING');
    try {
      const socket = new WebSocket(url); this.ws = socket;
      socket.onopen = () => {
        if (this.ws !== socket) return;
        this.currentState = 'OPEN'; this.lastError = ''; this.stateSubject.next('OPEN');
        this.initializeConnection();
      };
      socket.onmessage = (event) => {
        if (this.ws !== socket) return;
        try {
          const parsed=JSON.parse(event.data);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || Object.prototype.hasOwnProperty.call(parsed,'thinking') || (parsed.message && typeof parsed.message === 'object' && Object.prototype.hasOwnProperty.call(parsed.message,'thinking'))) { console.warn('Rejected unsafe local event envelope.'); return; }
          this.messageSubject.next(parsed);
        }
        catch { console.error('Invalid local WebSocket response.'); }
      };
      socket.onclose = (event) => {
        if (this.ws !== socket) return;
        this.ws = null; this.currentState = 'CLOSED';
        this.lastError = event.code === 1013 ? 'CLIENT_LIMIT' : event.code === 1008 ? 'AUTH_REQUIRED' : event.code === 1000 ? '' : 'CONNECTION_CLOSED';
        this.stateSubject.next('CLOSED');
        window.dispatchEvent(new Event('astra-backend-offline'));
      };
      socket.onerror = () => {
        if (this.ws !== socket) return;
        this.currentState = 'CLOSED'; this.lastError = 'CONNECTION_FAILED'; this.stateSubject.next('CLOSED');
        window.dispatchEvent(new Event('astra-backend-offline'));
      };
    } catch {
      this.ws = null; this.currentState = 'CLOSED'; this.lastError = 'CONNECTION_FAILED'; this.stateSubject.next('CLOSED');
    }
  }

  sendMessage(message: object) {
    if (this.ws?.readyState === WebSocket.OPEN) {
      const kind=(message as {type?:unknown}).type;
      if(!this.initializing && ['create-new-history','fetch-and-set-history'].includes(String(kind)))window.dispatchEvent(new Event('astra-session-changing'));
      this.ws.send(JSON.stringify(message));
      return true;
    } else {
      console.warn('WebSocket is not open. Message not sent.');
      toaster.create({
        title: getTranslation()('error.websocketNotOpen'),
        type: 'error',
        duration: 2000,
      });
      return false;
    }
  }

  onMessage(callback: (message: MessageEvent) => void) {
    return this.messageSubject.subscribe(callback);
  }

  onStateChange(callback: (state: 'CONNECTING' | 'OPEN' | 'CLOSING' | 'CLOSED') => void) {
    return this.stateSubject.subscribe(callback);
  }

  disconnect() {
    window.dispatchEvent(new Event('astra-backend-offline'));
    const socket = this.ws; this.ws = null;
    socket?.close();
    this.currentState = 'CLOSED'; this.lastError = ''; this.stateSubject.next('CLOSED');
  }

  getCurrentState() {
    return this.currentState;
  }
}

export const wsService = WebSocketService.getInstance();
