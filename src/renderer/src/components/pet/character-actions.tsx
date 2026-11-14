import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { FiArrowLeft, FiCheck, FiCompass, FiFeather, FiSmile, FiX } from 'react-icons/fi';
import { useCharacterMotion } from '@/hooks/utils/use-character-motion';
import { characterModelPreferences } from '@/utils/character-model';
import { characterMotionPreferences } from '@/utils/character-motion';
import { whiteDragonPerformanceActions } from '@/utils/white-dragon-performance-motion';
import { whiteDragonShows } from '@/utils/white-dragon-shows';
import { approvedAstraCubism, astraCubismPreference } from '@/utils/astra-cubism-release';
import './character-actions.css';

type Gesture = 'greet' | 'nod' | 'curious' | 'look-around';
type Action = { gesture: Gesture; label: string; detail: string; icon: typeof FiSmile };
const actions: Action[] = [
  { gesture: 'greet', label: '打招呼', detail: '轻轻转身，向你致意', icon: FiSmile },
  { gesture: 'nod', label: '点点头', detail: '一个轻快的认可', icon: FiCheck },
  { gesture: 'curious', label: '好奇歪头', detail: '停一会儿，再回正', icon: FiCompass },
  { gesture: 'look-around', label: '左右看看', detail: '轻轻环顾桌面', icon: FiArrowLeft },
];
export default function CharacterActions({ chatOpen }: { chatOpen: boolean }): JSX.Element {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const focusOnOpen = useRef<'first' | 'last' | null>(null);
  const { mode, reducedMotion } = useCharacterMotion();
  const { model } = useSyncExternalStore(characterModelPreferences.subscribe, characterModelPreferences.getSnapshot);
  const originalPlayback = useSyncExternalStore(astraCubismPreference.subscribe, astraCubismPreference.getSnapshot);
  const original = model === 'white-dragon';
  const shownActions = original ? [
    ...(!approvedAstraCubism || originalPlayback ? [{ id: 'listen-greet', label: '倾听后轻欠礼',
      detail: '看向你、轻轻致意，再回到原姿', icon: FiSmile },
    ...whiteDragonShows.map(action => ({ ...action, icon: FiSmile }))] : []),
    ...whiteDragonPerformanceActions.map(action => ({ ...action, icon: FiSmile })),
  ] : actions;
  const disabled = mode === 'off' || reducedMotion;
  const close = (restoreFocus = false) => {
    focusOnOpen.current = null;
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus({ preventScroll: true });
  };
  useEffect(() => { setOpen(false); }, [chatOpen]);
  useEffect(() => {
    const edge = focusOnOpen.current;
    if (!open || !edge) return;
    const frame = requestAnimationFrame(() => {
      const buttons = menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)');
      if (buttons?.length) buttons[edge === 'last' ? buttons.length - 1 : 0].focus({ preventScroll: true });
      focusOnOpen.current = null;
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);
  const moveFocus = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const buttons = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') || []);
    if (!buttons.length) return;
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
      : (current + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length;
    buttons[index].focus({ preventScroll: true });
  };
  return <div className="pet-character-actions"
    onKeyDownCapture={(event) => {
      // A held key can synthesize activation again after focus returns to
      // the trigger. Only a new key press may activate another command.
      if (event.repeat && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault(); event.stopPropagation();
      } else if (open && event.key === 'Escape') {
        event.preventDefault(); event.stopPropagation(); close(true);
      }
    }}
    onPointerDown={(event) => event.stopPropagation()} onMouseDown={(event) => event.stopPropagation()}
    onMouseUp={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}>
    <button ref={triggerRef} type="button" className={open ? 'selected' : ''} title="角色小动作"
      aria-label="角色小动作" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? 'pet-character-actions-menu' : undefined}
      onClick={() => setOpen(true)}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        event.preventDefault();
        const edge = event.key === 'ArrowUp' ? 'last' : 'first';
        if (open) {
          const buttons = menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)');
          if (buttons?.length) buttons[edge === 'last' ? buttons.length - 1 : 0].focus({ preventScroll: true });
        } else { focusOnOpen.current = edge; setOpen(true); }
      }}>
      <FiFeather />
    </button>
    {open && <div className="pet-character-actions-menu" id="pet-character-actions-menu" ref={menuRef}
      role="menu" aria-label="角色小动作" onKeyDown={moveFocus}>
      <div className="pet-character-actions-title"><strong>陪你动一动</strong>
        <button type="button" className="pet-character-actions-dismiss" aria-label="关闭动作菜单" title="关闭动作菜单 · Esc"
          onClick={() => close(true)}><FiX aria-hidden="true" /></button></div>
      {disabled && <p className="pet-character-actions-note" role="note">{reducedMotion
        ? '系统已开启减少动态效果，增强动作暂停。'
        : '增强动作已关闭，可在角色动作设置中开启。'}</p>}
      {shownActions.map((action) => <button type="button" key={'id' in action ? action.id : action.gesture} role="menuitem" disabled={disabled}
        data-preview-action={'id' in action ? action.id : action.gesture}
        onClick={() => {
          if (disabled) return;
          if ('id' in action) window.dispatchEvent(new CustomEvent('astra-original-dragon-action', { detail: action.id }));
          else characterMotionPreferences.preview(action.gesture);
          close(true);
        }}>
        <action.icon aria-hidden="true" /><span><strong>{action.label}</strong><small>{action.detail}</small></span>
      </button>)}
      <button className="pet-character-actions-settings" type="button" role="menuitem" onClick={() => {
        close(); window.dispatchEvent(new CustomEvent('astra-open-assistant', { detail: { tab: '角色' } }));
      }}>角色与语音设置 <FiArrowLeft className="pet-actions-settings-arrow" aria-hidden="true" /></button>
      <button className="pet-character-actions-settings" type="button" role="menuitem" onClick={() => {
        close(); window.dispatchEvent(new CustomEvent('astra-open-assistant', { detail: { tab: '素材' } }));
      }}>浏览角色素材库 <FiArrowLeft className="pet-actions-settings-arrow" aria-hidden="true" /></button>
      <span className="pet-character-actions-footnote">随心预览 · 聊天时也会自然回应</span>
    </div>}
  </div>;
}
