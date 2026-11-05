import { useEffect, type MutableRefObject } from 'react';
import { companionMotionRuntime } from '@cubismsdksamples/companionmotion';
import type { WhiteDragonMotionPort } from '@/components/canvas/white-dragon-canvas';
import { companionStatus } from '@/utils/companion-status';
import { generationSession } from '@/utils/generation-session';
import { canWhiteDragonNudge, whiteDragonAttention, WhiteDragonAttentionClock } from '@/utils/white-dragon-attention';
import { whiteDragonReactions } from '@/utils/white-dragon-reactions';
import { desktopRoaming } from '@/utils/desktop-roaming';
import type { DragonAccentGesture, DragonEmotion } from '@/utils/white-dragon-rig';

const chatGestures: Partial<Record<DragonEmotion, readonly DragonAccentGesture[]>> = {
  warm: ['wave', 'listen', 'bow'],
  happy: ['delight', 'sway', 'flutter'],
  proud: ['proud', 'sway'],
  shy: ['bashful', 'nestle'],
  concerned: ['comfort', 'listen'],
  curious: ['ponder', 'peek', 'surprise'],
};

/** Character-only cues, with no audio, window activation or model requests. */
export function useWhiteDragonBehavior(active: boolean, motion: MutableRefObject<WhiteDragonMotionPort | null>): void {
  useEffect(() => {
    if (!active) return;
    const clock = new WhiteDragonAttentionClock();
    const nextGesture: Partial<Record<DragonEmotion, number>> = {};
    let source: 'attention' | 'chat' | 'preview' | null = null;
    let lastChatGesture = -Infinity;
    const visible = () => document.visibilityState === 'visible';
    const clear = () => {
      motion.current?.clearEffect();
      source = null;
    };
    const tick = () => {
      if (desktopRoaming.getSnapshot().movement?.moving) { clock.reset(); return; }
      const allowed = canWhiteDragonNudge(companionMotionRuntime.getProfile(), {
        enabled: whiteDragonAttention.getSnapshot(),
        visible: visible(),
        busy: generationSession.isBusy(),
        pendingApproval: companionStatus.getSnapshot().pendingCount > 0,
      });
      if (!allowed && source === 'attention') clear();
      const cue = clock.tick(Date.now(), allowed);
      if (cue?.choreography === 'walk' && desktopRoaming.start()) { source = null; return; }
      if (cue && motion.current?.playEffect(cue)) source = 'attention';
    };
    const unsubscribeChat = whiteDragonReactions.subscribe(emotion => {
      if (emotion === null) {
        if (source === 'chat') clear();
        return;
      }
      const profile = companionMotionRuntime.getProfile();
      if (profile.mode === 'off' || profile.reducedMotion) return;
      const gestures = chatGestures[emotion];
      const index = nextGesture[emotion] ?? 0;
      const now = performance.now();
      const expressive = profile.mode === 'natural' && profile.focus !== 'work'
        && companionStatus.getSnapshot().pendingCount === 0;
      const gesture = expressive && now - lastChatGesture >= 4800 ? gestures?.[index] : undefined;
      const cue = gesture && emotion === 'proud' && index === 1
        ? { emotion, choreography: 'armsfold' as const } : { emotion, gesture };
      if (visible() && motion.current?.playEffect(cue)) {
        if (gesture && gestures) {
          nextGesture[emotion] = (index + 1) % gestures.length;
          lastChatGesture = now;
        }
        clock.reset();
        source = 'chat';
      }
    });
    const unsubscribePreview = whiteDragonAttention.subscribePreview(cue => {
      if (cue.choreography === 'walk' && desktopRoaming.start()) { clock.reset(); source = null; return; }
      desktopRoaming.stop();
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
