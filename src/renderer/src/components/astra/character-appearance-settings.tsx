import { useState, useSyncExternalStore } from 'react';
import type { PetSize } from '../../../../shared/astra';
import { useMode } from '@/context/mode-context';
import { useCharacterAppearance } from '@/hooks/utils/use-character-appearance';
import { characterAppearancePreferences, type CharacterAppearanceStyle } from '@/utils/character-appearance';
import { characterModelPreferences, type CharacterModel } from '@/utils/character-model';
import { characterFacePreferences } from '@/utils/character-face';
import { approvedAstraCubism, astraCubismPreference } from '@/utils/astra-cubism-release';
import './character-appearance-settings.css';

const models: { value: CharacterModel; label: string; detail: string }[] = [
  { value: 'white-dragon', label: '白龙 · 原画', detail: '原始站姿、礼服与尾翼' },
  { value: 'mao', label: '魔女 Mao', detail: '保留原来的 Live2D 形象' },
];
const styles: { value: CharacterAppearanceStyle; label: string; detail: string }[] = [
  { value: 'soft', label: '柔和', detail: '轻柔笑意，淡淡红晕' },
  { value: 'bright', label: '明快', detail: '更有精神，笑意更鲜明' },
  { value: 'original', label: '原始', detail: '恢复角色原有面容' },
];
const petSizes: { value: PetSize; label: string }[] = [
  { value: 'standard', label: '标准' }, { value: 'large', label: '大' }, { value: 'extra-large', label: '特大' },
];
export default function CharacterAppearanceSettings(): JSX.Element {
  const { style } = useCharacterAppearance();
  const { size, isElectron } = useMode();
  const [sizeError, setSizeError] = useState(false);
  const { model } = useSyncExternalStore(characterModelPreferences.subscribe, characterModelPreferences.getSnapshot);
  const face = useSyncExternalStore(characterFacePreferences.subscribe, characterFacePreferences.getSnapshot);
  const usesOriginal = useSyncExternalStore(astraCubismPreference.subscribe, astraCubismPreference.getSnapshot);
  return <section className="character-appearance-settings" aria-labelledby="character-appearance-title">
    <div className="character-appearance-heading"><div><h3 id="character-appearance-title">角色外观</h3><p>选择普通窗口和透明桌宠显示的角色。</p></div><span className="character-appearance-local">本机外观</span></div>
    <div className="character-appearance-options character-model-options" role="group" aria-label="角色外观">
      {models.map(({ value, label, detail }) => <button type="button" key={value} aria-pressed={model === value}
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
    {model === 'white-dragon' && <small>站姿和服装沿用你选定的白龙原画。</small>}
    {model === 'white-dragon' && <>
      <h4>聊天表情</h4>
      <div className="character-appearance-options" role="group" aria-label="白龙聊天表情">
        <button type="button" aria-pressed={face.mode === 'natural'} onClick={() => characterFacePreferences.setMode('natural')}>
          <strong>自然表情</strong><span>聊天时自然微笑、倾听和害羞，保留眨眼与语音口型。</span>
        </button>
        <button type="button" aria-pressed={face.mode === 'basic'} onClick={() => characterFacePreferences.setMode('basic')}>
          <strong>基础表情</strong><span>使用原有表情方式，随时可以切回。</span>
        </button>
      </div>
      <small>立即生效，当前聊天、语音和身体动作会继续。</small>
    </>}
    {model === 'white-dragon' && approvedAstraCubism && <>
      <h4>白龙播放方式</h4>
      <div className="character-appearance-options" role="group" aria-label="白龙播放方式">
        <button type="button" aria-pressed={!usesOriginal} onClick={() => astraCubismPreference.setFallback(false)}>
          <strong>Cubism</strong><span>使用已验证的模型与动作，加载失败时恢复原画。</span>
        </button>
        <button type="button" aria-pressed={usesOriginal} onClick={() => astraCubismPreference.setFallback(true)}>
          <strong>原画播放</strong><span>立即切回原画，继续当前对话。</span>
        </button>
      </div>
    </>}
    {model === 'mao' && <>
      <h4>表情风格</h4>
      <div className="character-appearance-options" role="group" aria-label="魔女表情风格">
        {styles.map((item) => <button type="button" key={item.value} aria-pressed={style === item.value}
          onClick={() => characterAppearancePreferences.setStyle(item.value)}>
          <i className={`appearance-swatch appearance-${item.value}`} aria-hidden="true"><span /></i>
          <strong>{item.label}</strong><span>{item.detail}</span>
        </button>)}
      </div>
      <small>微调魔女的神态，聊天中的情绪和语音口型优先。</small>
    </>}
    <small>切换外观后可继续当前对话。你的选择保存在本机。</small>
  </section>;
}
