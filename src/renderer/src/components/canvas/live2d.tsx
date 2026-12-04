/* eslint-disable no-shadow */
/* eslint-disable no-underscore-dangle */
/* eslint-disable @typescript-eslint/ban-ts-comment */
import { memo, useMemo, useRef, useEffect, useState, useSyncExternalStore } from "react";
import { useLive2DConfig, type ModelInfo } from "@/context/live2d-config-context";
import { useIpcHandlers } from "@/hooks/utils/use-ipc-handlers";
import { useInterrupt } from "@/hooks/utils/use-interrupt";
import { useAudioTask } from "@/hooks/utils/use-audio-task";
import { hitPetModelTriangles, useLive2DModel } from "@/hooks/canvas/use-live2d-model";
import { useLive2DResize } from "@/hooks/canvas/use-live2d-resize";
import { useAiState, AiStateEnum } from "@/context/ai-state-context";
import { useLive2DExpression } from "@/hooks/canvas/use-live2d-expression";
import { useForceIgnoreMouse } from "@/hooks/utils/use-force-ignore-mouse";
import { useMode } from "@/context/mode-context";
import { useCharacterBehavior } from '@/hooks/canvas/use-character-behavior';
import { characterModelPreferences } from '@/utils/character-model';
import { whiteDragonVariant } from '@/utils/white-dragon-variant';
import WhiteDragonOriginal, { type WhiteDragonAttention } from './white-dragon-original';
import CompanionCharacter2D from './companion-character-2d';
import { isCompanion2DModel } from '@/utils/companion-2d-profiles';
import { approvedAstraCubism, astraCubismPreference } from '@/utils/astra-cubism-release';
import { createWhiteDragonCubismAdapter } from '@/utils/white-dragon-cubism-adapter';

interface Live2DProps {
  showSidebar?: boolean;
}

