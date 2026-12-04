import { FiMessageCircle, FiMic, FiSliders } from 'react-icons/fi';
import './getting-started.css';

export default function GettingStarted({ compact = false }: { compact?: boolean }): JSX.Element {
  const openSettings = (tab: string) => window.dispatchEvent(new CustomEvent('astra-open-assistant', { detail: { tab } }));
  return <section className={`product-getting-started ${compact ? 'is-compact' : ''}`} aria-label="开始使用 Astra">
    <div className="product-start-heading"><span>从一句话开始</span><p>聊天、语音和本机工具，都由你决定何时使用。</p></div>
    <ol>
      <li><FiMessageCircle aria-hidden="true" /><div><strong>直接输入问题</strong><p>解释代码、整理想法，或随便聊聊。复杂问题可选“深入”。</p></div></li>
      <li><FiMic aria-hidden="true" /><div><strong>想说话时再打开麦克风</strong><p>每次录音先征得你的同意；再次点击结束并发送。</p></div></li>
      <li><FiSliders aria-hidden="true" /><div><strong>自动适应风格与记忆，权限由你掌控</strong><p>Astra 会自动在本地总结你的对话风格并形成长期记忆，无需手动操作。文件写入和命令仍严格按规则确认。</p></div></li>
    </ol>
    {!window.astra&&<p>当前是网页对话。网页搜索、自动风格记忆、权限与完整设置请使用 Astra 桌面版。</p>}
    <div className="product-start-actions"><button type="button" disabled={!window.astra} onClick={() => openSettings('总览')}>查看设置</button><button type="button" disabled={!window.astra} onClick={() => openSettings('权限')}>了解本机权限</button></div>
  </section>;
}
