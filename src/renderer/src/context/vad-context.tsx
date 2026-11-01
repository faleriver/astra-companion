import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useSendAudio } from '@/hooks/utils/use-send-audio';
import { wsService } from '@/services/websocket-service';
import { useAiState } from './ai-state-context';
import { audioTaskQueue } from '@/utils/task-queue';
import { toaster } from '@/components/ui/toaster';
import { generationSession } from '@/utils/generation-session';
export interface VADSettings { positiveSpeechThreshold: number; negativeSpeechThreshold: number; redemptionFrames: number; }
interface VADState {
  autoStopMic: boolean; micOn: boolean; setMicOn(value: boolean): void; setAutoStopMic(value: boolean): void;
  startMic(): Promise<void>; stopMic(): void; previousTriggeredProbability: number; setPreviousTriggeredProbability(value: number): void;
  settings: VADSettings; updateSettings(value: VADSettings): void;
  autoStartMicOn: boolean; setAutoStartMicOn(value: boolean): void; autoStartMicOnConvEnd: boolean; setAutoStartMicOnConvEnd(value: boolean): void;
}
interface Recording {
  stream: MediaStream; context: AudioContext; source: MediaStreamAudioSourceNode;
  node: AudioWorkletNode | ScriptProcessorNode; gain: GainNode; chunks: Float32Array[];
  frames: number; closed: boolean; flushResolve?: () => void;
}
const messages: Record<string, string> = {
  NotAllowedError: '麦克风权限被拒绝，请在本次授权框允许录音',
  NotFoundError: '没有找到可用麦克风', NotReadableError: '麦克风暂时无法读取，可能被其他程序占用',
  SecurityError: '当前页面不允许音频采集', AudioContextSuspended: '音频上下文未启动，请再次点击开始录音',
};
export const VADContext = createContext<VADState | null>(null);
export function VADProvider({ children }: { children: ReactNode }) {
  const [micOn, setMicOn] = useState(false);
  const [previousTriggeredProbability, setPreviousTriggeredProbability] = useState(0);
  const [settings, updateSettings] = useState<VADSettings>({ positiveSpeechThreshold: 50, negativeSpeechThreshold: 35, redemptionFrames: 35 });
  const recording = useRef<Recording | null>(null); const generation = useRef(0); const starting = useRef(false); const timer = useRef<number>();
  const { sendAudioPartition } = useSendAudio(); const sendRef = useRef(sendAudioPartition); sendRef.current = sendAudioPartition;
  const { aiState, setAiState } = useAiState(); const aiStateRef = useRef(aiState); aiStateRef.current = aiState; const stateRef = useRef(setAiState); stateRef.current = setAiState;
  const report = (stage: string, code = 'OK', extra: Record<string, number | boolean> = {}) => { void window.astra?.reportMicrophoneStatus({ stage, code, recording: stage === 'recording', ...extra }); };
  const finish = useCallback(async (send: boolean, reason: string) => {
    generation.current += 1; starting.current = false; clearTimeout(timer.current);
    const current = recording.current; recording.current = null;
    setMicOn(false); setPreviousTriggeredProbability(0); stateRef.current('idle');
    void window.astra?.microphoneConsent(false);
    if (!current) return;
    report('stopping', reason);
    // Revoke hardware access before resampling or any upload.
    current.stream.getTracks().forEach((track) => track.stop());
    const captureNode = current.node;
    if (captureNode instanceof AudioWorkletNode) {
      await new Promise<void>((resolve) => { const timeout = window.setTimeout(resolve, 300); current.flushResolve = () => { clearTimeout(timeout); resolve(); }; captureNode.port.postMessage('flush'); });
    }
    current.closed = true; current.source.disconnect(); current.node.disconnect(); current.gain.disconnect();
    await current.context.close().catch(() => {});
    if (!send || wsService.getCurrentState() !== 'OPEN') { report('idle', 'CANCELLED'); return; }
    if (current.frames < current.context.sampleRate / 10) { report('idle', 'EMPTY_AUDIO'); return; }
    try {
      report('resample');
      const merged = new Float32Array(current.frames); let offset = 0;
      for (const chunk of current.chunks) { merged.set(chunk, offset); offset += chunk.length; }
      const outputFrames = Math.min(16000 * 60, Math.round(merged.length * 16000 / current.context.sampleRate));
      let pcm: Float32Array;
      if (current.context.sampleRate === 16000) pcm = merged;
      else {
        const offline = new OfflineAudioContext(1, outputFrames, 16000);
        const input = offline.createBuffer(1, merged.length, current.context.sampleRate);
        input.getChannelData(0).set(merged); const source = offline.createBufferSource(); source.buffer = input; source.connect(offline.destination); source.start();
        pcm = (await offline.startRendering()).getChannelData(0);
      }
      // No audio data is transmitted before an explicit finish. Cancellation leaves no server buffer.
      if (wsService.getCurrentState() !== 'OPEN') { report('idle', 'OFFLINE'); return; }
      report('sending', 'OK', { sample_rate: 16000, samples: pcm.length });
      await sendRef.current(pcm); report('idle', 'SENT', { sample_rate: 16000, samples: pcm.length });
    } catch (error) {
      const code = error instanceof Error ? error.name : 'UnknownError'; report('error', code);
      toaster.create({ title: `音频处理未完成（${code}）`, type: 'error' });
    }
  }, []);
  const stopMic = useCallback(() => { void finish(true, 'USER_STOP'); }, [finish]);
  const cancel = useCallback(() => { void finish(false, 'CANCELLED'); }, [finish]);
  const startMic = async () => {
    if (starting.current || recording.current) return;
    if (wsService.getCurrentState() !== 'OPEN') { toaster.create({ title: '请先连接本机对话服务', type: 'error' }); return; }
    starting.current = true; const thisGeneration = ++generation.current; let stage = 'consent';
    let stream: MediaStream | null = null; let context: AudioContext | null = null;
    try {
      // Start the silent audio engine inside the actual click gesture, before awaiting native consent.
      stage = 'context'; report(stage);
      try { context = new AudioContext({ sampleRate: 16000 }); } catch { context = new AudioContext(); }
      const resumePromise = context.resume();
      let resumeTimeout: number | undefined;
      try { await Promise.race([resumePromise, new Promise<never>((_resolve, reject) => { resumeTimeout = window.setTimeout(() => { const error = new Error('Audio engine suspended'); error.name = 'AudioContextSuspended'; reject(error); }, 2000); })]); }
      finally { clearTimeout(resumeTimeout); }
      stage = 'consent'; report(stage);
      const consent = window.astra ? await window.astra.microphoneConsent(true) : window.confirm('为本次语音输入启用麦克风？点击结束后才发送给当前本机对话服务。');
      if (!consent || thisGeneration !== generation.current) { report('idle', 'CANCELLED'); return; }
      if (aiStateRef.current === 'thinking-speaking' || generationSession.isBusy()) {
        const requestId=generationSession.stopRequested();
        if(requestId) wsService.sendMessage({ type: 'interrupt-signal',request_id:requestId,text: '' });
        audioTaskQueue.clearQueue(); window.dispatchEvent(new Event('astra-mute-audio'));
      }
      stage = 'device'; report(stage);
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: { ideal: 1 }, echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
      if (thisGeneration !== generation.current) { stream.getTracks().forEach((track) => track.stop()); return; }
      stage = 'context'; report(stage);
      const source = context.createMediaStreamSource(stream); const gain = context.createGain(); gain.gain.value = 0;
      let node: AudioWorkletNode | ScriptProcessorNode;
      const current: Recording = { stream, context, source, gain, node: null as unknown as AudioWorkletNode, chunks: [], frames: 0, closed: false };
      const collect = (input: Float32Array) => {
        if (current.closed || current.frames + input.length > context!.sampleRate * 60) return;
        const chunk = new Float32Array(input); current.chunks.push(chunk); current.frames += chunk.length;
        let sum = 0; for (const sample of chunk) sum += sample * sample;
        setPreviousTriggeredProbability(Math.min(1, Math.sqrt(sum / chunk.length) * 4));
      };
      stage = 'worklet'; report(stage);
      try {
        await context.audioWorklet.addModule(new URL('libs/astra-pcm-worklet.js', document.baseURI).href);
        const worklet = new AudioWorkletNode(context, 'astra-pcm', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
        worklet.port.onmessage = (event) => { if (event.data?.type === 'pcm') collect(event.data.samples); else if (event.data?.type === 'flushed') current.flushResolve?.(); };
        node = worklet;
      } catch {
        // A local worklet resource/policy failure must not prevent explicit manual recording.
        stage = 'processor-fallback'; report(stage, 'WORKLET_FALLBACK');
        const processor = context.createScriptProcessor(1024, 1, 1);
        processor.onaudioprocess = (event) => collect(event.inputBuffer.getChannelData(0)); node = processor;
      }
      current.node = node; recording.current = current; source.connect(node); node.connect(gain); gain.connect(context.destination);
      await context.resume();
      if (context.state !== 'running') { const error = new Error('Audio input context suspended'); error.name = 'AudioContextSuspended'; throw error; }
      if (thisGeneration !== generation.current) { cancel(); return; }
      setMicOn(true); stateRef.current('listening'); report('recording', 'OK', { sample_rate: context.sampleRate });
      timer.current = window.setTimeout(() => { void finish(true, 'TIME_LIMIT'); }, 60000);
    } catch (error) {
      const code = error instanceof Error ? error.name : 'UnknownError';
      stream?.getTracks().forEach((track) => track.stop()); if (context && context.state !== 'closed') void context.close();
      recording.current = null; setMicOn(false); void window.astra?.microphoneConsent(false); report('error', code);
      toaster.create({ title: `${messages[code] || '本次录音未启动'}（${stage}/${code}）`, type: 'error', duration: 8000 });
    } finally { starting.current = false; if (!recording.current && context && context.state !== 'closed') void context.close().catch(() => {}); }
  };
  useEffect(() => { window.addEventListener('astra-backend-offline', cancel); window.addEventListener('astra-stop-audio', cancel); return () => { window.removeEventListener('astra-backend-offline', cancel); window.removeEventListener('astra-stop-audio', cancel); cancel(); }; }, [cancel]);
  const noop = () => {};
  return <VADContext.Provider value={{ autoStopMic: false, micOn, setMicOn: (value) => { if (!value) cancel(); }, setAutoStopMic: noop, startMic, stopMic, previousTriggeredProbability, setPreviousTriggeredProbability, settings, updateSettings, autoStartMicOn: false, setAutoStartMicOn: noop, autoStartMicOnConvEnd: false, setAutoStartMicOnConvEnd: noop }}>{children}</VADContext.Provider>;
}
export function useVAD() { const context = useContext(VADContext); if (!context) throw new Error('VADProvider missing'); return context; }
