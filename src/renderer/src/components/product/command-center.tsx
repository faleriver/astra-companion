import { useEffect, useRef, useState } from 'react';
import { FiSearch, FiX, FiArrowUpRight } from 'react-icons/fi';
import './command-center.css';
export interface AppCommand { id: string; label: string; detail: string; shortcut?: string; run(): void; }
export default function CommandCenter({ open, onClose, commands }: { open: boolean; onClose(): void; commands: AppCommand[] }): JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null), input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(''); const [selected, setSelected] = useState(0);
  const filtered = commands.filter(item => `${item.label} ${item.detail}`.toLowerCase().includes(query.trim().toLowerCase()));
  useEffect(() => {
    if (open) { setQuery(''); setSelected(0); if (!dialog.current?.open) dialog.current?.showModal(); input.current?.focus(); }
    else dialog.current?.close();
  }, [open]);
  const choose = (item: AppCommand) => { onClose(); item.run(); };
  return <dialog ref={dialog} className="app-command-center" aria-label="快捷操作" onCancel={event => {event.preventDefault();onClose();}}
    onClick={event => { if (event.target === event.currentTarget) { const r=event.currentTarget.getBoundingClientRect(); if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)onClose(); } }}>
    <div className="command-search"><FiSearch aria-hidden="true" /><input ref={input} value={query} onChange={event => {setQuery(event.target.value);setSelected(0);}}
      placeholder="想做什么？搜索操作…" aria-label="搜索快捷操作" role="combobox" aria-controls="app-command-list" aria-expanded={open} aria-activedescendant={filtered[selected] ? `command-${filtered[selected].id}` : undefined}
      onKeyDown={event => { if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();setSelected(index=>filtered.length?(index+(event.key==='ArrowDown'?1:-1)+filtered.length)%filtered.length:0);}if(event.key==='Enter'&&filtered[selected]){event.preventDefault();choose(filtered[selected]);} }} />
      <button aria-label="关闭快捷操作" onClick={onClose}><FiX /></button></div>
    <div id="app-command-list" role="listbox" aria-label="可用操作" className="command-results">
      {filtered.map((item,index)=><button key={item.id} id={`command-${item.id}`} role="option" aria-selected={selected===index} className={selected===index?'selected':''} onMouseMove={()=>setSelected(index)} onClick={()=>choose(item)}>
        <span><strong>{item.label}</strong><small>{item.detail}</small></span>{item.shortcut?<kbd>{item.shortcut}</kbd>:<FiArrowUpRight aria-hidden="true" />}
      </button>)}
      {!filtered.length&&<p className="command-empty">没有找到这项操作。试试“记忆”“权限”或“设置”。</p>}
    </div>
    <footer><span><kbd>↑</kbd><kbd>↓</kbd> 选择　<kbd>Enter</kbd> 打开</span><span><kbd>Esc</kbd> 关闭</span></footer>
  </dialog>;
}
