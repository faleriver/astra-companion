/* eslint-disable react/require-default-props */
import {
  Box, Textarea, IconButton, HStack,
} from '@chakra-ui/react';
import { BsMicFill, BsMicMuteFill } from 'react-icons/bs';
import { IoHandRightSharp } from 'react-icons/io5';
import { FiChevronDown } from 'react-icons/fi';
import { memo, useEffect, useState } from 'react';
import { toaster } from '@/components/ui/toaster';
import { setVoiceOutputEnabled, voiceOutputEnabled } from '@/utils/voice-output';
import { useTranslation } from 'react-i18next';
import { InputGroup } from '@/components/ui/input-group';
import { footerStyles } from './footer-styles';
import AIStateIndicator from './ai-state-indicator';
import { useFooter } from '@/hooks/footer/use-footer';
import { useGenerationSession } from '@/hooks/utils/use-generation-session';
import { generationSession, type GenerationMode } from '@/utils/generation-session';
import MemoryReferences from './memory-references';
import SessionControls from './session-controls';
import {useSessionMemory} from '@/hooks/utils/use-session-memory';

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
  <Box
    {...footerStyles.footer.toggleButton}
    onClick={onToggle}
    color="whiteAlpha.500"
    style={{
      transform: isCollapsed ? 'rotate(180deg)' : 'rotate(0deg)',
    }}
  >
    <FiChevronDown />
  </Box>
));

ToggleButton.displayName = 'ToggleButton';

const ActionButtons = memo(({ micOn, onMicToggle, onInterrupt }: ActionButtonsProps) => (
  <HStack gap={2}>
    <IconButton
      aria-label={micOn ? '停止录音' : '开始本次录音'}
      title={micOn ? '麦克风正在录音，点击停止' : '麦克风关闭，点击后请求本次录音'}
      bg={micOn ? 'green.500' : 'red.500'}
      {...footerStyles.footer.actionButton}
      onClick={onMicToggle}
    >
      {micOn ? <BsMicFill /> : <BsMicMuteFill />}
    </IconButton>
    <IconButton
      aria-label="停止生成和语音"
      bg="yellow.500"
      {...footerStyles.footer.actionButton}
      onClick={onInterrupt}
    >
      <IoHandRightSharp size="24" />
    </IconButton>
  </HStack>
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

  return (
    <InputGroup flex={1}>
      <Box position="relative" width="100%">
        <Textarea
          value={value}
          onChange={onChange}
          onKeyDown={onKeyDown}
          onCompositionStart={onCompositionStart}
          onCompositionEnd={onCompositionEnd}
          placeholder={t('footer.typeYourMessage')}
          {...footerStyles.footer.input}
        />
      </Box>
    </InputGroup>
  );
});

MessageInput.displayName = 'MessageInput';

// Main component
function Footer({ isCollapsed = false, onToggle }: FooterProps): JSX.Element {
  const generation=useGenerationSession();const sessionMemory=useSessionMemory();
  const [voiceEnabled, setVoiceEnabled] = useState(voiceOutputEnabled());
  useEffect(() => {
    const listener = (e: Event) => setVoiceEnabled((e as CustomEvent<boolean>).detail);
    window.addEventListener('astra-voice-output', listener);
    return () => window.removeEventListener('astra-voice-output', listener);
  }, []);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [voiceError, setVoiceError] = useState('');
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
    handleInterrupt,
    handleMicToggle,
    micOn,
  } = useFooter();

  return (
    <Box {...footerStyles.footer.container(isCollapsed)}>
      <ToggleButton isCollapsed={isCollapsed} onToggle={onToggle} />

      <Box pt="0" px="4">
        <button role="switch" aria-label="本地语音回复" aria-checked={voiceEnabled} disabled={voiceBusy} style={{fontSize:14,fontWeight:650,minHeight:34,padding:'5px 12px',marginBottom:6,borderRadius:8,border:`1px solid ${voiceEnabled ? '#72d8b4' : '#7a8ca6'}`,background:voiceEnabled ? '#215548' : '#25344b',color:'#f3f6fc'}} onClick={() => void toggleVoice()}>{voiceBusy ? '正在确认核心设置…' : voiceEnabled ? '🔊 语音回复已开启' : '🔇 语音回复已关闭'}</button>
        {voiceError && <Box role="alert" fontSize="12px" color="#ffbdc5">{voiceError}</Box>}
        <Box display="inline-flex" flexWrap="wrap" gap="8px" alignItems="center" ml="8px">
          <label>本次发送 <select aria-label="本次生成模式" value={generation.selection} disabled={generationSession.isBusy()} onChange={(e) => {try{generationSession.select(e.target.value as GenerationMode);}catch{toaster.create({title:'此模式当前不可用',type:'error'});}}} style={{background:'#25344b',color:'#f3f6fc',padding:6,borderRadius:6}}><option value="normal">普通</option><option value="deep" disabled={!generation.features.enabled || !generation.features.thinking_enabled}>深入 · 仅本轮</option></select></label>
          <button disabled={!window.astra} title={window.astra ? '打开可信记忆管理与摘要预览' : '完整记忆中心请使用Electron普通窗口'} onClick={() => window.dispatchEvent(new Event('astra-open-memory'))} style={{background:'#25344b',padding:6,borderRadius:6,opacity:window.astra ? 1 : .6}}>{window.astra ? '记忆管理' : '记忆管理请用桌面版'}</button>
          <MemoryReferences />
        </Box>
        <SessionControls />
        {generation.notice && <Box role="status" fontSize="12px">{generation.notice}</Box>}
        <HStack width="100%" gap={4}>
          <Box>
            <Box mb="1.5">
              <AIStateIndicator />
            </Box>
            <ActionButtons
              micOn={micOn}
              onMicToggle={handleMicToggle}
              onInterrupt={handleInterrupt}
            />
          </Box>

          <MessageInput
            value={inputValue}
            onChange={handleInputChange}
            onKeyDown={handleKeyPress}
            onCompositionStart={handleCompositionStart}
            onCompositionEnd={handleCompositionEnd}
          />
          <button className="astra-send-message" aria-label="发送消息" disabled={!inputValue.trim() || generationSession.isBusy() || sessionMemory.blocked} onClick={() => void handleSend()}>发送</button>
        </HStack>
      </Box>
    </Box>
  );
}

export default Footer;
