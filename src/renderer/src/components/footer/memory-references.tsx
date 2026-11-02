import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useGenerationSession } from '@/hooks/utils/use-generation-session';

export default function MemoryReferences() {
  const {bundle}=useGenerationSession();const [open,setOpen]=useState(false);const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const element=dialog.current;if(open && element){element.showModal();return()=>{if(element.open)element.close();};}return undefined;},[open]);
  return <>
    <button disabled={!bundle} onClick={()=>setOpen(true)} style={{background:'#25344b',color:'#f3f6fc',padding:6,borderRadius:6,fontSize:12}}>本轮参考记忆：{bundle?.items.length ?? 0}条{bundle?.invalidated ? ' · 已失效' : bundle?.error_code ? ' · 暂不可用' : ''}</button>
    {open && createPortal(<dialog ref={dialog} aria-label="本轮实际参考记忆" onCancel={()=>setOpen(false)} onClose={()=>setOpen(false)} style={{margin:'auto',width:'min(560px,90vw)',maxHeight:'70vh',overflow:'auto',background:'#17202f',color:'#eef3fc',border:'1px solid #7087a6',borderRadius:12,padding:20,overflowWrap:'anywhere'}}>
      <header style={{display:'flex',justifyContent:'space-between',gap:12}}><strong>本轮实际参考记忆</strong><button autoFocus onClick={()=>setOpen(false)}>关闭</button></header>
      <p>{!bundle ? '当前会话没有可展示的引用。' : bundle.invalidated ? '引用已失效，旧正文已清除。' : bundle.error_code ? '记忆读取暂不可用，不把失败当作零条命中。' : bundle.session_memory_disabled ? '本聊天已暂停参考记忆，已保存条目仍保留。' : !bundle.enabled ? '本轮未启用长期记忆。' : `实际使用 ${bundle.items.length} 条；修订 ${bundle.memory_revision}`}</p>
      {bundle?.items.map((row)=><article key={`${row.id}:${row.version}`} style={{padding:12,margin:'10px 0',background:'#223149',borderRadius:8}}><b>{row.type === "preference" ? "已保存的偏好" : "已保存的摘要"}</b><p>{row.content}</p><small>{row.type} · {row.source_kind} · {row.source_status} · {row.scope}<br />检索理由：{row.reason}</small></article>)}
      {bundle?.budget && <details><summary>检索详情</summary><p>输入预算估算：{bundle.budget.estimated_tokens}/{bundle.budget.limit} tokens，非精确分词结果。</p></details>}
      <small>这里展示本轮实际参考的已保存内容。你可以在记忆管理中更正或删除。</small>
    </dialog>,document.body)}
  </>;
}
