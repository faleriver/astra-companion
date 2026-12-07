import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { FiAlertCircle, FiArrowLeft, FiFeather, FiFilm, FiHeart, FiLoader, FiPlay, FiSmile, FiX } from 'react-icons/fi';
import { useCharacterMotion } from '@/hooks/utils/use-character-motion';
import { characterModelPreferences, characterModels } from '@/utils/character-model';
import { companion2DProfiles, isCompanion2DModel } from '@/utils/companion-2d-profiles';
import { companionVideoCatalog } from '@/utils/companion-video-catalog';
import { whiteDragonPerformanceActions } from '@/utils/white-dragon-performance-motion';
import type { WhiteDragonLifeArtId } from '@/utils/white-dragon-life-art';
import { approvedAstraCubism, astraCubismPreference } from '@/utils/astra-cubism-release';
import { characterActionLoadingEvent, type CharacterActionLoading } from '@/utils/character-action-loading';
import { replayBootSplashEvent } from '@/components/product/boot-splash';
import './character-actions.css';
import DesktopLifeControls from './desktop-life-controls';

type OriginalAction = { id: string; label: string; detail: string; icon: typeof FiSmile };
type MenuLifeScene = Exclude<WhiteDragonLifeArtId, 'window-seat'>;

const whiteDragonLifeActions: { scene: MenuLifeScene; label: string; detail: string; icon: typeof FiFeather }[] = [
  { scene: 'heart-pose', label: '高清比心', detail: '2K 精选姿态 · 双手比心致意', icon: FiHeart },
  { scene: 'elegant-bow', label: '优雅深鞠躬', detail: '2K 精选姿态 · 端庄颔首行礼', icon: FiFeather },
  { scene: 'wing-dance', label: '展翼舞姿', detail: '2K 精选姿态 · 舒展双翼轻扬', icon: FiFeather },
  { scene: 'side-turn', label: '侧身陪伴', detail: '精选姿态 · 侧身轻转相伴', icon: FiFeather },
  { scene: 'look-back', label: '回眸看看', detail: '精选姿态 · 转身回眸望向你', icon: FiFeather },
  { scene: 'sit', label: '坐下陪你', detail: '精选姿态 · 安静坐下陪伴', icon: FiFeather },
  { scene: 'lean', label: '轻轻倚靠', detail: '精选姿态 · 放松倚靠小憩', icon: FiFeather },
];

