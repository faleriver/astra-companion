import { useEffect, type MutableRefObject } from 'react';
import { useMode } from '@/context/mode-context';
import { companionMotionRuntime } from '@cubismsdksamples/companionmotion';
import { companionStatus } from '@/utils/companion-status';
import { generationSession } from '@/utils/generation-session';
import { characterMotionPreferences } from '@/utils/character-motion';
import { desktopRoaming } from '@/utils/desktop-roaming';
import { whiteDragonAttention } from '@/utils/white-dragon-attention';
import type { WhiteDragonMotionPort } from '@/components/canvas/white-dragon-canvas';

/** Walks stay in the current work area; every interaction can stop them. */
export function useDesktopRoaming(active: boolean, motion: MutableRefObject<WhiteDragonMotionPort | null>): void {
  const { mode, chatOpen } = useMode();
  useEffect(() => {
    const api = window.astra;
    if (!active || !api?.startPetRoam || !api.onPetRoamChanged) return;
    let lastInteraction = performance.now();
    let nextWalk = performance.now() + 55000 + Math.random() * 20000;
    let previousMoving = false;
    let previousFocus = companionMotionRuntime.getProfile().focus;
    const refresh = () => {
      const profile = companionMotionRuntime.getProfile();
      desktopRoaming.setAllowed(mode === 'pet' && !chatOpen && document.visibilityState === 'visible'
        && profile.mode === 'natural' && !profile.reducedMotion && profile.focus !== 'work'
        && profile.activity === 'idle' && !generationSession.isBusy()
        && companionStatus.getSnapshot().pendingCount === 0);
    };
    refresh();
    const disconnect = desktopRoaming.connect(api);
    const movement = () => {
      const state = desktopRoaming.getSnapshot();
      const moving = state.movement?.moving === true;
      if (moving && !previousMoving && !motion.current?.startTravel(state.movement!, state.receivedAt)) {
        desktopRoaming.stop();
        return;
      }
      if (!moving && previousMoving) {
        motion.current?.stopTravel();
        nextWalk = performance.now() + 75000 + Math.random() * 45000;
      }
      previousMoving = moving;
    };
    const unsubscribeMovement = desktopRoaming.subscribe(movement);
    const interrupt = () => {
      lastInteraction = performance.now();
      nextWalk = lastInteraction + 55000 + Math.random() * 20000;
      desktopRoaming.stop();
    };
    const focus = () => {
      refresh();
      const next = companionMotionRuntime.getProfile().focus;
      if (next !== previousFocus) { previousFocus = next; interrupt(); }
    };
    const tick = () => {
      refresh();
      if (performance.now() >= nextWalk && performance.now() - lastInteraction > 30000
        && whiteDragonAttention.getSnapshot() && desktopRoaming.start()) {
        nextWalk = performance.now() + 90000;
      }
    };
    const unsubscribeGeneration = generationSession.subscribe(refresh);
    const unsubscribeApproval = companionStatus.subscribe(refresh);
    const unsubscribeMotion = characterMotionPreferences.subscribe(refresh);
    const unsubscribeAttention = whiteDragonAttention.subscribe(() => {
      if (!whiteDragonAttention.getSnapshot()) interrupt();
    });
    document.addEventListener('pointerdown', interrupt, true);
    document.addEventListener('keydown', interrupt, true);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('astra-focus', focus);
    window.addEventListener('astra-stop-audio', interrupt);
    window.addEventListener('astra-backend-offline', interrupt);
    const interval = window.setInterval(tick, 250);
    return () => {
      disconnect();
      motion.current?.stopTravel();
      unsubscribeMovement(); unsubscribeGeneration(); unsubscribeApproval(); unsubscribeMotion(); unsubscribeAttention();
      window.clearInterval(interval);
      document.removeEventListener('pointerdown', interrupt, true);
      document.removeEventListener('keydown', interrupt, true);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('astra-focus', focus);
      window.removeEventListener('astra-stop-audio', interrupt);
      window.removeEventListener('astra-backend-offline', interrupt);
    };
  }, [active, mode, chatOpen, motion]);
}
