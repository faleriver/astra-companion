/* eslint-disable no-shadow */
/* eslint-disable no-underscore-dangle */
/* eslint-disable @typescript-eslint/ban-ts-comment */
import { memo, useRef, useEffect, useCallback, useState, useSyncExternalStore } from "react";
import { useLive2DConfig } from "@/context/live2d-config-context";
import { useIpcHandlers } from "@/hooks/utils/use-ipc-handlers";
import { useInterrupt } from "@/hooks/utils/use-interrupt";
import { useAudioTask } from "@/hooks/utils/use-audio-task";
import { useLive2DModel } from "@/hooks/canvas/use-live2d-model";
import { useLive2DResize } from "@/hooks/canvas/use-live2d-resize";
import { useAiState, AiStateEnum } from "@/context/ai-state-context";
import { useLive2DExpression } from "@/hooks/canvas/use-live2d-expression";
import { useForceIgnoreMouse } from "@/hooks/utils/use-force-ignore-mouse";
import { useMode } from "@/context/mode-context";
import { useCharacterBehavior } from '@/hooks/canvas/use-character-behavior';
import { useWhiteDragonBehavior } from '@/hooks/canvas/use-white-dragon-behavior';
import { useDesktopRoaming } from '@/hooks/canvas/use-desktop-roaming';
import { characterModelPreferences } from '@/utils/character-model';
import { whiteDragonVariant } from '@/utils/white-dragon-variant';
import { toaster } from '@/components/ui/toaster';
import WhiteDragonCanvas, { type WhiteDragonMotionPort } from './white-dragon-canvas';
import WhiteDragonPuppetCanvas from './white-dragon-puppet-canvas';
import WhiteDragonRetakeCanvas from './white-dragon-retake-canvas';
import WhiteDragonFallback from './white-dragon-fallback';

interface Live2DProps {
  showSidebar?: boolean;
}

