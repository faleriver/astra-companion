import { useState, useSyncExternalStore } from 'react';
import type { PetSize } from '../../../../shared/astra';
import { useMode } from '@/context/mode-context';
import { characterModelPreferences, characterModels } from '@/utils/character-model';
import { characterAnimationPreferences } from '@/utils/character-animation';
import { characterFacePreferences } from '@/utils/character-face';
import { approvedAstraCubism, astraCubismPreference } from '@/utils/astra-cubism-release';
import './character-appearance-settings.css';

const petSizes: { value: PetSize; label: string }[] = [
  { value: 'standard', label: '标准' }, { value: 'large', label: '大' }, { value: 'extra-large', label: '特大' },
];

export default function CharacterAppearanceSettings(): JSX.Element {
  const { size, isElectron } = useMode();
  const [sizeError, setSizeError] = useState(false);
  const { model } = useSyncExternalStore(characterModelPreferences.subscribe, characterModelPreferences.getSnapshot);
  const animation = useSyncExternalStore(characterAnimationPreferences.subscribe, characterAnimationPreferences.getSnapshot);
  const face = useSyncExternalStore(characterFacePreferences.subscribe, characterFacePreferences.getSnapshot);
  const usesOriginal = useSyncExternalStore(astraCubismPreference.subscribe, astraCubismPreference.getSnapshot);

  return <section className="character-appearance-settings" aria-labelledby="character-appearance-title">
    <div className="character-appearance-heading">
      <div>
        <h3 id="character-appearance-title">角色外观</h3>
        <p>在三位桌面形象之间自由切换，共享同一套 Astra 记忆，保留各自独立性格与口吻。</p>
      </div>
      <span className="character-appearance-local">本机外观</span>
    </div>
    <div className="character-appearance-options character-model-options" role="group" aria-label="角色外观">
      {characterModels.map(({ value, label, detail }) => <button type="button" key={value} aria-pressed={model === value}
        onClick={() => characterModelPreferences.setModel(value)}>
        <i className={`appearance-swatch appearance-${value}`} aria-hidden="true" />
        <strong>{label}</strong><span>{detail}</span>
      </button>)}
    </div>
    {isElectron && <>
      <h4>桌宠大小</h4>
      <div className="character-appearance-options" role="group" aria-label="桌宠大小">
        {petSizes.map(({ value, label }) => <button type="button" key={value} aria-pressed={size === value}
          onClick={() => { void window.astra?.setPetSize(value).then(result => setSizeError(!result.ok), () => setSizeError(true)); }}>
          <strong>{label}</strong>
        </button>)}
      </div>
      {sizeError && <small role="status">桌宠大小未保存，请重试。</small>}
    </>}
    <h4>动画模式</h4>
    <div className="character-appearance-options character-variant-options" role="group" aria-label="动画模式">
      <button type="button" aria-pressed={animation.mode === 'video'} onClick={() => characterAnimationPreferences.setMode('video')}>
        <strong>动画质感</strong><span>待机、说话与动作优先使用透明循环视频，画风统一零闪回（未就绪时自动回退 2D）。</span>
      </button>
      <button type="button" aria-pressed={animation.mode === 'interactive-2d'} onClick={() => characterAnimationPreferences.setMode('interactive-2d')}>
        <strong>灵动交互（2D 省电）</strong><span>实时 2D 驱动，支持眼神追鼠标、精准音频口型与猫耳微颤，内存占用更轻。</span>
      </button>
    </div>
    <h4>聊天表情</h4>
    <div className="character-appearance-options character-variant-options" role="group" aria-label="聊天表情">
      <button type="button" aria-pressed={face.mode === 'natural'} onClick={() => characterFacePreferences.setMode('natural')}>
        <strong>自然表情</strong><span>聊天时自然微笑、倾听、害羞与惊讶，保留眨眼与语音口型。</span>
      </button>
      <button type="button" aria-pressed={face.mode === 'basic'} onClick={() => characterFacePreferences.setMode('basic')}>
        <strong>基础表情</strong><span>保持基础神态，仅保留眨眼与实时语音口型，随时可切回。</span>
      </button>
    </div>
    <small>立即生效，当前聊天、语音和身体动作会继续。</small>
    {model === 'white-dragon' && approvedAstraCubism && <>
      <h4>白龙播放方式</h4>
      <div className="character-appearance-options character-variant-options" role="group" aria-label="白龙播放方式">
        <button type="button" aria-pressed={!usesOriginal} onClick={() => astraCubismPreference.setFallback(false)}>
          <strong>Cubism</strong><span>使用已验证的模型与动作，加载失败时恢复原画。</span>
        </button>
        <button type="button" aria-pressed={usesOriginal} onClick={() => astraCubismPreference.setFallback(true)}>
          <strong>原画播放</strong><span>立即切回原画，继续当前对话。</span>
        </button>
      </div>
    </>}
    <small>切换外观不会重置对话或记忆。你的选择仅保存在本机。</small>
  </section>;
}
