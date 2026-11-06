import { useSyncExternalStore } from 'react';
import { useCharacterAppearance } from '@/hooks/utils/use-character-appearance';
import { characterAppearancePreferences, type CharacterAppearanceStyle } from '@/utils/character-appearance';
import { characterModelPreferences, type CharacterModel } from '@/utils/character-model';
import { whiteDragonVariant } from '@/utils/white-dragon-variant';
import './character-appearance-settings.css';

const models: { value: CharacterModel; label: string; detail: string }[] = [
  { value: 'white-dragon', label: '白龙', detail: '银发、白翼与浅紫礼服' },
  { value: 'mao', label: '魔女 Mao', detail: '保留原来的 Live2D 形象' },
];
const styles: { value: CharacterAppearanceStyle; label: string; detail: string }[] = [
  { value: 'soft', label: '柔和', detail: '轻柔笑意，淡淡红晕' },
  { value: 'bright', label: '明快', detail: '更有精神，笑意更鲜明' },
  { value: 'original', label: '原始', detail: '恢复角色原有面容' },
];
export default function CharacterAppearanceSettings(): JSX.Element {
  const { style } = useCharacterAppearance();
  const { model } = useSyncExternalStore(characterModelPreferences.subscribe, characterModelPreferences.getSnapshot);
  const variant = useSyncExternalStore(whiteDragonVariant.subscribe, whiteDragonVariant.getSnapshot);
  return <section className="character-appearance-settings" aria-labelledby="character-appearance-title">
    <div className="character-appearance-heading"><div><h3 id="character-appearance-title">角色外观</h3><p>选择普通窗口和透明桌宠显示的角色。</p></div><span className="character-appearance-local">本机外观</span></div>
    <div className="character-appearance-options character-model-options" role="group" aria-label="角色外观">
      {models.map(({ value, label, detail }) => <button type="button" key={value} aria-pressed={model === value}
        onClick={() => characterModelPreferences.setModel(value)}>
        <i className={`appearance-swatch appearance-${value}`} aria-hidden="true" />
        <strong>{label}</strong><span>{detail}</span>
      </button>)}
    </div>
    {model === 'white-dragon' && <>
      <h4>白龙动作</h4>
      <div className="character-appearance-options character-variant-options" role="group" aria-label="白龙动作版本">
        <button type="button" aria-pressed={variant === 'coordinated'} onClick={() => whiteDragonVariant.set('coordinated')}>
          <strong>全身协同 · 试用</strong><span>完整致意，膝盖、衣袖、翼膜和腰饰一起验收</span>
        </button>
        <button type="button" aria-pressed={variant === 'detailed'} onClick={() => whiteDragonVariant.set('detailed')}>
          <strong>精细动作 · 预览</strong><span>同一形象连续行走，肩腰与发裙分别跟随</span>
        </button>
        <button type="button" aria-pressed={variant === 'retake'} onClick={() => whiteDragonVariant.set('retake')}>
          <strong>关节返修 · 验收</strong><span>保留原画站姿，试做换重屈膝和低位屈肘</span>
        </button>
        <button type="button" aria-pressed={variant === 'classic'} onClick={() => whiteDragonVariant.set('classic')}>
          <strong>原有版本</strong><span>保留此前的立绘和动作</span>
        </button>
      </div>
      <small>羽毛菜单可以播放协同致意，或切回关节返修。</small>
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