export const Live2D = memo(
  ({ showSidebar }: Live2DProps): JSX.Element => {
    const { forceIgnoreMouse } = useForceIgnoreMouse();
    const { modelInfo } = useLive2DConfig();
    const { mode } = useMode();
    const internalContainerRef = useRef<HTMLDivElement>(null);
    const { aiState } = useAiState();
    const { resetExpression } = useLive2DExpression();
    const isPet = mode === 'pet';
    const preference = useSyncExternalStore(characterModelPreferences.subscribe, characterModelPreferences.getSnapshot);
    const variant = useSyncExternalStore(whiteDragonVariant.subscribe, whiteDragonVariant.getSnapshot);
    const [readyAttempt, setReadyAttempt] = useState<string | null>(null);
    const [failedAttempt, setFailedAttempt] = useState<string | null>(null);
    const [animationAttempt, setAnimationAttempt] = useState(0);
    const attemptRef = useRef('');
    const variantEpoch = useRef({ variant, revision: 0 });
    if (variantEpoch.current.variant !== variant) {
      variantEpoch.current = { variant, revision: variantEpoch.current.revision + 1 };
    }
    // Switching classic→detailed→classic is three different renderer attempts.
    // Derive readiness from that identity in this render, before any effects run.
    const attemptKey = `${preference.revision}:${animationAttempt}:${variant}:${variantEpoch.current.revision}`;
    attemptRef.current = attemptKey;
    const failureRef = useRef<string | null>(null);
    const dragonHitTest = useRef<((clientX: number, clientY: number) => boolean) | null>(null);
    const dragonMotion = useRef<WhiteDragonMotionPort | null>(null);
    const dragonInteraction = useRef({
      hitTest: (clientX: number, clientY: number) => dragonHitTest.current?.(clientX, clientY) === true,
      point: (x: number, y: number) => dragonMotion.current?.point(x, y),
      leave: () => dragonMotion.current?.leave(),
      interact: (active: boolean) => dragonMotion.current?.interact(active),
      tap: () => dragonMotion.current?.tap(),
    });
    const wantsDragon = preference.model === 'white-dragon';
    const staticDragon = wantsDragon && failedAttempt === attemptKey;
    const showDragon = wantsDragon && !staticDragon && readyAttempt === attemptKey;
    const onDragonReady = useCallback((ready: boolean) => {
      // A failed graphics context is not a character choice. Keep the original
      // silhouette usable without creating another WebGL context automatically.
      if (characterModelPreferences.getSnapshot() !== preference || whiteDragonVariant.getSnapshot() !== variant
        || attemptRef.current !== attemptKey) return;
      if (ready) {
        if (failureRef.current === attemptKey) return;
        setReadyAttempt(attemptKey);
      } else {
        if (failureRef.current === attemptKey) return;
        failureRef.current = attemptKey;
        setReadyAttempt(null);
        setFailedAttempt(attemptKey);
        toaster.create({ title: '角色动画暂时暂停，仍可点击白龙聊天', type: 'warning' });
      }
    }, [preference, variant, attemptKey]);
    const retryDragonAnimation = () => {
      // Only this explicit action remounts the visual renderer. The chat, audio
      // hooks and backend remain mounted, including the current conversation.
      if (characterModelPreferences.getSnapshot() !== preference || whiteDragonVariant.getSnapshot() !== variant
        || attemptRef.current !== attemptKey) return;
      attemptRef.current = `${preference.revision}:${animationAttempt + 1}:${variant}:${variantEpoch.current.revision}`;
      setReadyAttempt(null);
      setFailedAttempt(null);
      setAnimationAttempt(value => value + 1);
    };

    // Get canvasRef from useLive2DResize
    const { canvasRef } = useLive2DResize({
      containerRef: internalContainerRef,
      modelInfo,
      showSidebar,
    });

    // Pass canvasRef to useLive2DModel
    const { isDragging, handlers } = useLive2DModel({
      modelInfo,
      canvasRef,
      appearance: wantsDragon ? dragonInteraction.current : undefined,
    });

    // Setup hooks
    useIpcHandlers();
    useInterrupt();
    useAudioTask();
    useCharacterBehavior();
    const reconstructed = variant === 'retake' || variant === 'coordinated';
    useDesktopRoaming(showDragon && !reconstructed, dragonMotion);
    useWhiteDragonBehavior(showDragon, dragonMotion);

    // Let a sentence-final expression remain visible after silent replies.
    // A stop still resets immediately; subsequent activity cancels this timer.
    useEffect(() => {
      const reset = () => {
        const lappAdapter = (window as any).getLAppAdapter?.();
        if (lappAdapter) {
          resetExpression(lappAdapter, modelInfo);
        }
      };
      if (aiState === AiStateEnum.INTERRUPTED) {
        reset();
      } else if (aiState === AiStateEnum.IDLE) {
        const timer = setTimeout(reset, 2500);
        return () => clearTimeout(timer);
      }
    }, [aiState, modelInfo, resetExpression]);

    // Expose setExpression for console testing
    // useEffect(() => {
    //   const testSetExpression = (expressionValue: string | number) => {
    //     const lappAdapter = (window as any).getLAppAdapter?.();
    //     if (lappAdapter) {
    //       setExpression(expressionValue, lappAdapter, `[Console Test] Set expression to: ${expressionValue}`);
    //     } else {
    //       console.error('[Console Test] LAppAdapter not found.');
    //     }
    //   };

    //   // Expose the function to the window object
    //   (window as any).testSetExpression = testSetExpression;
    //   console.log('[Debug] testSetExpression function exposed to window.');

    //   // Cleanup function to remove the function from window when the component unmounts
    //   return () => {
    //     delete (window as any).testSetExpression;
    //     console.log('[Debug] testSetExpression function removed from window.');
    //   };
    // }, [setExpression]);

    const handleContextMenu = (e: React.MouseEvent) => {
      if (!isPet) {
        return;
      }

      e.preventDefault();
      console.log(
        "[ContextMenu] (Pet Mode) Right-click detected, requesting menu...",
      );
      window.api?.showContextMenu?.();
    };

    const DragonCanvas = variant === 'detailed' ? WhiteDragonPuppetCanvas : WhiteDragonCanvas;
    return (
      <div
        ref={internalContainerRef} // Ref for useLive2DResize if it observes this element
        id="live2d-internal-wrapper"
        data-character-model={wantsDragon ? 'white-dragon' : 'mao'}
        data-character-variant={wantsDragon ? variant : undefined}
        data-character-renderer={wantsDragon ? staticDragon ? 'static' : showDragon ? 'animated' : 'loading' : 'cubism'}
        style={{
          width: "100%",
          height: "100%",
          pointerEvents: isPet && forceIgnoreMouse ? "none" : "auto",
          overflow: "hidden",
          position: "relative",
          cursor: isDragging ? "grabbing" : "default",
        }}
        onContextMenu={handleContextMenu}
        {...handlers}
      >
        <canvas
          id="canvas"
          data-astra-gesture-owner="react"
          ref={canvasRef}
          aria-hidden={wantsDragon}
          style={{
            width: "100%",
            height: "100%",
            opacity: wantsDragon ? 0 : 1,
            pointerEvents: wantsDragon || (isPet && forceIgnoreMouse) ? "none" : "auto",
            display: "block",
            cursor: isDragging ? "grabbing" : "default",
          }}
        />
        {wantsDragon && <div aria-hidden={!(showDragon || staticDragon)} style={{
          position: 'absolute', inset: 0, opacity: showDragon || staticDragon ? 1 : 0,
          pointerEvents: (showDragon || staticDragon) && !(isPet && forceIgnoreMouse) ? 'auto' : 'none',
        }}>
          {staticDragon
            ? <WhiteDragonFallback hitTestRef={dragonHitTest} onRetry={retryDragonAnimation} />
            : reconstructed
              ? <WhiteDragonRetakeCanvas key={attemptKey} onReady={onDragonReady} hitTestRef={dragonHitTest}
                  motionRef={dragonMotion} coordinated={variant === 'coordinated'} />
              : <DragonCanvas key={attemptKey} onReady={onDragonReady} hitTestRef={dragonHitTest} motionRef={dragonMotion} />}
        </div>}
      </div>
    );
  },
);

Live2D.displayName = "Live2D";

export { useInterrupt, useAudioTask };
