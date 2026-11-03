import { useCharacterAppearance } from '@/hooks/utils/use-character-appearance';
import { characterAppearancePreferences, type CharacterAppearanceStyle } from '@/utils/character-appearance';
import './character-appearance-settings.css';

const styles: { value: CharacterAppearanceStyle; label: string; detail: string }[] = [
  { value: 'soft', label: '柔和', detail: '轻柔笑意，淡淡红晕' },
  { value: 'bright', label: '明快', detail: '更有精神，笑意更鲜明' },
  { value: 'original', label: '原始', detail: '恢复角色原有面容' },
];
export default function CharacterAppearanceSettings(): JSX.Element {
  const { style } = useCharacterAppearance();
  return <section className="character-appearance-settings" aria-labelledby="character-appearance-title">
    <div className="character-appearance-heading"><div><h3 id="character-appearance-title">表情风格</h3><p>在原有形象上，添一点喜欢的神采。</p></div><span className="character-appearance-local">本机外观</span></div>
    <div className="character-appearance-options" role="group" aria-label="人物形象风格">
      {styles.map((item) => <button type="button" key={item.value} aria-pressed={style === item.value}
        onClick={() => characterAppearancePreferences.setStyle(item.value)}>
        <i className={`appearance-swatch appearance-${item.value}`} aria-hidden="true"><span /></i>
        <strong>{item.label}</strong><span>{item.detail}</span>
      </button>)}
    </div>
    <small>微调现有角色的神态，聊天中的情绪和语音口型优先。可随时恢复原始；此偏好仅保存在本机。</small>
  </section>;
}
