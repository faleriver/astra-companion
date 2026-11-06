import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { useMode } from '@/context/mode-context';
import { createStaticDragon } from '@/utils/white-dragon-fallback';

interface Props {
  hitTestRef: MutableRefObject<((clientX: number, clientY: number) => boolean) | null>;
  onRetry(): void;
}

export default function WhiteDragonFallback({ hitTestRef, onRetry }: Props): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawingRef = useRef<ReturnType<typeof createStaticDragon> | null>(null);
  const { mode } = useMode();
  const desktopRef = useRef(mode === 'pet');
  desktopRef.current = mode === 'pet';
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let alive = true;
    const image = new Image();
    const resize = () => drawingRef.current?.resize(desktopRef.current);
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    image.onload = () => {
      if (!alive) return;
      try {
        const drawing = createStaticDragon(canvas, image);
        drawingRef.current = drawing;
        hitTestRef.current = drawing.hitTest;
        resize();
      } catch { setUnavailable(true); }
    };
    image.onerror = () => { if (alive) setUnavailable(true); };
    image.src = new URL('./characters/white-dragon.png', document.baseURI).href;
    return () => {
      alive = false;
      image.onload = null;
      image.onerror = null;
      observer.disconnect();
      const drawing = drawingRef.current;
      if (drawing && hitTestRef.current === drawing.hitTest) hitTestRef.current = null;
      drawing?.dispose();
      drawingRef.current = null;
    };
  }, [hitTestRef]);
  useEffect(() => { drawingRef.current?.resize(mode === 'pet'); }, [mode]);

  return <>
    <canvas ref={canvasRef} className="white-dragon-static" aria-hidden="true"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }} />
    <div role="status" style={{ position: 'absolute', bottom: 8, left: '50%', transform: 'translateX(-50%)',
      display: 'flex', alignItems: 'center', gap: 8, whiteSpace: 'nowrap', fontSize: 12,
      padding: '6px 10px', borderRadius: 12, background: 'rgba(27,31,45,.94)', color: '#eef0ff' }}
      onMouseDown={event => event.stopPropagation()} onMouseUp={event => event.stopPropagation()}>
      <span>{unavailable ? '角色图像暂不可用' : '动画已暂停'}</span>
      <button type="button" onClick={event => { event.stopPropagation(); onRetry(); }}
        style={{ padding: '3px 7px', borderRadius: 7, border: '1px solid #7f86ae', background: '#363c57', color: '#fff', cursor: 'pointer' }}>
        恢复动画
      </button>
    </div>
  </>;
}
