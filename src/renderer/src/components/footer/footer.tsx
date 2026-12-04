/* eslint-disable react/require-default-props */
import { Box, Textarea } from '@chakra-ui/react';
import { FiChevronDown, FiMic, FiSquare, FiArrowUp, FiVolume2, FiVolumeX, FiRotateCcw, FiGlobe } from 'react-icons/fi';
import { memo, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { toaster } from '@/components/ui/toaster';
import { setVoiceOutputEnabled, voiceOutputEnabled } from '@/utils/voice-output';
import { useTranslation } from 'react-i18next';
import { footerStyles } from './footer-styles';
import AIStateIndicator from './ai-state-indicator';
import { useFooter } from '@/hooks/footer/use-footer';
import { useGenerationSession } from '@/hooks/utils/use-generation-session';
import { generationSession, type GenerationMode } from '@/utils/generation-session';
import SessionControls from './session-controls';
import {useSessionMemory,useCompanionStatus} from '@/hooks/utils/use-session-memory';
import { historyNavigation, historyNavigationError, composerNoticeLabel } from '@/utils/history-navigation';
import { useWebSocket } from '@/context/websocket-context';
import './composer.css';

// Type definitions
interface FooterProps {
  isCollapsed?: boolean
  onToggle?: () => void
}

interface ToggleButtonProps {
  isCollapsed: boolean
  onToggle?: () => void
}

interface ActionButtonsProps {
  micOn: boolean
  onMicToggle: () => void
  onInterrupt: () => void
}

interface MessageInputProps {
  value: string
  onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => void
  onKeyDown: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void
  onCompositionStart: () => void
  onCompositionEnd: () => void
}

// Reusable components
const ToggleButton = memo(({ isCollapsed, onToggle }: ToggleButtonProps) => (
  <button
    className="composer-collapse"
    type="button"
    aria-label={isCollapsed ? '展开输入区' : '收起输入区'}
    onClick={onToggle}
    style={{
      transform: isCollapsed ? 'rotate(180deg)' : 'rotate(0deg)',
    }}
  >
    <FiChevronDown />
  </button>
));

ToggleButton.displayName = 'ToggleButton';

const ActionButtons = memo(({ micOn, onMicToggle, onInterrupt }: ActionButtonsProps) => (
  <div className="composer-actions">
    <button
      className={`composer-icon-button ${micOn ? 'is-recording' : ''}`}
      type="button"
      aria-label={micOn ? '停止录音' : '开始本次录音'}
      title={micOn ? '麦克风正在录音，点击停止' : '麦克风关闭，点击后请求本次录音'}
      onClick={onMicToggle}
    >
      <FiMic />
    </button>
    <button
      className="composer-icon-button composer-stop"
      type="button"
      aria-label="停止生成、语音和本机命令"
      title="停止生成、语音和本机命令"
      onClick={onInterrupt}
    >
      <FiSquare />
    </button>
  </div>
));

ActionButtons.displayName = 'ActionButtons';

const MessageInput = memo(({
  value,
  onChange,
  onKeyDown,
  onCompositionStart,
  onCompositionEnd,
}: MessageInputProps) => {
  const { t } = useTranslation();
  const input = useRef<HTMLTextAreaElement>(null);
  const resize = () => {const node=input.current;if(!node)return;node.style.height='auto';const height=Math.max(88,Math.min(200,node.scrollHeight));node.style.height=`${height}px`;node.style.overflowY=node.scrollHeight>height?'auto':'hidden';};
  useLayoutEffect(resize,[value]);
  useEffect(()=>{const node=input.current;if(!node)return;let width=-1;const observer=new ResizeObserver(entries=>{const next=entries[0]?.contentRect.width;if(next!==width){width=next;resize();}});observer.observe(node);const focus=()=>node.focus();window.addEventListener('astra-focus-composer',focus);return()=>{observer.disconnect();window.removeEventListener('astra-focus-composer',focus);};},[]);

  return (
        <Textarea
          ref={input}
          className="composer-input"
          aria-label="消息输入框"
          value={value}
          onChange={onChange}
          onKeyDown={onKeyDown}
          onCompositionStart={onCompositionStart}
          onCompositionEnd={onCompositionEnd}
          placeholder={t('footer.typeYourMessage')}
        />
  );
});

MessageInput.displayName = 'MessageInput';

// Main component
function Footer({ isCollapsed = false, onToggle }: FooterProps): JSX.Element {
  const bodyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const measure = () => {
      // Keep the reading area aligned with the actual composer, including errors
      // and wrapped controls. A collapsed pet must not erase the last size.
      const height = body.getBoundingClientRect().height;
      if (height <= 0) return;
      // Include the composer's 1px border plus fractional-pixel rounding so an
      // otherwise fitting footer cannot create a one-pixel overflow scrollbar.
      document.documentElement.style.setProperty('--astra-composer-height', `${Math.ceil(Math.max(height, body.scrollHeight)) + 2}px`);
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(body);
    window.addEventListener('resize', measure);
    return () => { observer?.disconnect(); window.removeEventListener('resize', measure); };
  }, []);
  const generation=useGenerationSession();const sessionMemory=useSessionMemory();
  const navigation=useSyncExternalStore(historyNavigation.subscribe,historyNavigation.getSnapshot);
  const companion=useCompanionStatus(); const {wsState}=useWebSocket();
  const [voiceEnabled, setVoiceEnabled] = useState(voiceOutputEnabled());
  useEffect(() => {
    const listener = (e: Event) => setVoiceEnabled((e as CustomEvent<boolean>).detail);
    window.addEventListener('astra-voice-output', listener);
    return () => window.removeEventListener('astra-voice-output', listener);
  }, []);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [voiceError, setVoiceError] = useState('');
  const [webSearchEnabled, setWebSearchEnabled] = useState(true);
  const [webSearchBusy, setWebSearchBusy] = useState(false);
  useEffect(() => {
    let active = true;
    const syncWebSearch = async () => {
      if (!window.astra || !companion.connected) return;
      try {
        const res = await window.astra.state();
        if (active && res.ok && typeof res.data?.settings?.auto_web_search === 'boolean') {
          setWebSearchEnabled(res.data.settings.auto_web_search);
        }
      } catch { /* keep last known state */ }
    };
    void syncWebSearch();
    const onSetting = (event: Event) => {
      const value = (event as CustomEvent<boolean>).detail;
      if (typeof value === 'boolean') setWebSearchEnabled(value);
    };
    window.addEventListener('astra-web-search-setting', onSetting);
    return () => { active = false; window.removeEventListener('astra-web-search-setting', onSetting); };
  }, [companion.connected]);
  const toggleWebSearch = async () => {
    if (webSearchBusy || !window.astra || !companion.connected) return;
    const next = !webSearchEnabled;
    setWebSearchBusy(true);
    try {
      const result = await window.astra.updateSettings({ auto_web_search: next });
      if (!result.ok) throw new Error(result.error_code || 'SETTINGS_WRITE_FAILED');
      setWebSearchEnabled(next);
      window.dispatchEvent(new CustomEvent('astra-web-search-setting', { detail: next }));
    } catch {
      toaster.create({ title: '联网开关更新失败，请稍后重试', type: 'error', duration: 4000 });
    } finally { setWebSearchBusy(false); }
  };
  const toggleVoice = async () => {
    if (voiceBusy) return;
    const next = !voiceEnabled; setVoiceBusy(true); setVoiceError('');
    try {
      if (window.astra) {
        const result = await window.astra.updateSettings({ voice_enabled: next });
        if (!result.ok) throw new Error(result.error_code || 'SETTINGS_WRITE_FAILED');
        const verified = await window.astra.state();
        if (!verified.ok || verified.data?.settings.voice_enabled !== next) throw new Error(verified.error_code || 'SETTINGS_NOT_CONFIRMED');
      }
      setVoiceOutputEnabled(next);
      void window.astra?.reportAudioStatus({ stage: 'settings', code: 'CORE_CONFIRMED', enabled: next });
    } catch (error) {
      const code = error instanceof Error ? error.message : 'SETTINGS_FAILED';
      setVoiceError(`语音设置未生效：${code}`);
      void window.astra?.reportAudioStatus({ stage: 'settings', code: /^[A-Za-z_]{1,64}$/.test(code) ? code : 'SETTINGS_FAILED', enabled: voiceOutputEnabled() });
      toaster.create({ title: `语音设置未生效（${code}）`, type: 'error', duration: 8000 });
    } finally { setVoiceBusy(false); }
  };
  const {
    inputValue,
    handleInputChange,
    handleKeyPress,
    handleCompositionStart,
    handleCompositionEnd,
    handleSend,
    canRetryNormal,
    retryNormal,
    handleInterrupt,
    handleMicToggle,
    micOn,
  } = useFooter();
  const modeBlocked = navigation.blocked || generationSession.isBusy() || micOn;
  const deepUnavailable = !generation.features.enabled || !generation.features.thinking_enabled;
  const selectMode = (mode: GenerationMode) => {
    if (mode === generation.selection) return;
    try {
      generationSession.select(mode);
    } catch {
      toaster.create({ title: '此模式当前不可用', type: 'error' });
    }
  };

  return (
    <Box className="astra-composer" {...footerStyles.footer.container(isCollapsed)}>
      {onToggle&&<ToggleButton isCollapsed={isCollapsed} onToggle={onToggle} />}

      <div ref={bodyRef} className="composer-body">
        <div className="composer-toolbar">
          <button className={`composer-voice ${voiceEnabled ? 'is-enabled' : ''}`} role="switch" aria-label="本地语音回复" aria-checked={voiceEnabled} disabled={voiceBusy||Boolean(window.astra&&!companion.connected)} title="点击切换本地语音回复" onClick={() => void toggleVoice()}>{voiceEnabled ? <FiVolume2 /> : <FiVolumeX />}<span>{voiceBusy ? '正在确认…' : window.astra&&!companion.connected?'语音设置待连接':voiceEnabled ? '语音已开启' : '语音已关闭'}</span><i aria-hidden="true" /></button>
          {window.astra && <button className={`composer-voice ${webSearchEnabled ? 'is-enabled' : ''}`} type="button" role="switch" aria-label="智能联网搜索" aria-checked={webSearchEnabled} disabled={webSearchBusy || !companion.connected} title={webSearchEnabled ? '已开启智能联网（AI 自动判断何时搜索），点击关闭' : '已关闭自动联网，点击开启'} onClick={(event) => { if (event.nativeEvent.isTrusted) void toggleWebSearch(); }}><FiGlobe /><span>{webSearchBusy ? '更新中…' : webSearchEnabled ? '智能联网' : '仅本地'}</span><i aria-hidden="true" /></button>}
          <div className="composer-mode" role="group" aria-label="当前对话的生成模式">
            <span aria-hidden="true">当前对话</span>
            <div className="composer-mode-options">
              <button type="button" aria-pressed={generation.selection === 'normal'} disabled={modeBlocked} onClick={() => selectMode('normal')}>普通</button>
              <button type="button" aria-pressed={generation.selection === 'deep'} disabled={modeBlocked || deepUnavailable} onClick={() => selectMode('deep')}>深入</button>
            </div>
          </div>
        </div>
        <div className="composer-state-row">
          <SessionControls />
          <div className="composer-generation-status">
            <AIStateIndicator />
            {canRetryNormal && (
              <button
                className="composer-retry"
                type="button"
                disabled={wsState !== 'OPEN' || navigation.blocked || sessionMemory.blocked || micOn}
                title="仅重试这条消息，保留当前对话的生成模式"
                onClick={retryNormal}
              >
                <FiRotateCcw aria-hidden="true" />用普通模式重试
              </button>
            )}
          </div>
        </div>
        {navigation.blocked&&wsState==='OPEN'&&<div className="composer-notice" role="status">{navigation.pending?'正在打开对话，草稿会保留…':navigation.error?historyNavigationError(navigation.error):'正在确认当前对话…'}{navigation.error&&<button type="button" onClick={()=>window.dispatchEvent(new Event('astra-new-conversation'))}>新建对话</button>}</div>}
        {voiceError && <div className="composer-notice is-error" role="alert">{voiceError}</div>}
        {generation.notice && <div className="composer-notice" role="status">{composerNoticeLabel(generation.notice)}</div>}
        <div className="composer-message-row">
          <div className="composer-input-wrap"><MessageInput
            value={inputValue}
            onChange={handleInputChange}
            onKeyDown={handleKeyPress}
            onCompositionStart={handleCompositionStart}
            onCompositionEnd={handleCompositionEnd}
          /><div className="composer-input-actions"><ActionButtons
              micOn={micOn}
              onMicToggle={handleMicToggle}
              onInterrupt={handleInterrupt}
            /><button className="astra-send-message" aria-label="发送消息" title={wsState!=='OPEN'?'连接后即可发送':navigation.blocked?'等待当前对话确认':'发送消息'} disabled={!inputValue.trim() || generationSession.isBusy() || sessionMemory.blocked || navigation.blocked || wsState!=='OPEN'} onClick={() => void handleSend()}><FiArrowUp /></button></div></div>
        </div>
        <div className="composer-keyboard-hint"><span>{micOn ? '正在录音 · 再次点击麦克风结束并发送' : 'Enter 发送 · Shift + Enter 换行'}</span><span>Astra 的回答可能有误</span></div>
      </div>
    </Box>
  );
}

export default Footer;
