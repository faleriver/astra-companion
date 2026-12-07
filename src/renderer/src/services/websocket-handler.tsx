/* eslint-disable no-sparse-arrays */
/* eslint-disable react-hooks/exhaustive-deps */
// eslint-disable-next-line object-curly-newline
import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { wsService, MessageEvent } from '@/services/websocket-service';
import {
  WebSocketContext, HistoryInfo, defaultWsUrl, defaultBaseUrl,
} from '@/context/websocket-context';
import { ModelInfo, useLive2DConfig } from '@/context/live2d-config-context';
import { useSubtitle } from '@/context/subtitle-context';
import { audioTaskQueue } from '@/utils/task-queue';
import { useAudioTask } from '@/components/canvas/live2d';
import { useBgUrl } from '@/context/bgurl-context';
import { useConfig } from '@/context/character-config-context';
import { useChatHistory } from '@/context/chat-history-context';
import { toaster } from '@/components/ui/toaster';
import { useVAD } from '@/context/vad-context';
import { AiState, useAiState } from "@/context/ai-state-context";
import { useGroup } from '@/context/group-context';
import { useInterrupt } from '@/hooks/utils/use-interrupt';
import { useBrowser } from '@/context/browser-context';
import { generationSession } from '@/utils/generation-session';
import { generationStatusLabel } from '@/utils/generation-status';
import { sessionMemoryControls } from '@/utils/session-memory';
import { historyNavigation, readActiveHistory, rememberActiveHistory, startupHistoryUid } from '@/utils/history-navigation';
import { whiteDragonReactions } from '@/utils/white-dragon-reactions';
import { whiteDragonDialogueCues } from '@/utils/white-dragon-dialogue-cues';
import { characterModelPreferences } from '@/utils/character-model';

const errorsWithGenerationOutcome = new Set([
  'GENERATION_TIMEOUT', 'CONTEXT_BUDGET_EXCEEDED', 'ACTUAL_INPUT_BUDGET_EXCEEDED',
  'NATIVE_CONTEXT_BUDGET_REJECTED', 'GENERATION_BUDGET_EXCEEDED', 'MODEL_ROUND_LIMIT',
]);

