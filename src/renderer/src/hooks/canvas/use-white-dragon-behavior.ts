import { useEffect, type MutableRefObject } from 'react';
import { companionMotionRuntime } from '@cubismsdksamples/companionmotion';
import type { WhiteDragonMotionPort } from '@/components/canvas/white-dragon-canvas';
import { companionStatus } from '@/utils/companion-status';
import { generationSession } from '@/utils/generation-session';
import { canWhiteDragonNudge, whiteDragonAttention, WhiteDragonAttentionClock } from '@/utils/white-dragon-attention';
import { whiteDragonReactions } from '@/utils/white-dragon-reactions';
import type { DragonAccentGesture, DragonEmotion } from '@/utils/white-dragon-rig';

const chatGestures: Partial<Record<DragonEmotion, DragonAccentGesture>> = {
  happy: 'flutter',
  shy: 'nestle',
  concerned: 'nestle',
  curious: 'peek',
};

/** Character-only cues, with no audio, window activation or model requests. */
export function useWhiteDragonBehavior(active: boolean, motion: MutableRefObject<WhiteDragonMotionPort | null>): void {
  useEffect(() => {
    if (!active) return;
    const clock = new WhiteDragonAttentionClock();
    let source: 'attention' | 'chat' | 'preview' | null = null;
    const visible = () => document.visibilityState === 'visible';
    const clear = () => {
      motion.current?.clearEffect();
      source = null;
    };
    const tick = () => {
      const allowed = canWhiteDragonNudge(companionMotionRuntime.getProfile(), {
        enabled: whiteDragonAttention.getSnapshot(),
        visible: visible(),
        busy: generationSession.isBusy(),
        pendingApproval: companionStatus.getSnapshot().pendingCount > 0,
      });
      if (!allowed && source === 'attention') clear();
      const cue = clock.tick(Date.now(), allowed);
      if (cue && motion.current?.playEffect(cue)) source = 'attention';
    };
    const unsubscribeChat = whiteDragonReactions.subscribe(emotion => {
      if (emotion === null) {
        if (source === 'chat') clear();
        return;
      }
      if (visible() && motion.current?.playEffect({ emotion, gesture: chatGestures[emotion] })) {
        clock.reset();
        source = 'chat';
      }
    });
    const unsubscribePreview = whiteDragonAttention.subscribePreview(() => {
      if (visible() && motion.current?.playEffect({ gesture: 'peek', emotion: 'curious' })) {
        clock.reset();
        source = 'preview';
      }
    });
    const unsubscribePreference = whiteDragonAttention.subscribe(tick);
    const unsubscribeGeneration = generationSession.subscribe(tick);
    const unsubscribeApprovals = companionStatus.subscribe(tick);
    const visibility = () => {
      clock.reset();
      if (!visible()) clear();
      tick();
    };
    document.addEventListener('visibilitychange', visibility);
    const interval = window.setInterval(tick, 1000);
    tick();
    return () => {
      clear();
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', visibility);
      unsubscribePreference();
      unsubscribeGeneration();
      unsubscribeApprovals();
      unsubscribeChat();
      unsubscribePreview();
    };
  }, [active, motion]);
}
