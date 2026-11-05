import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { ChatScrollController, type ChatScrollAction, type ChatScrollMetrics } from '@/utils/chat-scroll';

interface MessageListApi { scrollToBottom?: (behavior?: 'auto' | 'smooth') => void; }
const metrics = (element: HTMLElement): ChatScrollMetrics => ({
  scrollTop: element.scrollTop, scrollHeight: element.scrollHeight, clientHeight: element.clientHeight,
});

export function useChatScroll(messages: readonly unknown[], conversationUid: string | null) {
  const rootRef = useRef<HTMLDivElement>(null);
  // Chatscope's declaration types this as a div, while its documented runtime
  // ref exposes scrollToBottom. Keep that narrow public API behind a guard.
  const messageListRef = useRef<HTMLDivElement>(null);
  const wrapperRef = useRef<HTMLElement | null>(null);
  const controllerRef = useRef<ChatScrollController | null>(null);
  if (!controllerRef.current) controllerRef.current = new ChatScrollController();
  const controller = controllerRef.current;
  const [snapshot, setSnapshot] = useState(controller.getSnapshot());
  const published = useRef(controller.getSnapshot());
  const currentUid = useRef(conversationUid); currentUid.current = conversationUid;
  const previousMessages = useRef(messages);
  const expectedTop = useRef<number | null>(null);
  const userIntentUntil = useRef(0);
  const observeTail = useRef<(() => void) | null>(null);
  const layoutPending = useRef(false);
  const publish = useCallback(() => {
    const next = controller.getSnapshot();
    if (next !== published.current) { published.current = next; setSnapshot(next); }
  }, [controller]);

  const apply = useCallback((action: ChatScrollAction) => {
    const wrapper = wrapperRef.current;
    if (!wrapper || action.kind === 'none' || wrapper.clientHeight <= 0) return;
    expectedTop.current = action.top;
    if (Math.abs(wrapper.scrollTop - action.top) <= 1) return;
    const api = messageListRef.current as unknown as MessageListApi | null;
    if (action.kind === 'latest' && typeof api?.scrollToBottom === 'function') api.scrollToBottom('auto');
    else wrapper.scrollTop = action.top;
  }, []);

  const reconcile = useCallback((changed = false) => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const measurement = document.visibilityState === 'hidden'
      ? { scrollTop: 0, scrollHeight: 0, clientHeight: 0 } : metrics(wrapper);
    apply(controller.contentUpdated(measurement, currentUid.current, changed));
    publish();
  }, [apply, controller, publish]);

  useLayoutEffect(() => {
    const wrapper = rootRef.current?.querySelector<HTMLElement>('.cs-message-list__scroll-wrapper');
    if (!wrapper) return;
    wrapperRef.current = wrapper;
    let frame: number | null = null;
    const queueResize = () => {
      layoutPending.current = true;
      if (frame !== null) return;
      frame = requestAnimationFrame(() => { frame = null; reconcile(); layoutPending.current = false; });
    };
    const userIntent = () => { expectedTop.current = null; userIntentUntil.current = performance.now() + 1200; };
    const keyboardIntent = (event: KeyboardEvent) => {
      if (event.key === 'Tab' && !event.altKey && !event.ctrlKey && !event.metaKey) { userIntent(); return; }
      if (!['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ', 'Spacebar'].includes(event.key)
        || event.altKey || event.ctrlKey || event.metaKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('button,input,textarea,select,[contenteditable="true"]')) return;
      userIntent();
    };
    const scrolled = () => {
      if (wrapper.clientHeight <= 0 || document.visibilityState === 'hidden' || layoutPending.current) return;
      // Browser/library scroll events are also fired for programmatic writes.
      // Only a recent gesture inside this viewport changes follow intent.
      if (expectedTop.current !== null && Math.abs(wrapper.scrollTop - expectedTop.current) <= 1) return;
      if (performance.now() >= userIntentUntil.current) { reconcile(); return; }
      controller.userScrolled(metrics(wrapper));
      userIntentUntil.current = performance.now() + 1200;
      publish();
    };
    const initialTabIndex = wrapper.getAttribute('tabindex');
    if (initialTabIndex === null) wrapper.tabIndex = 0;
    wrapper.addEventListener('scroll', scrolled, { passive: true });
    wrapper.addEventListener('wheel', userIntent, { passive: true });
    wrapper.addEventListener('pointerdown', userIntent, { passive: true });
    wrapper.addEventListener('touchstart', userIntent, { passive: true });
    wrapper.addEventListener('keydown', keyboardIntent);
    window.addEventListener('resize', queueResize);
    document.addEventListener('visibilitychange', queueResize);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(queueResize);
    observer?.observe(wrapper);
    let tail: Element | null = null;
    observeTail.current = () => {
      const next = wrapper.querySelector('[data-cs-message]:last-of-type');
      if (next === tail) return;
      if (tail) observer?.unobserve(tail);
      tail = next;
      if (tail) observer?.observe(tail);
    };
    observeTail.current();
    reconcile();
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      observer?.disconnect(); observeTail.current = null;
      wrapper.removeEventListener('scroll', scrolled);
      wrapper.removeEventListener('wheel', userIntent);
      wrapper.removeEventListener('pointerdown', userIntent);
      wrapper.removeEventListener('touchstart', userIntent);
      wrapper.removeEventListener('keydown', keyboardIntent);
      window.removeEventListener('resize', queueResize);
      document.removeEventListener('visibilitychange', queueResize);
      if (initialTabIndex === null) wrapper.removeAttribute('tabindex');
      wrapperRef.current = null;
    };
  }, [controller, reconcile, publish]);

  useLayoutEffect(() => {
    const changed = previousMessages.current !== messages;
    previousMessages.current = messages;
    observeTail.current?.();
    reconcile(changed);
  }, [messages, conversationUid, reconcile]);

  const jumpToLatest = useCallback(() => {
    const wrapper = wrapperRef.current; if (!wrapper) return;
    userIntentUntil.current = 0;
    apply(controller.latest(metrics(wrapper))); publish();
    wrapper.focus({ preventScroll: true });
  }, [apply, controller, publish]);
  return { rootRef, messageListRef, ...snapshot, jumpToLatest };
}
