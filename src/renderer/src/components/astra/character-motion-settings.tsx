import { useCharacterMotion } from '@/hooks/utils/use-character-motion';
import { characterMotionPreferences, type CharacterMotionMode } from '@/utils/character-motion';
import './character-motion-settings.css';

const modes: { value: CharacterMotionMode; label: string; detail: string }[] = [
  { value: 'natural', label: '自然', detail: '视线跟随、原画表情、聊天情绪与全身微动' },
  { value: 'quiet', label: '安静', detail: '减小动作幅度，专注时轻轻陪伴' },
  { value: 'off', label: '关闭增强', detail: '停止增强动作，保留眨眼与真实语音口型' },
];

export default function CharacterMotionSettings(): JSX.Element {
  const { mode, reducedMotion } = useCharacterMotion();
  return <section className="character-motion-settings" aria-labelledby="character-motion-title">
    <div className="character-motion-heading">
      <div><h3 id="character-motion-title">角色动作</h3><p>三位形象共用原画表情、视线与全身微动系统。</p></div>
      <button type="button" onClick={() => {
        window.dispatchEvent(new CustomEvent('astra-original-dragon-action', { detail: 'greet' }));
      }}
        disabled={mode === 'off' || reducedMotion} title="预览一个轻微欠礼">试试看</button>
    </div>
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
