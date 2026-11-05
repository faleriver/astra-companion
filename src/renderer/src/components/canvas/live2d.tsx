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
import { characterMotionPreferences } from '@/utils/character-motion';
import { toaster } from '@/components/ui/toaster';
import WhiteDragonCanvas, { type WhiteDragonMotionPort } from './white-dragon-canvas';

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
    const [readyRevision, setReadyRevision] = useState<number | null>(null);
    const dragonHitTest = useRef<((clientX: number, clientY: number) => boolean) | null>(null);
    const dragonMotion = useRef<WhiteDragonMotionPort | null>(null);
    const dragonInteraction = useRef({
      hitTest: (clientX: number, clientY: number) => dragonHitTest.current?.(clientX, clientY) === true,
      point: (x: number, y: number) => dragonMotion.current?.point(x, y),
      leave: () => dragonMotion.current?.leave(),
      interact: (active: boolean) => dragonMotion.current?.interact(active),
      tap: () => {
        if (dragonMotion.current) dragonMotion.current.tap();
        else characterMotionPreferences.preview('nod');
      },
    });
    const wantsDragon = preference.model === 'white-dragon';
    const showDragon = wantsDragon && readyRevision === preference.revision;
    const onDragonReady = useCallback((ready: boolean) => {
      // An unmounted or superseded load cannot change the current selection.
      if (characterModelPreferences.getSnapshot() !== preference) return;
      if (ready) {
        setReadyRevision(preference.revision);
      } else {
        characterModelPreferences.setModel('mao');
        toaster.create({ title: '白龙外观加载失败，已切换至魔女 Mao', type: 'warning' });
      }
    }, [preference]);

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
      appearance: showDragon ? dragonInteraction.current : undefined,
    });

    // Setup hooks
    useIpcHandlers();
    useInterrupt();
    useAudioTask();
    useCharacterBehavior();
    useDesktopRoaming(showDragon, dragonMotion);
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

    return (
      <div
        ref={internalContainerRef} // Ref for useLive2DResize if it observes this element
        id="live2d-internal-wrapper"
        data-character-model={showDragon ? 'white-dragon' : 'mao'}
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
          aria-hidden={showDragon}
          style={{
            width: "100%",
            height: "100%",
            opacity: showDragon ? 0 : 1,
            pointerEvents: showDragon || (isPet && forceIgnoreMouse) ? "none" : "auto",
            display: "block",
            cursor: isDragging ? "grabbing" : "default",
          }}
        />
        {wantsDragon && <div aria-hidden={!showDragon} style={{
          position: 'absolute', inset: 0, opacity: showDragon ? 1 : 0,
          pointerEvents: showDragon && !(isPet && forceIgnoreMouse) ? 'auto' : 'none',
        }}>
          <WhiteDragonCanvas key={preference.revision} onReady={onDragonReady} hitTestRef={dragonHitTest} motionRef={dragonMotion} />
        </div>}
      </div>
    );
  },
);

Live2D.displayName = "Live2D";

export { useInterrupt, useAudioTask };
