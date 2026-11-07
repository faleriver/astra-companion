/* eslint-disable no-underscore-dangle */
/* eslint-disable @typescript-eslint/ban-ts-comment */
/* eslint-disable no-use-before-define */
/* eslint-disable no-param-reassign */
/* eslint-disable @typescript-eslint/no-unused-vars */
// @ts-nocheck
import { useEffect, useRef, useCallback, useState, RefObject } from "react";
import { ModelInfo } from "@/context/live2d-config-context";
import { updateModelConfig } from '../../../WebSDK/src/lappdefine';
import { LAppDelegate } from '../../../WebSDK/src/lappdelegate';
import { initializeLive2D } from '@cubismsdksamples/main';
import { useMode } from '@/context/mode-context';

interface UseLive2DModelProps {
  modelInfo: ModelInfo | undefined;
  canvasRef: RefObject<HTMLCanvasElement>;
  appearance?: {
    hitTest(clientX: number, clientY: number): boolean;
    point(x: number, y: number): void;
    leave(): void;
    interact(active: boolean): void;
    tap(): void;
  };
}

interface Position {
  x: number;
  y: number;
}

// Thresholds for tap vs drag detection
const TAP_DURATION_THRESHOLD_MS = 200; // Max duration for a tap
const DRAG_DISTANCE_THRESHOLD_PX = 5; // Min distance to be considered a drag

/** Hit actual drawable triangles using the renderer's final view/projection/model matrix. */
export function hitPetModelTriangles(canvas: HTMLCanvasElement, model: any, clientX: number, clientY: number): boolean {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height || !canvas.width || !canvas.height) return false;
  const rx = clientX - rect.left; const ry = clientY - rect.top;
  if (rx < 0 || ry < 0 || rx >= rect.width || ry >= rect.height) return false;
  try {
    const core = model.getModel?.() || model._model;
    const m = model.getRenderer?.()?.getMvpMatrix?.()?.getArray?.();
    if (!core || !m || m.length !== 16 || !Array.from(m).every(Number.isFinite)) return false;
    const opacity = model.getOpacity?.() ?? model._opacity ?? 1;
    if (!Number.isFinite(opacity) || opacity <= 0) return false;
    const nx = 2 * rx / rect.width - 1; const ny = 1 - 2 * ry / rect.height;
    // Vertices lie on z=0. Invert the complete planar MVP, including rotation,
    // translation, aspect ratio and perspective, instead of the old screen-only
    // transform. Device pixel ratio cancels in CSS->NDC conversion.
    const a = m[0] - nx * m[3]; const b = m[4] - nx * m[7]; const c = nx * m[15] - m[12];
    const d = m[1] - ny * m[3]; const e = m[5] - ny * m[7]; const f = ny * m[15] - m[13];
    const determinant = a * e - b * d;
    if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-12) return false;
    const x = (c * e - b * f) / determinant; const y = (a * f - c * d) / determinant;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    for (let drawable = 0; drawable < core.getDrawableCount(); drawable += 1) {
      if (!core.getDrawableDynamicFlagIsVisible(drawable) || core.getDrawableOpacity(drawable) <= 0) continue;
      const vertices = core.getDrawableVertices(drawable);
      const indices = core.getDrawableVertexIndices(drawable);
      for (let triangle = 0; triangle + 2 < indices.length; triangle += 3) {
        const i = indices[triangle] * 2; const j = indices[triangle + 1] * 2; const k = indices[triangle + 2] * 2;
        const ax = vertices[i]; const ay = vertices[i + 1]; const bx = vertices[j]; const by = vertices[j + 1];
        const cx = vertices[k]; const cy = vertices[k + 1];
        const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
        if (!Number.isFinite(area) || Math.abs(area) < 1e-12) continue;
        const u = ((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / area;
        const v = ((x - ax) * (cy - ay) - (y - ay) * (cx - ax)) / area;
        if (u >= -1e-7 && v >= -1e-7 && u + v <= 1 + 1e-7) return true;
      }
    }
    return false;
  } catch {
    return false; // Not-yet-ready or invalid geometry never makes the transparent canvas a button.
  }
}

