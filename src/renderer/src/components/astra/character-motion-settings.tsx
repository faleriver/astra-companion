import { useSyncExternalStore } from 'react';
import { useCharacterMotion } from '@/hooks/utils/use-character-motion';
import { characterModelPreferences } from '@/utils/character-model';
import { characterMotionPreferences, type CharacterMotionMode } from '@/utils/character-motion';
import { whiteDragonAttention } from '@/utils/white-dragon-attention';
import './character-motion-settings.css';

const modes: { value: CharacterMotionMode; label: string; detail: string }[] = [
  { value: 'natural', label: '自然', detail: '柔和呼吸、视线跟随和状态微动作' },
  { value: 'quiet', label: '安静', detail: '减小动作幅度，专注时轻轻陪伴' },
  { value: 'off', label: '关闭增强', detail: '停止增强动作，保留眨眼与真实语音口型' },
];

export default function CharacterMotionSettings(): JSX.Element {
  const { mode, reducedMotion } = useCharacterMotion();
  const { model } = useSyncExternalStore(characterModelPreferences.subscribe, characterModelPreferences.getSnapshot);
  const attention = useSyncExternalStore(whiteDragonAttention.subscribe, whiteDragonAttention.getSnapshot);
  const isDragon = model === 'white-dragon';
  return <section className="character-motion-settings" aria-labelledby="character-motion-title">
    <div className="character-motion-heading">
      <div><h3 id="character-motion-title">角色动作</h3><p>选择她陪伴你的方式。</p></div>
      <button type="button" onClick={() => isDragon ? whiteDragonAttention.preview() : characterMotionPreferences.preview()}
        disabled={mode === 'off' || reducedMotion} title={isDragon ? '预览白龙挥手' : '预览一个轻微点头'}>试试看</button>
    </div>
    {isDragon && <label className="white-dragon-attention">
      <input type="checkbox" checked={attention} onChange={event => whiteDragonAttention.setEnabled(event.target.checked)} />
      <span><strong>白龙主动小动作</strong><small>自然模式下，桌宠空闲时偶尔探头、伸展或换个站姿。工作专注时暂停。</small></span>
    </label>}
    <div className="character-motion-options" role="group" aria-label="角色动作模式">
      {modes.map((item) => <button key={item.value} type="button" aria-pressed={mode === item.value}
        onClick={() => characterMotionPreferences.setMode(item.value)}>
        <strong>{item.label}</strong><span>{item.detail}</span>
      </button>)}
    </div>
    <small>{reducedMotion
      ? '已遵循系统的“减少动态效果”，增强动作暂停；眨眼和语音口型保留。'
      : '工作专注时动作会进一步减弱。此偏好仅保存在本机，不改变语音或权限。'}</small>
  </section>;
}
