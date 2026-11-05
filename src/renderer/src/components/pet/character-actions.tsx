import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { FiActivity, FiArrowLeft, FiCheck, FiCompass, FiFeather, FiSmile, FiWind } from 'react-icons/fi';
import { useCharacterMotion } from '@/hooks/utils/use-character-motion';
import { characterModelPreferences } from '@/utils/character-model';
import { characterMotionPreferences } from '@/utils/character-motion';
import { whiteDragonAttention } from '@/utils/white-dragon-attention';
import type { DragonEffectCue } from '@/utils/white-dragon-rig';
import './character-actions.css';

type Gesture = 'greet' | 'nod' | 'curious' | 'look-around';
type Action = { label: string; detail: string; icon: typeof FiSmile } & ({ gesture: Gesture } | { effect: DragonEffectCue });
const actions: Action[] = [
  { gesture: 'greet', label: '打招呼', detail: '轻轻转身，向你致意', icon: FiSmile },
  { gesture: 'nod', label: '点点头', detail: '一个轻快的认可', icon: FiCheck },
  { gesture: 'curious', label: '好奇歪头', detail: '停一会儿，再回正', icon: FiCompass },
  { gesture: 'look-around', label: '左右看看', detail: '轻轻环顾桌面', icon: FiArrowLeft },
];
const dragonActions: Action[] = [
  { effect: { gesture: 'wave', emotion: 'warm' }, label: '挥手打招呼', detail: '抬手时肩膀和衣袖也跟着动', icon: FiSmile },
  { effect: { gesture: 'bow', emotion: 'warm' }, label: '欠身行礼', detail: '轻轻低头，翼尖随后收拢', icon: FiCheck },
  { effect: { gesture: 'stretch' }, label: '伸个懒腰', detail: '肩臂舒展，龙翼慢慢打开', icon: FiWind },
  { effect: { gesture: 'sway', emotion: 'happy' }, label: '换个站姿', detail: '转移重心，裙摆和尾巴跟上', icon: FiActivity },
  { effect: { gesture: 'peek', emotion: 'curious' }, label: '探头看看', detail: '凑近一点，再眨一只眼', icon: FiCompass },
  { effect: { gesture: 'flutter', emotion: 'happy' }, label: '开心抖翅', detail: '小幅振翼，尾尖轻摆', icon: FiFeather },
  { effect: { gesture: 'nestle', emotion: 'shy' }, label: '收翅歪头', detail: '侧头、收翼，微微脸红', icon: FiSmile },
];

export default function CharacterActions({ chatOpen }: { chatOpen: boolean }): JSX.Element {
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const { mode, reducedMotion } = useCharacterMotion();
  const { model } = useSyncExternalStore(characterModelPreferences.subscribe, characterModelPreferences.getSnapshot);
  const shownActions = model === 'white-dragon' ? dragonActions : actions;
  const disabled = mode === 'off' || reducedMotion;
  const close = (restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  };
  useEffect(() => { setOpen(false); }, [chatOpen]);
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus();
    });
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !wrapperRef.current?.contains(event.target)) close();
    };
    const dismiss = () => close();
    const visibility = () => { if (document.visibilityState === 'hidden') close(); };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('blur', dismiss);
    window.addEventListener('resize', dismiss);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('blur', dismiss);
      window.removeEventListener('resize', dismiss);
    };
  }, [open, disabled]);
  const moveFocus = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); return; }
    if (event.key === 'Tab') { close(true); return; }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const buttons = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') || []);
    if (!buttons.length) return;
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
      : (current + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length;
    buttons[index].focus();
  };
  return <div className="pet-character-actions" ref={wrapperRef}
    onPointerDown={(event) => event.stopPropagation()} onMouseDown={(event) => event.stopPropagation()}
    onMouseUp={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}>
    <button ref={triggerRef} type="button" className={open ? 'selected' : ''} title="角色小动作"
      aria-label="角色小动作" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? 'pet-character-actions-menu' : undefined}
      onClick={() => open ? close(true) : setOpen(true)}
      onKeyDown={(event) => { if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setOpen(true); } }}>
      <FiFeather />
    </button>
    {open && <div className="pet-character-actions-menu" id="pet-character-actions-menu" ref={menuRef}
      role="menu" aria-label="角色小动作" onKeyDown={moveFocus}>
      <div className="pet-character-actions-title"><strong>陪你动一动</strong><span>本地小动作</span></div>
      {disabled && <p className="pet-character-actions-note" role="note">{reducedMotion
        ? '系统已开启减少动态效果，增强动作暂停。'
        : '增强动作已关闭，可在角色动作设置中开启。'}</p>}
      {shownActions.map((action) => <button key={action.label} type="button" role="menuitem" disabled={disabled}
        onClick={() => {
          if (disabled) return;
          if ('effect' in action) whiteDragonAttention.preview(action.effect);
          else characterMotionPreferences.preview(action.gesture);
          close(true);
        }}>
        <action.icon aria-hidden="true" /><span><strong>{action.label}</strong><small>{action.detail}</small></span>
      </button>)}
      <button className="pet-character-actions-settings" type="button" role="menuitem" onClick={() => {
        close(); window.dispatchEvent(new CustomEvent('astra-open-assistant', { detail: { tab: '角色' } }));
      }}>角色动作设置 <FiArrowLeft className="pet-actions-settings-arrow" aria-hidden="true" /></button>
      <span className="pet-character-actions-footnote">只播放动画，不发送聊天或启动录音</span>
    </div>}
  </div>;
}