function parseModelUrl(url: string): { baseUrl: string; modelDir: string; modelFileName: string } {
  try {
    const urlObj = new URL(url);
    const { pathname } = urlObj;

    const lastSlashIndex = pathname.lastIndexOf('/');
    if (lastSlashIndex === -1) {
      throw new Error('Invalid model URL format');
    }

    const fullFileName = pathname.substring(lastSlashIndex + 1);
    const modelFileName = fullFileName.replace('.model3.json', '');

    const secondLastSlashIndex = pathname.lastIndexOf('/', lastSlashIndex - 1);
    if (secondLastSlashIndex === -1) {
      throw new Error('Invalid model URL format');
    }

    const modelDir = pathname.substring(secondLastSlashIndex + 1, lastSlashIndex);
    const baseUrl = `${urlObj.protocol}//${urlObj.host}${pathname.substring(0, secondLastSlashIndex + 1)}`;

    return { baseUrl, modelDir, modelFileName };
  } catch (error) {
    console.error('Error parsing model URL:', error);
    return { baseUrl: '', modelDir: '', modelFileName: '' };
  }
}

export const playAudioWithLipSync = (audioPath: string, modelIndex = 0): Promise<void> => new Promise((resolve, reject) => {
  const live2dManager = window.LAppLive2DManager?.getInstance();
  if (!live2dManager) {
    reject(new Error('Live2D manager not initialized'));
    return;
  }

  const fullPath = `/Resources/${audioPath}`;
  const audio = new Audio(fullPath);

  audio.addEventListener('canplaythrough', () => {
    const model = live2dManager.getModel(modelIndex);
    if (model) {
      if (model._wavFileHandler) {
        model._wavFileHandler.start(fullPath);
        audio.play();
      } else {
        reject(new Error('Wav file handler not available on model'));
      }
    } else {
      reject(new Error(`Model index ${modelIndex} not found`));
    }
  });

  audio.addEventListener('ended', () => {
    resolve();
  });

  audio.addEventListener('error', () => {
    reject(new Error(`Failed to load audio: ${fullPath}`));
  });

  audio.load();
});

