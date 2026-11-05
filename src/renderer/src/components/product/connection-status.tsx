import { FiRefreshCw, FiInfo } from 'react-icons/fi';
import { useConnectionStatus } from '@/hooks/utils/use-connection-status';
import { wsService } from '@/services/websocket-service';
import { defaultWsUrl } from '@/context/websocket-context';
import './connection-status.css';

export default function ConnectionStatus({ compact = false, className = '' }: { compact?: boolean; className?: string }): JSX.Element {
  const state = useConnectionStatus();
  const activate = () => {
    if (state.action === 'settings') {
      window.dispatchEvent(new CustomEvent('astra-open-assistant', { detail: { tab: '总览' } }));
      return;
    }
    if (state.action === 'retry') { wsService.disconnect(); wsService.connect(defaultWsUrl); }
  };
  return <div className={`product-connection ${compact ? 'is-compact' : ''} tone-${state.tone} ${className}`}
    data-connection-kind={state.kind} role="status" aria-live="polite">
    <span className="product-connection-dot" aria-hidden="true" />
    <div className="product-connection-copy"><strong>{state.label}</strong>
      {!compact && <p>{state.description}</p>}</div>
    {compact && state.kind !== 'ready' && <span className="product-connection-help" title={state.description}><FiInfo aria-hidden="true" /><span className="product-visually-hidden">{state.description}</span></span>}
    {state.action && <button type="button" onClick={activate} title={state.description}>
      {state.action === 'retry' && <FiRefreshCw aria-hidden="true" />}<span>{state.actionLabel}</span>
    </button>}
  </div>;
}
