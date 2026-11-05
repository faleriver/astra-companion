import { useEffect, useRef, useState } from 'react';
import { FiCheck, FiCopy } from 'react-icons/fi';
import { copyText } from '@/utils/copy-text';

export default function CopyButton({ text, label = '复制', compact = false }: { text: string; label?: string; compact?: boolean }): JSX.Element {
  const [status, setStatus] = useState<'idle' | 'copying' | 'copied' | 'failed'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const copy = async () => {
    if (status === 'copying') return;
    if (timer.current) clearTimeout(timer.current);
    setStatus('copying'); setStatus(await copyText(text) ? 'copied' : 'failed');
    timer.current = setTimeout(() => setStatus('idle'), 2400);
  };
  const title = status === 'copied' ? '已复制' : status === 'failed' ? '复制失败，可选中文字后按 Ctrl+C' : label;
  return <span className="conversation-copy-wrap"><button type="button" className={`conversation-copy ${compact ? 'compact' : ''}`}
    onClick={() => void copy()} disabled={!text || status === 'copying'} title={title} aria-label={title}>
    {status === 'copied' ? <FiCheck aria-hidden="true" /> : <FiCopy aria-hidden="true" />}
    {(!compact || status === 'copied' || status === 'failed') && <span>{status === 'copied' ? '已复制' : status === 'failed' ? '复制失败' : label}</span>}
  </button><span className="conversation-sr-only" role="status">{status === 'copied' ? '内容已复制' : status === 'failed' ? title : ''}</span></span>;
}