export const Live2D = memo(
  ({ showSidebar }: Live2DProps): JSX.Element => {
    const { forceIgnoreMouse } = useForceIgnoreMouse();
    useLive2DConfig();
    const { mode } = useMode();
    const internalContainerRef = useRef<HTMLDivElement>(null);
    const { aiState } = useAiState();
    const { resetExpression } = useLive2DExpression();
    const isPet = mode === 'pet';
    const preference = useSyncExternalStore(characterModelPreferences.subscribe, characterModelPreferences.getSnapshot);
    const dragonHitTest = useRef<((clientX: number, clientY: number) => boolean) | null>(null);
    const dragonAttention = useRef<WhiteDragonAttention | null>(null);
    const dragonInteraction = useRef({
      hitTest: (clientX: number, clientY: number) => dragonHitTest.current?.(clientX, clientY) === true,
      point: (x: number, y: number) => dragonAttention.current?.point(x, y),
      leave: () => dragonAttention.current?.leave(),
      interact: (active: boolean) => dragonAttention.current?.interact(active),
      tap: () => dragonAttention.current?.tap(),
    });
    const wantsDragon = preference.model === 'white-dragon';
    const wantsOriginal = useSyncExternalStore(astraCubismPreference.subscribe, astraCubismPreference.getSnapshot);
    const [cubismFailed, setCubismFailed] = useState(false);
    const [cubismReady, setCubismReady] = useState(false);
    const wantsOfficial = wantsDragon && approvedAstraCubism !== null && !wantsOriginal;
    const modelInfo = useMemo<ModelInfo | undefined>(() => {
      // Only load the WebSDK Live2D canvas when an approved Astra Cubism bundle is active.
      // All 3 default desktop companions (White Dragon, Grok, Gemini) render directly in 2D
      // with zero Live2D network requests.
      if (!approvedAstraCubism || !wantsOfficial || cubismFailed) return undefined;
      return {
        name: 'Astra',
        url: new URL(`./characters/astra-cubism/${approvedAstraCubism.model}`, document.baseURI).href,
        kScale: 1, initialXshift: 0, initialYshift: 0, emotionMap: {}, defaultEmotion: 'neutral', pointerInteractive: false,
      };
    }, [cubismFailed, wantsOfficial]);
    const modelUrl = modelInfo?.url;
    const tryingCubism = wantsOfficial && !cubismFailed;
    const showCubism = tryingCubism && cubismReady;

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
      appearance: dragonInteraction.current,
    });

    // Setup hooks
    useIpcHandlers();
    useInterrupt();
    useAudioTask();
    useCharacterBehavior();

    useEffect(() => {
      if (!wantsOfficial) setCubismFailed(false);
    }, [wantsOfficial]);
    useEffect(() => {
      setCubismReady(false);
      const manifest = approvedAstraCubism;
      if (!tryingCubism || !manifest || !modelUrl || !canvasRef.current) return;
      const canvas = canvasRef.current;
      const dir = new URL('./', modelUrl).href;
      let adapter: ReturnType<typeof createWhiteDragonCubismAdapter> | undefined;
      let detached = false;
      const fail = (error: Error) => {
        if (detached) return;
        console.warn('Astra Cubism returned to the original renderer.', error.message);
        setCubismFailed(true);
      };
      const lost = () => fail(new Error('ASTRA_CUBISM_CONTEXT_LOST'));
      const timeout = window.setTimeout(() => fail(new Error('ASTRA_CUBISM_FIRST_FRAME_TIMEOUT')), 12000);
      const attach = window.setInterval(() => {
        // The existing SDK singleton replaces its model on configuration
        // changes. Match the exact package path before touching its driver.
        const model = (window as any).getLive2DManager?.()?.getModel(0);
        if (!model || model._modelHomeDir !== dir) return;
        window.clearInterval(attach);
        try {
          adapter = createWhiteDragonCubismAdapter(model, manifest, {
            onReady: () => {
              if (detached || !adapter) return;
              window.clearTimeout(timeout);
              dragonHitTest.current = (x, y) => hitPetModelTriangles(canvas, model, x, y);
              dragonAttention.current = adapter;
              setCubismReady(true);
            },
            onError: fail,
          });
        } catch (error) {
          fail(error instanceof Error ? error : new Error('ASTRA_CUBISM_DRIVER_FAILED'));
        }
      }, 40);
      canvas.addEventListener('webglcontextlost', lost);
      return () => {
        detached = true;
        window.clearInterval(attach);
        window.clearTimeout(timeout);
        canvas.removeEventListener('webglcontextlost', lost);
        if (adapter && dragonAttention.current === adapter) {
          dragonAttention.current = null;
          dragonHitTest.current = null;
        }
        adapter?.dispose();
      };
    }, [tryingCubism, modelUrl, canvasRef]);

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
        data-character-model={preference.model}
        data-character-variant={wantsDragon ? whiteDragonVariant : undefined}
        data-character-renderer={showCubism ? 'astra-cubism' : wantsDragon ? 'performance' : 'companion-2d'}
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
          data-astra-cubism-candidate={tryingCubism ? 'true' : undefined}
          ref={canvasRef}
          aria-hidden={!showCubism}
          style={{
            width: "100%",
            height: "100%",
            opacity: showCubism ? 1 : 0,
            pointerEvents: !showCubism || (isPet && forceIgnoreMouse) ? "none" : "auto",
            display: "block",
            cursor: isDragging ? "grabbing" : "default",
          }}
        />
        {wantsDragon && !showCubism && <WhiteDragonOriginal hitTestRef={dragonHitTest}
          attentionRef={dragonAttention} still={tryingCubism} />}
        {isCompanion2DModel(preference.model) && <CompanionCharacter2D model={preference.model}
          hitTestRef={dragonHitTest} attentionRef={dragonAttention} />}
      </div>
    );
  },
);

Live2D.displayName = "Live2D";

export { useInterrupt, useAudioTask };
