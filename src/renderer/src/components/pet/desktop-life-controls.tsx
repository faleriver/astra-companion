import { useEffect, useState, useSyncExternalStore } from 'react';
import { desktopLifePreferences } from '../../utils/desktop-life-preferences';
import { desktopLifeCommandEvent, desktopLifeStatusEvent, type DesktopLifeStatus } from '../../hooks/canvas/use-desktop-life';
import './desktop-life-controls.css';

const command = (detail: Record<string, unknown>) => window.dispatchEvent(new CustomEvent(desktopLifeCommandEvent, { detail }));

/** May be embedded in the pet action menu or the character settings panel. */
export default function DesktopLifeControls({ status }: { status?: DesktopLifeStatus }): JSX.Element {
  const preferences = useSyncExternalStore(desktopLifePreferences.subscribe, desktopLifePreferences.getSnapshot);
  const [observed, setObserved] = useState<DesktopLifeStatus | null>(null);
  useEffect(() => {
    const update = (event: Event) => setObserved((event as CustomEvent<DesktopLifeStatus>).detail);
    window.addEventListener(desktopLifeStatusEvent, update);
    return () => window.removeEventListener(desktopLifeStatusEvent, update);
  }, []);
  const state = status ?? observed;
  const capability = state?.world?.capabilities;
  const available = Boolean(state?.available);
  const windowStatus = !capability ? '正在确认桌面能力'
    : capability.windows === 'full' ? '可停靠附近窗口'
      : capability.windows === 'xwayland-only' ? '可停靠 XWayland 窗口' : '此桌面暂不支持窗口停靠';
  const toggles = [
    { key: 'autoYield' as const, label: '工作时自动让位' },
    { key: 'followChat' as const, label: '聊天时在旁陪伴' },
    { key: 'transparentPassThrough' as const, label: '透明区域点击穿透', disabled: !capability?.passThrough },
    { key: 'celebrateTasks' as const, label: '完成待办时轻轻回应' },
  ];
  return <section className="astra-desktop-life" aria-label="桌面生活"
    onPointerDown={event => event.stopPropagation()} onMouseDown={event => event.stopPropagation()}
    onKeyDown={event => {
      if (event.target instanceof HTMLSelectElement && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) event.stopPropagation();
    }}>
    <h4>桌面生活</h4>
    <p>工作时安静让位，忙完再回来陪你。</p>
    <div className="astra-desktop-life-previews" role="group" aria-label="预览生活小动作">
      <button type="button" role="menuitem" disabled={!available} onClick={() => command({ command: 'preview', scene: 'quiet' })}>安静陪伴</button>
      <button type="button" role="menuitem" disabled={!available} onClick={() => command({ command: 'preview', scene: 'stretch' })}>舒展一下</button>
      <button type="button" role="menuitem" disabled={!available} onClick={() => command({ command: 'preview', scene: 'look-around' })}>看看桌面</button>
    </div>
    <label className="astra-desktop-life-select"><span>平时停在哪里</span>
      <select aria-label="停靠方式" value={preferences.docking} onChange={event => {
        const value = event.target.value;
        if (value === 'free' || value === 'screen-edge' || value === 'nearby-window') desktopLifePreferences.update({ docking: value });
      }}>
        <option value="free">记住的位置</option><option value="screen-edge">屏幕边缘</option>
        <option value="nearby-window" disabled={!capability || capability.windows === 'unavailable'}>附近窗口旁</option>
      </select>
    </label>
    {preferences.docking === 'screen-edge' && <label className="astra-desktop-life-select"><span>屏幕哪一边</span>
      <select aria-label="屏边方向" value={preferences.edge} onChange={event => {
        if (event.target.value === 'left' || event.target.value === 'right') desktopLifePreferences.update({ edge: event.target.value });
      }}><option value="left">左边</option><option value="right">右边</option></select>
    </label>}
    <label className="astra-desktop-life-select"><span>工作时去哪里</span>
      <select aria-label="工作让位角落" value={preferences.workCorner} onChange={event => {
        const value = event.target.value;
        if (value === 'top-left' || value === 'top-right' || value === 'bottom-left' || value === 'bottom-right') desktopLifePreferences.update({ workCorner: value });
      }}><option value="bottom-right">右下角</option><option value="bottom-left">左下角</option>
        <option value="top-right">右上角</option><option value="top-left">左上角</option></select>
    </label>
    <div className="astra-desktop-life-toggles">
      {toggles.map(toggle => <label key={toggle.key}><input type="checkbox" checked={preferences[toggle.key]}
        disabled={toggle.disabled} onChange={event => desktopLifePreferences.update({ [toggle.key]: event.target.checked })} />
        <span>{toggle.label}</span></label>)}
    </div>
    <div className="astra-desktop-life-position" role="group" aria-label="陪伴位置">
      <button type="button" role="menuitem" disabled={!state?.world} onClick={() => command({ command: 'remember' })}>记住这里</button>
      <button type="button" role="menuitem" disabled={!available || !preferences.rememberedPosition}
        onClick={() => command({ command: preferences.docking === 'free' ? 'restore' : 'dock' })}>
        {preferences.docking === 'free' ? '回到记住位置' : '前往停靠位置'}</button>
    </div>
    <small className="astra-desktop-life-capability">{windowStatus}{capability && !capability.passThrough ? ' · 此环境暂不支持区域穿透' : ''}</small>
    {(state?.notice || state?.error) && <p className="astra-desktop-life-notice" role="status" aria-live="polite">{state.error || state.notice}</p>}
  </section>;
}
