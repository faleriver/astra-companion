import { useEffect, type MutableRefObject } from 'react';
import { companionMotionRuntime } from '@cubismsdksamples/companionmotion';
import type { WhiteDragonMotionPort } from '@/components/canvas/white-dragon-canvas';
import { companionStatus } from '@/utils/companion-status';
import { generationSession } from '@/utils/generation-session';
import { canWhiteDragonNudge, whiteDragonAttention, WhiteDragonAttentionClock } from '@/utils/white-dragon-attention';
import { whiteDragonReactions } from '@/utils/white-dragon-reactions';
import type { DragonAccentGesture, DragonEmotion } from '@/utils/white-dragon-rig';

const chatGestures: Partial<Record<DragonEmotion, readonly DragonAccentGesture[]>> = {
  warm: ['wave', 'bow'],
  happy: ['sway', 'flutter'],
  shy: ['nestle', 'bow'],
  concerned: ['nestle'],
  curious: ['peek', 'sway'],
};

/** Character-only cues, with no audio, window activation or model requests. */
export function useWhiteDragonBehavior(active: boolean, motion: MutableRefObject<WhiteDragonMotionPort | null>): void {
  useEffect(() => {
    if (!active) return;
    const clock = new WhiteDragonAttentionClock();
    const nextGesture: Partial<Record<DragonEmotion, number>> = {};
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
      const gestures = chatGestures[emotion];
      const index = nextGesture[emotion] ?? 0;
      if (visible() && motion.current?.playEffect({ emotion, gesture: gestures?.[index] })) {
        if (gestures) nextGesture[emotion] = (index + 1) % gestures.length;
        clock.reset();
        source = 'chat';
      }
    });
    const unsubscribePreview = whiteDragonAttention.subscribePreview(cue => {
      if (visible() && motion.current?.playEffect(cue)) {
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
