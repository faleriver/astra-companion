import { useEffect, useState } from 'react';
import { useWebSocket } from '@/context/websocket-context';
import { useAiState } from '@/context/ai-state-context';
import { useChatHistory } from '@/context/chat-history-context';
import { useVAD } from '@/context/vad-context';
import { generationSession } from '@/utils/generation-session';
import { wsService } from '@/services/websocket-service';
import { toaster } from '@/components/ui/toaster';
import { sessionMemoryControls } from '@/utils/session-memory';
import { historyNavigation } from '@/utils/history-navigation';
import { whiteDragonDialogueCues } from '@/utils/white-dragon-dialogue-cues';

export function useTextInput() {
  const [inputText, setInputText] = useState('');
  const [isComposing, setIsComposing] = useState(false);
  const wsContext = useWebSocket();
  const { setAiState } = useAiState();
  const { appendHumanMessage, setForceNewMessage } = useChatHistory();
  const { stopMic, autoStopMic } = useVAD();
  useEffect(()=>{
    const compose=(event:Event)=>{const text=(event as CustomEvent).detail?.text;if(typeof text!=='string'||!text.trim()||text.length>2000)return;setInputText(previous=>previous.trim()?`${previous}\n${text}`:text);requestAnimationFrame(()=>document.querySelector<HTMLTextAreaElement>('.composer-input')?.focus());};
    window.addEventListener('astra-compose-text',compose);return()=>window.removeEventListener('astra-compose-text',compose);
  },[]);

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setInputText(e.target.value);
  };

  const canSend = () => {
    if (!wsContext) return false;
    if (wsService.getCurrentState() !== 'OPEN') {
      toaster.create({ title: '请先连接本机对话服务，草稿已保留', type: 'error' });
      return false;
    }
    if (historyNavigation.getSnapshot().blocked) {
      toaster.create({ title: '请先打开或新建一段已确认的对话，草稿已保留', type: 'info' });
      return false;
    }
    if (sessionMemoryControls.getSnapshot().blocked) {
      toaster.create({ title: '请先确认本聊天记忆设置，草稿已保留', type: 'info' });
      return false;
    }
    if (generationSession.isBusy()) {
      toaster.create({ title: '本轮仍在进行，请先停止并等待后端确认释放，草稿已保留', type: 'info' });
      return false;
    }
    return true;
  };

  const handleSend = async () => {
    if (!inputText.trim() || !canSend()) return;
    const request=generationSession.begin(crypto.randomUUID());
    window.dispatchEvent(new CustomEvent('astra-stop-audio', { detail: { reason: 'new-turn' } }));
    const sent=wsService.sendMessage({
      type: 'text-input',
      text: inputText.trim(),
      mode:request.mode,
      request_id:request.request_id,
    });
    if(!sent){generationSession.failed('BACKEND_OFFLINE');return;}
    whiteDragonDialogueCues.observeUser(request.request_id, inputText);
    appendHumanMessage(inputText.trim());

    setAiState('thinking-speaking');
    if (autoStopMic) stopMic();
    setInputText('');
  };

  const retryNormal = () => {
    if (!canSend()) return;
    const request = generationSession.beginNormalRetry(crypto.randomUUID());
    if (!request) return;
    window.dispatchEvent(new CustomEvent('astra-stop-audio', { detail: { reason: 'new-turn' } }));
    setForceNewMessage(true);
    const sent = wsService.sendMessage({
      type: 'retry-normal',
      request_id: request.request_id,
      retry_of: request.retry_of,
    });
    if (!sent) {
      generationSession.failed('BACKEND_OFFLINE');
      return;
    }
    setAiState('thinking-speaking');
    if (autoStopMic) stopMic();
  };

  const handleKeyPress = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (isComposing || e.nativeEvent?.isComposing || e.keyCode === 229) return;

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleCompositionStart = () => setIsComposing(true);
  const handleCompositionEnd = () => setIsComposing(false);

  return {
    inputText,
    setInputText: handleInputChange,
    handleSend,
    retryNormal,
    handleKeyPress,
    handleCompositionStart,
    handleCompositionEnd,
  };
}
