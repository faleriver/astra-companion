import { useSyncExternalStore } from 'react';
import { useCharacterMotion } from '@/hooks/utils/use-character-motion';
import { characterModelPreferences } from '@/utils/character-model';
import { characterMotionPreferences, type CharacterMotionMode } from '@/utils/character-motion';
import './character-motion-settings.css';

const modes: { value: CharacterMotionMode; label: string; detail: string }[] = [
  { value: 'natural', label: '自然', detail: '视线跟随、聊天情绪和丰富的全身动作' },
  { value: 'quiet', label: '安静', detail: '减小动作幅度，专注时轻轻陪伴' },
  { value: 'off', label: '关闭增强', detail: '停止增强动作，保留眨眼与真实语音口型' },
];

export default function CharacterMotionSettings(): JSX.Element {
  const { mode, reducedMotion } = useCharacterMotion();
  const { model } = useSyncExternalStore(characterModelPreferences.subscribe, characterModelPreferences.getSnapshot);
  const original = model === 'white-dragon';
  return <section className="character-motion-settings" aria-labelledby="character-motion-title">
    <div className="character-motion-heading">
      <div><h3 id="character-motion-title">角色动作</h3><p>{original ? '用白龙原画的表情、视线与轻姿态回应。' : '选择她陪伴你的方式。'}</p></div>
      <button type="button" onClick={() => {
        if (original) window.dispatchEvent(new CustomEvent('astra-original-dragon-action', { detail: 'greet' }));
        else characterMotionPreferences.preview();
      }}
        disabled={mode === 'off' || reducedMotion} title="预览一个轻微点头">试试看</button>
    </div>
    <div className="character-motion-options" role="group" aria-label="角色动作模式">
      {modes.map((item) => <button key={item.value} type="button" aria-pressed={mode === item.value}
        onClick={() => characterMotionPreferences.setMode(item.value)}>
        <strong>{item.label}</strong><span>{original && item.value === 'natural' ? '原画表情、视线和轻动作' : item.detail}</span>
      </button>)}
    </div>
    <small>{reducedMotion
      ? '已遵循系统的“减少动态效果”，增强动作暂停；眨眼和语音口型保留。'
      : '工作专注时动作会进一步减弱。此偏好仅保存在本机，不改变语音或权限。'}</small>
  </section>;
}
