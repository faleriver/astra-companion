import { Fragment, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { FiActivity, FiArrowLeft, FiAward, FiCheck, FiCompass, FiFeather, FiHeart, FiSmile, FiStar, FiWind } from 'react-icons/fi';
import { useCharacterMotion } from '@/hooks/utils/use-character-motion';
import { characterModelPreferences } from '@/utils/character-model';
import { whiteDragonVariant } from '@/utils/white-dragon-variant';
import { characterMotionPreferences } from '@/utils/character-motion';
import { whiteDragonAttention } from '@/utils/white-dragon-attention';
import { whiteDragonRetakeActions, type WhiteDragonRetakeAction } from '@/utils/white-dragon-retake-actions';
import type { DragonEffectCue } from '@/utils/white-dragon-rig';
import './character-actions.css';

type Gesture = 'greet' | 'nod' | 'curious' | 'look-around';
type Action = { label: string; detail: string; icon: typeof FiSmile; group?: string } &
  ({ gesture: Gesture } | { effect: DragonEffectCue } | { retake: WhiteDragonRetakeAction });
const actions: Action[] = [
  { gesture: 'greet', label: '打招呼', detail: '轻轻转身，向你致意', icon: FiSmile },
  { gesture: 'nod', label: '点点头', detail: '一个轻快的认可', icon: FiCheck },
  { gesture: 'curious', label: '好奇歪头', detail: '停一会儿，再回正', icon: FiCompass },
  { gesture: 'look-around', label: '左右看看', detail: '轻轻环顾桌面', icon: FiArrowLeft },
];
const dragonActions: Action[] = [
  { effect: { choreography: 'turn' }, group: '转身与步态', label: '转身回眸', detail: '转过身，稍停一下再看向你', icon: FiCompass },
  { effect: { choreography: 'walk' }, label: '优雅漫步', detail: '收起聊天时走向桌面另一侧', icon: FiActivity },
  { effect: { choreography: 'armsfold', emotion: 'proud' }, label: '抱臂看你', detail: '收拢双臂，带一点点得意', icon: FiAward },
  { effect: { gesture: 'wave', emotion: 'warm' }, group: '陪伴互动', label: '挥手打招呼', detail: '抬手时肩膀和衣袖也跟着动', icon: FiSmile },
  { effect: { gesture: 'bow', emotion: 'warm' }, label: '欠身行礼', detail: '轻轻低头，翼尖随后收拢', icon: FiCheck },
  { effect: { gesture: 'listen', emotion: 'warm' }, label: '认真听你说', detail: '侧身靠近，轻轻点头回应', icon: FiHeart },
  { effect: { gesture: 'comfort', emotion: 'concerned' }, label: '温柔安慰', detail: '放缓动作，低头陪你一会儿', icon: FiFeather },
  { effect: { gesture: 'delight', emotion: 'happy' }, group: '心情与表情', label: '开心庆祝', detail: '轻快起伏，翼尖和裙摆跟着欢喜', icon: FiStar },
  { effect: { gesture: 'bashful', emotion: 'shy' }, label: '有点害羞', detail: '避开一下目光，再偷偷看向你', icon: FiHeart },
  { effect: { gesture: 'proud', emotion: 'proud' }, label: '小小得意', detail: '扬起下巴，舒展龙翼', icon: FiAward },
  { effect: { gesture: 'surprise', emotion: 'curious' }, label: '咦，真的吗', detail: '抬头微微张翼，再慢慢回落', icon: FiCompass },
  { effect: { gesture: 'peek', emotion: 'curious' }, label: '探头看看', detail: '凑近一点，再眨一只眼', icon: FiCompass },
  { effect: { gesture: 'flutter', emotion: 'happy' }, label: '开心抖翅', detail: '轻快振翼，尾尖一起摆动', icon: FiFeather },
  { effect: { gesture: 'nestle', emotion: 'shy' }, label: '收翅歪头', detail: '侧头、收翼，微微脸红', icon: FiSmile },
  { effect: { gesture: 'stretch' }, group: '放松与待机', label: '伸个懒腰', detail: '肩臂舒展，龙翼慢慢打开', icon: FiWind },
  { effect: { gesture: 'sway', emotion: 'happy' }, label: '换个站姿', detail: '转移重心，裙摆和尾巴跟上', icon: FiActivity },
  { effect: { gesture: 'ponder', emotion: 'focused' }, label: '让我想想', detail: '稍稍歪头，视线游移后回到你身上', icon: FiCompass },
  { effect: { gesture: 'lookaround' }, label: '悠闲环顾', detail: '左右看看，发梢和尾巴慢慢跟上', icon: FiArrowLeft },
];
const retakeActions: Action[] = [
  { retake: 'knee', group: '关节返修', label: '换重屈膝', detail: '观察膝盖轮廓、脚踝和鞋的跟随', icon: FiActivity },
  { retake: 'arm', label: '低位屈肘', detail: '观察肘部、手腕和衣袖的连接', icon: FiFeather },
];
const coordinatedActions: Action[] = [
  { retake: 'greeting', group: '全身协同', label: '全身协同致意', detail: '看她换重屈膝、轻轻抬手，再收住衣饰', icon: FiFeather },
];

export default function CharacterActions({ chatOpen }: { chatOpen: boolean }): JSX.Element {
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const keyboardOpen = useRef(false);
  const { mode, reducedMotion } = useCharacterMotion();
  const { model } = useSyncExternalStore(characterModelPreferences.subscribe, characterModelPreferences.getSnapshot);
  const dragonVariant = useSyncExternalStore(whiteDragonVariant.subscribe, whiteDragonVariant.getSnapshot);
  const retake = model === 'white-dragon' && dragonVariant === 'retake';
  const coordinated = model === 'white-dragon' && dragonVariant === 'coordinated';
  const shownActions = coordinated ? coordinatedActions : retake ? retakeActions : model === 'white-dragon' ? dragonActions.map(action =>
    dragonVariant === 'detailed' && 'effect' in action && action.effect.choreography === 'turn'
      ? { ...action, label: '侧头回望', detail: '轻轻侧头、换重心，再看向你' } : action) : actions;
  const disabled = mode === 'off' || reducedMotion;
  const close = (restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus({ preventScroll: true });
  };
  useEffect(() => { setOpen(false); }, [chatOpen]);
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      if (keyboardOpen.current) menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')
        ?.focus({ preventScroll: true });
      keyboardOpen.current = false;
    });
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !wrapperRef.current?.contains(event.target)) close();
    };
    const visibility = () => { if (document.visibilityState === 'hidden') close(); };
    // XWayland can emit transient native blur/resize while a transparent pet
    // still owns this menu. Dismiss on a real outside interaction instead.
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('visibilitychange', visibility);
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
    buttons[index].focus({ preventScroll: true });
  };
  return <div className="pet-character-actions" ref={wrapperRef}
    onPointerDown={(event) => event.stopPropagation()} onMouseDown={(event) => event.stopPropagation()}
    onMouseUp={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}>
    <button ref={triggerRef} type="button" className={open ? 'selected' : ''} title="角色小动作"
      aria-label="角色小动作" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? 'pet-character-actions-menu' : undefined}
      onClick={(event) => {
        if (open) { close(true); return; }
        keyboardOpen.current = event.detail === 0;
        setOpen(true);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); close(true); }
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        event.preventDefault();
        if (open) menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')
          ?.focus({ preventScroll: true });
        else { keyboardOpen.current = true; setOpen(true); }
      }}>
      <FiFeather />
    </button>
    {open && <div className="pet-character-actions-menu" id="pet-character-actions-menu" ref={menuRef}
      role="menu" aria-label="角色小动作" onKeyDown={moveFocus}>
      <div className="pet-character-actions-title"><strong>陪你动一动</strong><span>本地小动作</span></div>
      {disabled && <p className="pet-character-actions-note" role="note">{reducedMotion
        ? '系统已开启减少动态效果，增强动作暂停。'
        : '增强动作已关闭，可在角色动作设置中开启。'}</p>}
      {shownActions.map((action) => <Fragment key={action.label}>
      {action.group && <div className="pet-character-actions-group" role="presentation">{action.group}</div>}
      <button type="button" role="menuitem" disabled={disabled}
        onClick={() => {
          if (disabled) return;
          if ('retake' in action) whiteDragonRetakeActions.play(action.retake);
          else if ('effect' in action) whiteDragonAttention.preview(action.effect);
          else characterMotionPreferences.preview(action.gesture);
          close(true);
        }}>
        <action.icon aria-hidden="true" /><span><strong>{action.label}</strong><small>{action.detail}</small></span>
      </button></Fragment>)}
      {model === 'white-dragon' && <button type="button" role="menuitem" onClick={() => {
        whiteDragonVariant.set(coordinated ? 'retake' : 'coordinated');
        close(true);
      }}><FiCompass aria-hidden="true" /><span><strong>{coordinated ? '切回关节返修' : '试用全身协同'}</strong>
        <small>{coordinated ? '回到上一版的屈膝和屈肘' : '试一段完整的全身致意'}</small></span></button>}
      {model === 'white-dragon' && !coordinated && dragonVariant !== 'classic' && <button type="button" role="menuitem" onClick={() => {
        whiteDragonVariant.set(retake ? 'detailed' : 'retake');
        close(true);
      }}><FiCompass aria-hidden="true" /><span><strong>{retake ? '切到精细动作' : '切到关节返修'}</strong>
        <small>{retake ? '在精细版试走新版步态' : '单独检查膝盖和肘部'}</small></span></button>}
      <button className="pet-character-actions-settings" type="button" role="menuitem" onClick={() => {
        close(); window.dispatchEvent(new CustomEvent('astra-open-assistant', { detail: { tab: '角色' } }));
      }}>角色动作设置 <FiArrowLeft className="pet-actions-settings-arrow" aria-hidden="true" /></button>
      <span className="pet-character-actions-footnote">{coordinated ? '手动播放 · 可随时切回' : retake ? '原画站姿 · 手动播放关节动作' : '随心预览 · 聊天时也会自然回应'}</span>
    </div>}
  </div>;
}