export default function CharacterActions({ chatOpen }: { chatOpen: boolean }): JSX.Element {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState<CharacterActionLoading>({ phase: 'idle' });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const focusOnOpen = useRef<'first' | 'last' | null>(null);
  const { mode, reducedMotion } = useCharacterMotion();
  const { model } = useSyncExternalStore(characterModelPreferences.subscribe, characterModelPreferences.getSnapshot);
  const originalPlayback = useSyncExternalStore(astraCubismPreference.subscribe, astraCubismPreference.getSnapshot);
  const showOriginalExtras = model !== 'white-dragon' || !approvedAstraCubism || originalPlayback;

  const companionProfile = isCompanion2DModel(model) ? companion2DProfiles[model] : null;
  const videoItems = showOriginalExtras ? companionVideoCatalog[model] : [];
  const poseItems: OriginalAction[] = showOriginalExtras
    ? whiteDragonLifeActions.map(({ scene, label, detail, icon }) => {
      const override = companionProfile?.lifeActionCopy[scene];
      return {
        id: `life-${scene}`,
        label: override?.label ?? label,
        detail: override?.detail ?? detail,
        icon,
      };
    })
    : [];

  const motionItems: OriginalAction[] = [
    ...(showOriginalExtras ? [{
      id: 'listen-greet',
      label: '倾听后轻欠礼',
      detail: '看向你、轻轻致意，再回到原姿',
      icon: FiSmile,
    }] : []),
    ...whiteDragonPerformanceActions.map(action => ({ ...action, icon: FiSmile })),
  ];

  const disabled = mode === 'off' || reducedMotion;
  const preparing = loading.phase === 'loading';
  const failed = loading.phase === 'error';
  const actionStatus = preparing ? `正在准备${loading.label ?? '动作'}，可继续选择或停止`
    : failed ? '动作未能准备，请打开小动作菜单重试' : '角色小动作';

  useEffect(() => {
    const update = (event: Event) => {
      const state = (event as CustomEvent<CharacterActionLoading>).detail;
      if (state && ['idle', 'loading', 'error'].includes(state.phase)) setLoading(state);
    };
    window.addEventListener(characterActionLoadingEvent, update);
    return () => window.removeEventListener(characterActionLoadingEvent, update);
  }, []);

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
    <button ref={triggerRef} type="button" className={`${open ? 'selected' : ''}${failed ? ' action-load-error' : ''}`} title={actionStatus}
      aria-label={actionStatus} aria-busy={preparing} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? 'pet-character-actions-menu' : undefined}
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
      {preparing ? <FiLoader className="pet-action-loading" aria-hidden="true" />
        : failed ? <FiAlertCircle aria-hidden="true" /> : <FiFeather aria-hidden="true" />}
    </button>
    <span className="pet-action-status" role="status" aria-live="polite">{preparing || failed ? actionStatus : ''}</span>
    {open && <div className="pet-character-actions-menu" id="pet-character-actions-menu" ref={menuRef}
      role="menu" aria-label="角色小动作" onKeyDown={moveFocus}>
      <div className="pet-character-actions-title"><strong>陪你动一动</strong>
        <button type="button" className="pet-character-actions-dismiss" aria-label="关闭动作菜单" title="关闭动作菜单 · Esc"
          onClick={() => close(true)}><FiX aria-hidden="true" /></button></div>
      <div className="pet-character-switcher" role="group" aria-label="切换桌面形象">
        {characterModels.map((item) => <button key={item.value} type="button"
          aria-pressed={model === item.value}
          onClick={() => characterModelPreferences.setModel(item.value)}>
          <i className={`pet-switcher-dot pet-switcher-${item.value}`} aria-hidden="true" />
          <span>{item.shortLabel}</span>
        </button>)}
      </div>
      {disabled && <p className="pet-character-actions-note" role="note">{reducedMotion
        ? '系统已开启减少动态效果，增强动作暂停。'
        : '增强动作已关闭，可在角色动作设置中开启。'}</p>}
      {failed && <p className="pet-character-actions-note" role="alert">动作未能准备，请重新选择重试。</p>}
      {videoItems.length > 0 && <div className="pet-character-actions-group" role="presentation">透明动作视频 (.webm)</div>}
      {videoItems.map((clip) => <button type="button" key={`video-${clip.id}`} role="menuitem" disabled={disabled}
        data-preview-action={`video-${clip.id}`}
        onClick={() => {
          if (disabled) return;
          window.dispatchEvent(new CustomEvent('astra-original-dragon-action', { detail: `video-${clip.id}` }));
          close(true);
        }}>
        <FiFilm aria-hidden="true" />
        <span>
          <strong className="pet-action-heading">
            <span>{clip.label}</span>
            <em className={`pet-action-badge ${clip.bundled ? 'is-ready' : 'is-pending'}`}>{clip.bundled ? '已就绪' : '待放入'}</em>
            {clip.loop && <em className="pet-action-badge is-loop">循环</em>}
          </strong>
          <small>{clip.detail}</small>
        </span>
      </button>)}
      {poseItems.length > 0 && <div className="pet-character-actions-group" role="presentation">精选高清姿态</div>}
      {poseItems.map((action) => <button type="button" key={action.id} role="menuitem" disabled={disabled}
        data-preview-action={action.id}
        onClick={() => {
          if (disabled) return;
          window.dispatchEvent(new CustomEvent('astra-original-dragon-action', { detail: action.id }));
          close(true);
        }}>
        <action.icon aria-hidden="true" /><span><strong>{action.label}</strong><small>{action.detail}</small></span>
      </button>)}
      {poseItems.length > 0 && <div className="pet-character-actions-group" role="presentation">表情与眼神互动</div>}
      {motionItems.map((action) => <button type="button" key={action.id} role="menuitem" disabled={disabled}
        data-preview-action={action.id}
        onClick={() => {
          if (disabled) return;
          window.dispatchEvent(new CustomEvent('astra-original-dragon-action', { detail: action.id }));
          close(true);
        }}>
        <action.icon aria-hidden="true" /><span><strong>{action.label}</strong><small>{action.detail}</small></span>
      </button>)}
      <button className="pet-character-actions-settings" type="button" role="menuitem" onClick={() => {
        close(true); window.dispatchEvent(new CustomEvent(replayBootSplashEvent));
      }}>重播开机动画 <FiPlay className="pet-actions-boot-icon" aria-hidden="true" /></button>
      <button className="pet-character-actions-settings" type="button" role="menuitem" onClick={() => {
        close(); window.dispatchEvent(new CustomEvent('astra-open-assistant', { detail: { tab: '角色' } }));
      }}>角色与语音设置 <FiArrowLeft className="pet-actions-settings-arrow" aria-hidden="true" /></button>
      <button className="pet-character-actions-settings" type="button" role="menuitem" onClick={() => {
        close(); window.dispatchEvent(new CustomEvent('astra-open-assistant', { detail: { tab: '素材' } }));
      }}>浏览角色素材库 <FiArrowLeft className="pet-actions-settings-arrow" aria-hidden="true" /></button>
      <span className="pet-character-actions-footnote">三套形象共享 Astra 记忆 · 独立性格与口吻</span>
      <DesktopLifeControls />
    </div>}
  </div>;
}