export const useLive2DModel = ({
  modelInfo,
  canvasRef,
  appearance,
}: UseLive2DModelProps) => {
  const { mode } = useMode();
  const isPet = mode === 'pet';
  const [isDragging, setIsDragging] = useState(false);
  const [position, setPosition] = useState<Position>({ x: 0, y: 0 });
  const dragStartPos = useRef<Position>({ x: 0, y: 0 }); // Screen coordinates at drag start
  const modelStartPos = useRef<Position>({ x: 0, y: 0 }); // Model coordinates at drag start
  const modelPositionRef = useRef<Position>({ x: 0, y: 0 });
  const prevModelUrlRef = useRef<string | null>(null);
  const petGestureRef = useRef({ active: false, moved: false, startX: 0, startY: 0, lastX: 0, lastY: 0 });

  useEffect(() => {
    petGestureRef.current.active = false;
    isPotentialTapRef.current = false;
    setIsDragging(false);
  }, [isPet, appearance]);

  // --- State for Tap vs Drag ---
  const mouseDownTimeRef = useRef<number>(0);
  const mouseDownPosRef = useRef<Position>({ x: 0, y: 0 }); // Screen coords at mousedown
  const isPotentialTapRef = useRef<boolean>(false); // Flag for ongoing potential tap/drag action
  // ---

  useEffect(() => {
    const currentUrl = modelInfo?.url;
    const sdkScale = (window as any).LAppDefine?.CurrentKScale;
    const modelScale = modelInfo?.kScale !== undefined ? Number(modelInfo.kScale) : undefined;

    const needsUpdate = currentUrl &&
                        (currentUrl !== prevModelUrlRef.current ||
                         (sdkScale !== undefined && modelScale !== undefined && sdkScale !== modelScale));

    if (needsUpdate) {
      try {
        const { baseUrl, modelDir, modelFileName } = parseModelUrl(currentUrl);

        if (baseUrl && modelDir) {
          const timer = setTimeout(() => {
            prevModelUrlRef.current = currentUrl;
            updateModelConfig(baseUrl, modelDir, modelFileName, Number(modelInfo.kScale));
            if ((window as any).LAppLive2DManager?.releaseInstance) {
              (window as any).LAppLive2DManager.releaseInstance();
            }
            initializeLive2D();
          }, 500);
          return () => clearTimeout(timer);
        }
      } catch (error) {
        console.error('Error processing model URL:', error);
      }
    }
  }, [modelInfo?.url, modelInfo?.kScale]);

  const getModelPosition = useCallback(() => {
    const adapter = (window as any).getLAppAdapter?.();
    if (adapter) {
      const model = adapter.getModel();
      if (model && model._modelMatrix) {
        const matrix = model._modelMatrix.getArray();
        return {
          x: matrix[12],
          y: matrix[13],
        };
      }
    }
    return { x: 0, y: 0 };
  }, []);

  const setModelPosition = useCallback((x: number, y: number) => {
    const adapter = (window as any).getLAppAdapter?.();
    if (adapter) {
      const model = adapter.getModel();
      if (model && model._modelMatrix) {
        const matrix = model._modelMatrix.getArray();

        const newMatrix = [...matrix];
        newMatrix[12] = x;
        newMatrix[13] = y;

        model._modelMatrix.setMatrix(newMatrix);
        modelPositionRef.current = { x, y };
      }
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      const currentPos = getModelPosition();
      modelPositionRef.current = currentPos;
      setPosition(currentPos);
    }, 500);

    return () => clearTimeout(timer);
  }, [modelInfo?.url, getModelPosition]);

  const getCanvasScale = useCallback(() => {
    const canvas = document.getElementById('canvas') as HTMLCanvasElement;
    if (!canvas) return { width: 1, height: 1, scale: 1 };

    const { width } = canvas;
    const { height } = canvas;
    const scale = width / canvas.clientWidth;

    return { width, height, scale };
  }, []);

  const screenToModelPosition = useCallback((screenX: number, screenY: number) => {
    const { width, height, scale } = getCanvasScale();

    const x = ((screenX * scale) / width) * 2 - 1;
    const y = -((screenY * scale) / height) * 2 + 1;

    return { x, y };
  }, [getCanvasScale]);

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    if (e.button !== 0) return;
    if (isPet) petGestureRef.current.active = false;
    const adapter = (window as any).getLAppAdapter?.();
    const model = adapter?.getModel();
    const canvas = canvasRef.current;
    const view = canvas && model && !appearance ? LAppDelegate.getInstance().getView() : null;
    if (isPet) {
      const hit = appearance ? appearance.hitTest(e.clientX, e.clientY)
        : canvas && view && model && hitPetModelTriangles(canvas, model, e.clientX, e.clientY);
      if (hit) {
        model?.setCompanionInteraction?.(true);
        appearance?.interact(true);
        petGestureRef.current = { active: true, moved: false, startX: e.screenX, startY: e.screenY, lastX: e.screenX, lastY: e.screenY };
        setIsDragging(false);
      }
      return;
    }
    if (!canvas || !view || !model) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left; // Screen X relative to canvas
    const y = e.clientY - rect.top; // Screen Y relative to canvas

    // --- Check if click is on model ---
    const scale = canvas.width / canvas.clientWidth;
    const scaledX = x * scale;
    const scaledY = y * scale;
    const modelX = view._deviceToScreen.transformX(scaledX);
    const modelY = view._deviceToScreen.transformY(scaledY);

    const hitAreaName = model.anyhitTest(modelX, modelY);
    const isHitOnModel = model.isHitOnModel(modelX, modelY);
    // --- End Check ---

    if (hitAreaName !== null || isHitOnModel) {
      model.setCompanionInteraction?.(true);
      // Record potential tap/drag start
      mouseDownTimeRef.current = Date.now();
      mouseDownPosRef.current = { x: e.clientX, y: e.clientY }; // Use clientX/Y for distance check
      isPotentialTapRef.current = true;
      setIsDragging(false); // Ensure dragging is false initially

      // Store initial model position IF drag starts later
      if (model._modelMatrix) {
        const matrix = model._modelMatrix.getArray();
        modelStartPos.current = { x: matrix[12], y: matrix[13] };
      }
    }
  }, [canvasRef, isPet, appearance]);

  const handleMouseMove = useCallback((e: React.MouseEvent) => {
    const hoveredModel = (window as any).getLAppAdapter?.()?.getModel?.();
    const hoveredCanvas = canvasRef.current;
    if (hoveredCanvas && !isDragging && !petGestureRef.current.active && !isPotentialTapRef.current) {
      const rect = hoveredCanvas.getBoundingClientRect();
      if (rect.width && rect.height) {
        const x = (e.clientX - rect.left) / rect.width * 2 - 1;
        const y = 1 - (e.clientY - rect.top) / rect.height * 2;
        if (appearance) appearance.point(x, y);
        else hoveredModel?.setCompanionPointer?.(x, y);
      }
    }
    if (isPet) {
      const gesture = petGestureRef.current;
      if (!gesture.active) return;
      if (e.buttons === 0) {
        hoveredModel?.setCompanionInteraction?.(false);
        appearance?.interact(false);
        // Focus transitions may report a passive move between press and release.
        // Keep an undragged click for mouseup, but never move from that event.
        if (gesture.moved) { gesture.active = false; hoveredModel?.setCompanionInteraction?.(false); setIsDragging(false); }
        return;
      }
      const distance = Math.hypot(e.screenX - gesture.startX, e.screenY - gesture.startY);
      if (!gesture.moved && distance < DRAG_DISTANCE_THRESHOLD_PX) return;
      gesture.moved = true;
      hoveredModel?.setCompanionInteraction?.(true);
      hoveredModel?.clearCompanionPointer?.();
      appearance?.interact(true);
      appearance?.leave();
      setIsDragging(true);
      const dx = e.screenX - gesture.lastX;
      const dy = e.screenY - gesture.lastY;
      gesture.lastX = e.screenX; gesture.lastY = e.screenY;
      if (dx || dy) void window.astra?.movePet({ dx, dy });
      return;
    }
    const adapter = (window as any).getLAppAdapter?.();
    const view = LAppDelegate.getInstance().getView();
    const model = adapter?.getModel();

    // --- Start Drag Logic ---
    if (isPotentialTapRef.current && adapter && view && model && canvasRef.current) {
      const timeElapsed = Date.now() - mouseDownTimeRef.current;
      const deltaX = e.clientX - mouseDownPosRef.current.x;
      const deltaY = e.clientY - mouseDownPosRef.current.y;
      const distanceMoved = Math.sqrt(deltaX * deltaX + deltaY * deltaY);

      // Check if it's a drag (moved enough distance OR held long enough while moving slightly)
      if (distanceMoved > DRAG_DISTANCE_THRESHOLD_PX || (timeElapsed > TAP_DURATION_THRESHOLD_MS && distanceMoved > 1)) {
        isPotentialTapRef.current = false; // It's a drag, not a tap
        setIsDragging(true);

        // Set initial drag screen position using the position from mousedown
        const canvas = canvasRef.current;
        const rect = canvas.getBoundingClientRect();
        dragStartPos.current = {
          x: mouseDownPosRef.current.x - rect.left,
          y: mouseDownPosRef.current.y - rect.top,
        };
        // modelStartPos is already set in handleMouseDown
      }
    }
    // --- End Start Drag Logic ---

    // --- Continue Drag Logic ---
    if (isDragging && adapter && view && model && canvasRef.current) {
      const canvas = canvasRef.current;
      const rect = canvas.getBoundingClientRect();
      const currentX = e.clientX - rect.left; // Current screen X relative to canvas
      const currentY = e.clientY - rect.top; // Current screen Y relative to canvas

      // Convert screen delta to model delta
      const scale = canvas.width / canvas.clientWidth;
      const startScaledX = dragStartPos.current.x * scale;
      const startScaledY = dragStartPos.current.y * scale;
      const startModelX = view._deviceToScreen.transformX(startScaledX);
      const startModelY = view._deviceToScreen.transformY(startScaledY);

      const currentScaledX = currentX * scale;
      const currentScaledY = currentY * scale;
      const currentModelX = view._deviceToScreen.transformX(currentScaledX);
      const currentModelY = view._deviceToScreen.transformY(currentScaledY);

      const dx = currentModelX - startModelX;
      const dy = currentModelY - startModelY;

      const newX = modelStartPos.current.x + dx;
      const newY = modelStartPos.current.y + dy;

      // Use the adapter's setModelPosition method if available, otherwise update matrix directly
      if (adapter.setModelPosition) {
        adapter.setModelPosition(newX, newY);
      } else if (model._modelMatrix) {
        const matrix = model._modelMatrix.getArray();
        const newMatrix = [...matrix];
        newMatrix[12] = newX;
        newMatrix[13] = newY;
        model._modelMatrix.setMatrix(newMatrix);
      }

      modelPositionRef.current = { x: newX, y: newY };
      setPosition({ x: newX, y: newY }); // Update React state if needed for UI feedback
    }
    // --- End Continue Drag Logic ---

  }, [isPet, isDragging, canvasRef, appearance]);

  const handleMouseUp = useCallback((e: React.MouseEvent) => {
    (window as any).getLAppAdapter?.()?.getModel?.()?.setCompanionInteraction?.(false);
    appearance?.interact(false);
    if (isPet) {
      const gesture = petGestureRef.current;
      // Only a press that started on the model can open chat. A drag never
      // opens it, including when the cursor returns to the starting point.
      const openChat = e.button === 0 && gesture.active && !gesture.moved && Math.hypot(e.screenX - gesture.startX, e.screenY - gesture.startY) < DRAG_DISTANCE_THRESHOLD_PX;
      gesture.active = false;
      setIsDragging(false);
      if (openChat) {
        if (appearance) appearance.tap();
        else (window as any).getLAppAdapter?.()?.getModel?.()?.reactToCompanionTap?.();
        void window.astra?.setPetChatOpen(true);
      }
      return;
    }
    const adapter = (window as any).getLAppAdapter?.();
    const model = adapter?.getModel();
    const view = LAppDelegate.getInstance().getView();

    if (isDragging) {
      // Finalize drag
      setIsDragging(false);
      if (adapter) {
        const currentModel = adapter.getModel(); // Re-get model in case adapter changed
        if (currentModel && currentModel._modelMatrix) {
          const matrix = currentModel._modelMatrix.getArray();
          const finalPos = { x: matrix[12], y: matrix[13] };
          modelPositionRef.current = finalPos;
          modelStartPos.current = finalPos; // Update base position for next potential drag
          setPosition(finalPos);
        }
      }
    } else if (isPotentialTapRef.current && adapter && model && view && canvasRef.current) {
      // --- Tap Motion Logic ---
      const timeElapsed = Date.now() - mouseDownTimeRef.current;
      const deltaX = e.clientX - mouseDownPosRef.current.x;
      const deltaY = e.clientY - mouseDownPosRef.current.y;
      const distanceMoved = Math.sqrt(deltaX * deltaX + deltaY * deltaY);

      // Check if it qualifies as a tap (short duration, minimal movement)
      if (timeElapsed < TAP_DURATION_THRESHOLD_MS && distanceMoved < DRAG_DISTANCE_THRESHOLD_PX) {
        const allowTapMotion = modelInfo?.pointerInteractive !== false;

        if (allowTapMotion && modelInfo?.tapMotions) {
          // Use mouse down position for hit testing
          const canvas = canvasRef.current;
          const rect = canvas.getBoundingClientRect();
          const scale = canvas.width / canvas.clientWidth;
          const downX = (mouseDownPosRef.current.x - rect.left) * scale;
          const downY = (mouseDownPosRef.current.y - rect.top) * scale;
          const modelX = view._deviceToScreen.transformX(downX);
          const modelY = view._deviceToScreen.transformY(downY);

          const hitAreaName = model.anyhitTest(modelX, modelY);
          // Trigger tap motion using the specific hit area name or null for general body tap
          model.startTapMotion(hitAreaName, modelInfo.tapMotions);
        }
      }
      // --- End Tap Motion Logic ---
    }

    // Reset potential tap flag regardless of outcome
    isPotentialTapRef.current = false;
  }, [isPet, isDragging, canvasRef, modelInfo, appearance]);

  const handleMouseLeave = useCallback(() => {
    (window as any).getLAppAdapter?.()?.getModel?.()?.clearCompanionPointer?.();
    (window as any).getLAppAdapter?.()?.getModel?.()?.setCompanionInteraction?.(false);
    appearance?.leave();
    appearance?.interact(false);
    if (isPet) {
      // Focus/enter/leave transitions can occur during a normal click. Only a
      // real drag leaving the surface is cancelled; mouseup owns click state.
      if (petGestureRef.current.moved) {
        (window as any).getLAppAdapter?.()?.getModel?.()?.setCompanionInteraction?.(false);
        petGestureRef.current.active = false;
        setIsDragging(false);
      }
      return;
    }
    if (isDragging) {
      // If dragging and mouse leaves, treat it like a mouse up to end drag
      handleMouseUp({} as React.MouseEvent); // Pass a dummy event or adjust handleMouseUp signature
    }
    // Reset potential tap if mouse leaves before mouse up
    if (isPotentialTapRef.current) {
      (window as any).getLAppAdapter?.()?.getModel?.()?.setCompanionInteraction?.(false);
      isPotentialTapRef.current = false;
    }
  }, [isPet, isDragging, handleMouseUp, appearance]);

  return {
    position,
    isDragging,
    handlers: {
      onMouseDown: handleMouseDown,
      onMouseMove: handleMouseMove,
      onMouseUp: handleMouseUp,
      onMouseLeave: handleMouseLeave,
    },
  };
};