function WebSocketHandler({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation();
  const [wsState, setWsState] = useState<string>(wsService.getCurrentState());
  const [wsError, setWsError] = useState('');
  const [chatPersistence, setChatPersistence] = useState<boolean | null>(null);
  const [wsUrl, setWsUrl] = useState<string>(defaultWsUrl);
  const [baseUrl, setBaseUrl] = useState<string>(defaultBaseUrl);
  const { aiState, setAiState, backendSynthComplete, setBackendSynthComplete } = useAiState();
  const { modelInfo, setModelInfo } = useLive2DConfig();
  const { setSubtitleText } = useSubtitle();
  const { clearResponse, setForceNewMessage, appendHumanMessage, appendOrUpdateToolCallMessage } = useChatHistory();
  const { addAudioTask } = useAudioTask();
  const bgUrlContext = useBgUrl();
  const { confUid, setConfName, setConfUid, setConfigFiles } = useConfig();
  const [pendingModelInfo, setPendingModelInfo] = useState<ModelInfo | undefined>(undefined);
  const { setSelfUid, setGroupMembers, setIsOwner } = useGroup();
  const { startMic, stopMic, autoStartMicOnConvEnd } = useVAD();
  const autoStartMicOnConvEndRef = useRef(autoStartMicOnConvEnd);
  const startupHistory = useRef<'waiting-list' | { navigationId: string | null; preserveCurrent: boolean } | null>('waiting-list');
  const activeConfig = useRef('');
  const confirmedConfig = useRef('');
  const persistence = useRef(false);
  const { interrupt } = useInterrupt();
  const { setBrowserViewData } = useBrowser();

  useEffect(() => {
    autoStartMicOnConvEndRef.current = autoStartMicOnConvEnd;
  }, [autoStartMicOnConvEnd]);

  useEffect(() => {
    if (pendingModelInfo && confUid) {
      setModelInfo(pendingModelInfo);
      setPendingModelInfo(undefined);
    }
  }, [pendingModelInfo, setModelInfo, confUid]);

  const {
    currentHistoryUid, setCurrentHistoryUid, setMessages, setHistoryList,
  } = useChatHistory();
  const confirmedHistoryRef = useRef<string | null>(currentHistoryUid);

  const beginStartupHistory = useCallback((uid: string | null, preserveCurrent = false) => {
    startupHistory.current = null;
    const started = uid ? historyNavigation.beginLoad(uid) : historyNavigation.beginNew();
    if (!started) return;
    const { navigationId } = historyNavigation.getSnapshot();
    if (uid) startupHistory.current = { navigationId, preserveCurrent };
    const sent = wsService.sendMessage(uid
      ? { type: 'fetch-and-set-history', history_uid: uid, navigation_id: navigationId }
      : { type: 'create-new-history', navigation_id: navigationId });
    if (!sent) historyNavigation.failed('BACKEND_OFFLINE');
  }, []);

  const confirmHistory = useCallback((uid: string) => {
    startupHistory.current = null;
    confirmedHistoryRef.current = uid;
    confirmedConfig.current = activeConfig.current;
    if (persistence.current) rememberActiveHistory(activeConfig.current, uid);
    generationSession.confirmHistory(uid);
    setCurrentHistoryUid(uid);
  }, [setCurrentHistoryUid]);

  const handleControlMessage = useCallback((controlText: string) => {
    switch (controlText) {
      case 'start-mic':
        // Backend messages never grant microphone consent.
        break;
      case 'stop-mic':
        stopMic();
        break;
      case 'conversation-chain-start':
        setAiState('thinking-speaking');
        audioTaskQueue.clearQueue();
        clearResponse();
        break;
      case 'conversation-chain-end':
        audioTaskQueue.addTask(() => new Promise<void>((resolve) => {
          setAiState((currentState: AiState) => {
            if (currentState === 'thinking-speaking') {
              // Auto start mic if enabled
              if (autoStartMicOnConvEndRef.current) {
                startMic();
              }
              return 'idle';
            }
            return currentState;
          });
          resolve();
        }));
        break;
      default:
        console.warn('Unknown local control event.');
    }
  }, [setAiState, clearResponse, setForceNewMessage, startMic, stopMic]);

  const handleWebSocketMessage = useCallback((message: MessageEvent) => {
    // Do not log full chat, audio or tool results.
    const value=message as unknown as Record<string,unknown>;
    if(['audio','tool_call_status','backend-synth-complete','force-new-message','conversation-chain-end','user-input-transcription','interrupt-signal'].includes(message.type) && !generationSession.accepts(message.request_id)) return;
    if(message.type === 'control' && message.text?.startsWith('conversation-chain-') && !generationSession.accepts(message.request_id)) return;
    if(message.type === 'full-text' && generationSession.getSnapshot().active && !generationSession.accepts(message.request_id)) return;

    switch (message.type) {
      case 'session-memory-settings': {
        const wasChanging=sessionMemoryControls.getSnapshot().pending;
        const replay=sessionMemoryControls.receive(value);
        if(wasChanging && sessionMemoryControls.getSnapshot().confirmed)generationSession.memoryPolicyConfirmed();
        if(replay && !wsService.sendMessage({type:'session-memory-settings',...replay}))sessionMemoryControls.failed('BACKEND_OFFLINE');
        break;
      }
      case 'session-memory-settings-error':
        sessionMemoryControls.failed(typeof value.error_code==='string'?value.error_code:'MEMORY_SETTINGS_UNCONFIRMED');
        break;
      case 'character-model':
        break;
      case 'ac1-status':
        persistence.current = message.chat_persistence === true;
        setChatPersistence(typeof message.chat_persistence === 'boolean' ? message.chat_persistence : null);
        generationSession.setFeatures(message.mt1);
        window.dispatchEvent(new CustomEvent('astra-backend-status', { detail: message }));
        break;
      case 'generation-state': {
        if(generationSession.receiveState(value) && ['completed','cancelled','timeout','budget_exceeded','incomplete','error'].includes(message.state || '')) {
          if(!audioTaskQueue.hasTask()) setAiState('idle');
          const active = generationSession.getSnapshot().active;
          if (active && (active.state === 'budget_exceeded' || active.state === 'timeout')) {
            toaster.create({ title: generationStatusLabel(active), type: 'warning', duration: 12000 });
          }
        }
        break;
      }
      case 'memory-bundle':
        generationSession.receiveBundle(value);
        break;
      case 'memory-invalidated':
        if(generationSession.invalidated(value)) window.dispatchEvent(new Event('astra-memory-invalidated'));
        break;
      case 'memory-revision':
        if(generationSession.revisionChanged(message.memory_revision)) window.dispatchEvent(new Event('astra-memory-invalidated'));
        break;
      case 'transcript-entry':
        if (generationSession.receiveTranscript(value) && value.role === 'user') {
          whiteDragonReactions.receiveUser(value.request_id, value.content);
        }
        break;
      case 'transcript-reset':
        generationSession.resetSession();
        window.dispatchEvent(new Event('astra-stop-audio'));clearResponse();setBackendSynthComplete(false);setSubtitleText('会话已切换，未发送草稿保留');
        break;
      case 'summary-candidate':
      case 'memory-candidate':
        generationSession.receiveCandidate(value);
        break;
      case 'memory-auto-saved':
        break;
      case 'control':
        if (message.text) {
          handleControlMessage(message.text);
        }
        break;
      case 'set-model-and-conf':
        setAiState('loading');
        if (message.conf_name) {
          setConfName(message.conf_name);
        }
        if (message.conf_uid) {
          activeConfig.current = message.conf_uid;
          setConfUid(message.conf_uid);
        }
        if (message.client_uid) {
          setSelfUid(message.client_uid);
        }
        setPendingModelInfo(message.model_info);
        // setModelInfo(message.model_info);
        // We don't know when the confRef in live2d-config-context will be updated, so we set a delay here for convenience
        if (message.model_info && !message.model_info.url.startsWith("http")) {
          const modelUrl = baseUrl + message.model_info.url;
          // eslint-disable-next-line no-param-reassign
          message.model_info.url = modelUrl;
        }

        setAiState('idle');
        break;
      case 'full-text':
        if (message.text && message.text !== 'Thinking...') {
          setSubtitleText(message.text);
        }
        break;
      case 'config-files':
        if (message.configs) {
          setConfigFiles(message.configs);
        }
        break;
      case 'config-switched':
        setAiState('idle');
        setSubtitleText(t('notification.characterLoaded'));

        // setModelInfo(undefined);

        wsService.sendMessage({ type: 'fetch-history-list' });
        beginStartupHistory(null);
        break;
      case 'background-files':
        if (message.files) {
          bgUrlContext?.setBackgroundFiles(message.files);
        }
        break;
      case 'audio':
        if (aiState === 'interrupted' || aiState === 'listening') {
        } else {
          addAudioTask({
            audioBase64: message.audio || '',
            volumes: message.volumes || [],
            sliceLength: message.slice_length || 0,
            displayText: message.display_text || null,
            expressions: message.actions?.expressions || null,
            emotions: message.actions?.emotions || null,
            expressionModel: modelInfo?.name || modelInfo?.url,
            forwarded: message.forwarded || false,
            requestId:message.request_id,
          });
        }
        break;
      case 'history-data':
        if (Array.isArray(message.messages) && historyNavigation.acceptLoaded(message.history_uid, value.navigation_id)) {
          confirmHistory(message.history_uid!);
          // Older stored messages have no renderer ID. Give each a stable key
          // within the restored conversation without changing saved content.
          setMessages(message.messages.map((row, index) => ({ ...row, id: row.id || `${message.history_uid}:${index}` })));
        }
        break;
      case 'history-error': {
        const startup = startupHistory.current;
        const code = typeof value.error_code === 'string' ? value.error_code : 'HISTORY_NAVIGATION_FAILED';
        const navigation = historyNavigation.getSnapshot();
        if (startup === 'waiting-list' && !value.navigation_id && code === 'HISTORY_STORAGE_ERROR') {
          startupHistory.current = null;
          historyNavigation.failed(code);
        } else if (value.navigation_id && value.navigation_id === navigation.navigationId) {
          historyNavigation.failed(code);
          if (startup && startup !== 'waiting-list' && startup.navigationId === value.navigation_id) {
            startupHistory.current = null;
            if (code === 'HISTORY_NOT_FOUND' && !startup.preserveCurrent) {
              if (persistence.current) rememberActiveHistory(activeConfig.current, null);
              beginStartupHistory(null);
            }
          }
        }
        break;
      }
      case 'new-history-created':
        if (!historyNavigation.acceptCreated(message.history_uid, value.navigation_id)) break;
        setAiState('idle');
        setSubtitleText(t('notification.newConversation'));
        // No need to open mic here
        if (message.history_uid) {
          confirmHistory(message.history_uid);
          setMessages([]);
          const newHistory: HistoryInfo = {
            uid: message.history_uid,
            latest_message: null,
            timestamp: new Date().toISOString(),
          };
          setHistoryList((prev: HistoryInfo[]) => [newHistory, ...prev.filter(row => row.uid !== message.history_uid)]);
        }
        break;
      case 'history-deleted':
        if (message.success && message.history_uid) {
          setHistoryList(previous => previous.filter(row => row.uid !== message.history_uid));
          generationSession.forgetHistory(message.history_uid);
          if (persistence.current && readActiveHistory(activeConfig.current) === message.history_uid) {
            rememberActiveHistory(activeConfig.current, null);
          }
        }
        if (message.success && message.history_uid === confirmedHistoryRef.current) {
          confirmedHistoryRef.current = null;
          setCurrentHistoryUid(null);
          historyNavigation.failed('HISTORY_NOT_FOUND');
        }
        toaster.create({
          title: message.success
            ? t('notification.historyDeleteSuccess')
            : t('notification.historyDeleteFail'),
          type: message.success ? 'success' : 'error',
          duration: 2000,
        });
        break;
      case 'history-list':
        if (Array.isArray(message.histories)) {
          setHistoryList(message.histories);
          // Empty current conversations are omitted by the backend's recent
          // list. Only an explicit delete/error can invalidate a confirmed UID.
          if (startupHistory.current === 'waiting-list') {
            startupHistory.current = null;
            const navigation = historyNavigation.getSnapshot();
            if (navigation.kind || !navigation.blocked) break;
            const current = confirmedConfig.current === activeConfig.current ? confirmedHistoryRef.current : null;
            const durable = persistence.current;
            const target = current || (durable
              ? startupHistoryUid(message.histories, readActiveHistory(activeConfig.current))
              : null);
            beginStartupHistory(target, current !== null);
          }
        }
        break;
      case 'user-input-transcription':
        if (message.text) {
          whiteDragonDialogueCues.observeUser(message.request_id, message.text);
          appendHumanMessage(message.text);
        }
        break;
      case 'error': {
        const active = generationSession.getSnapshot().active;
        if (message.request_id && message.request_id === active?.request_id && message.message
          && (errorsWithGenerationOutcome.has(message.message) || (active.stopping && message.message === 'USER_CANCELLED'))) break;
        toaster.create({
          title: '这次请求未完成，请查看当前状态或重新发送',
          type: 'error',
          duration: 2000,
        });
        break;
      }
      case 'group-update':
        if (message.members) {
          setGroupMembers(message.members);
        }
        if (message.is_owner !== undefined) {
          setIsOwner(message.is_owner);
        }
        break;
      case 'group-operation-result':
        toaster.create({
          title: message.message,
          type: message.success ? 'success' : 'error',
          duration: 2000,
        });
        break;
      case 'backend-synth-complete':
        setBackendSynthComplete(true);
        break;
      case 'conversation-chain-end':
        if (!audioTaskQueue.hasTask()) {
          setAiState((currentState: AiState) => {
            if (currentState === 'thinking-speaking') {
              return 'idle';
            }
            return currentState;
          });
        }
        break;
      case 'force-new-message':
        setForceNewMessage(true);
        break;
      case 'interrupt-signal':
        // Handle forwarded interrupt
        interrupt(false); // do not send interrupt signal to server
        break;
      case 'tool_call_status':
        if (message.tool_id && message.tool_name && message.status) {
          // If there's browser view data included, store it in the browser context
          if (message.browser_view) {
            setBrowserViewData(message.browser_view);
          }

          appendOrUpdateToolCallMessage({
            id: message.tool_id,
            type: 'tool_call_status',
            role: 'ai',
            request_id: message.request_id,
            tool_id: message.tool_id,
            tool_name: message.tool_name,
            name: message.name,
            status: message.status as ('running' | 'completed' | 'error'),
            content: message.content || '',
            timestamp: message.timestamp || new Date().toISOString(),
          });
        } else {
          console.warn('Incomplete local tool status event.');
        }
        break;
      default:
        console.warn('Unknown local message type.');
    }
  }, [aiState, addAudioTask, appendHumanMessage, baseUrl, bgUrlContext, modelInfo, setAiState, setConfName, setConfUid, setConfigFiles, setCurrentHistoryUid, setHistoryList, setMessages, setModelInfo, setSubtitleText, startMic, stopMic, setSelfUid, setGroupMembers, setIsOwner, backendSynthComplete, setBackendSynthComplete, clearResponse, handleControlMessage, appendOrUpdateToolCallMessage, interrupt, setBrowserViewData, t, beginStartupHistory, confirmHistory]);

  useEffect(() => {
    wsService.connect(wsUrl);
  }, [wsUrl]);
  useEffect(() => {
    const clearPending = () => {
      window.dispatchEvent(new Event('astra-stop-audio'));
      setSubtitleText('');clearResponse();setBackendSynthComplete(false);
    };
    const invalidate = () => {
      clearPending();
      setMessages((previous) => previous.map((row) => row.role === 'ai' ? {...row,memory_invalidated:true} : row));
    };
    const offline = () => {
      generationSession.failed();
      sessionMemoryControls.disconnected();
      historyNavigation.disconnected();
      startupHistory.current = 'waiting-list';
      persistence.current = false;
      setChatPersistence(null);
      clearPending();
    };
    const resetReaction = () => whiteDragonReactions.reset();
    const newSession = () => {resetReaction();sessionMemoryControls.newChat();};
    const memoryPolicyChanging = () => {clearPending();};
    window.addEventListener('astra-session-changing',newSession);
    window.addEventListener('astra-memory-policy-changing',memoryPolicyChanging);
    window.addEventListener('astra-memory-invalidated',invalidate);
    window.addEventListener('astra-backend-offline',offline);
    window.addEventListener('astra-stop-audio', resetReaction);
    return () => {window.removeEventListener('astra-session-changing',newSession);window.removeEventListener('astra-memory-policy-changing',memoryPolicyChanging);window.removeEventListener('astra-memory-invalidated',invalidate);window.removeEventListener('astra-backend-offline',offline);window.removeEventListener('astra-stop-audio',resetReaction);};
  }, [setSubtitleText,clearResponse,setBackendSynthComplete,setMessages]);

  useEffect(() => {
    const stateSubscription = wsService.onStateChange((state) => { setWsState(state); setWsError(wsService.getLastError()); });
    const messageSubscription = wsService.onMessage(handleWebSocketMessage);
    return () => {
      stateSubscription.unsubscribe();
      messageSubscription.unsubscribe();
    };
  }, [wsUrl, handleWebSocketMessage]);

  const lastSyncedModel = useRef<string | null>(null);
  useEffect(() => {
    // Sync active visual character voice-tone overlay on connect/reconnect and switch (shared Astra memory).
    const syncCharacterModel = (onOpen: boolean) => {
      if (wsService.getCurrentState() !== 'OPEN') return;
      const activeModel = characterModelPreferences.getSnapshot().model;
      if (onOpen && activeModel === 'white-dragon' && lastSyncedModel.current === null) return;
      wsService.sendMessage({ type: 'character-model', model: activeModel });
      lastSyncedModel.current = activeModel;
    };
    if (wsState === 'OPEN') syncCharacterModel(true);
    return characterModelPreferences.subscribe(() => syncCharacterModel(false));
  }, [wsState]);

  const webSocketContextValue = useMemo(() => ({
    sendMessage: wsService.sendMessage.bind(wsService),
    wsState,
    wsError,
    chatPersistence,
    reconnect: () => wsService.connect(wsUrl),
    wsUrl,
    setWsUrl: (url: string) => { if (url === defaultWsUrl) setWsUrl(url); },
    baseUrl,
    setBaseUrl: (url: string) => { if (url === defaultBaseUrl) setBaseUrl(url); },
  }), [wsState, wsError, wsUrl, baseUrl, chatPersistence]);

  return (
    <WebSocketContext.Provider value={webSocketContextValue}>
      {children}
    </WebSocketContext.Provider>
  );
}

export default WebSocketHandler;
