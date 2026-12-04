import { useCallback, useEffect, useRef, useState } from 'react';
import { FiSkipForward } from 'react-icons/fi';
import { useMode } from '@/context/mode-context';
import './boot-splash.css';

export const replayBootSplashEvent = 'astra-replay-boot';

const BOOT_SOURCES = ['./boot/boot_intro.mp4', './boot/boot_intro.webm'] as const;
const FADE_OUT_MS = 450;

type SplashPhase = 'probing' | 'playing' | 'exiting' | 'done';

export default function BootSplash(): JSX.Element | null {
  const { mode } = useMode();
  const [phase, setPhase] = useState<SplashPhase>(() => {
    if (typeof window === 'undefined') return 'done';
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return 'done';
    // Auto-play on normal window launch; skip compact transparent pet strip unless manually replayed.
    if (mode === 'pet' && window.innerWidth < 640) return 'done';
    return 'probing';
  });
  const [sourceIndex, setSourceIndex] = useState(0);
  const [runId, setRunId] = useState(0);
  const videoRef = useRef<HTMLVideoElement>(null);
  const exitTimer = useRef<number>(0);

  const finish = useCallback((immediate = false) => {
    window.clearTimeout(exitTimer.current);
    const video = videoRef.current;
    if (video) {
      video.pause();
    }
    if (immediate) {
      setPhase('done');
      return;
    }
    setPhase(current => {
      if (current === 'done' || current === 'exiting') return current;
      exitTimer.current = window.setTimeout(() => setPhase('done'), FADE_OUT_MS);
      return 'exiting';
    });
  }, []);

  useEffect(() => {
    const replay = () => {
      window.clearTimeout(exitTimer.current);
      setSourceIndex(0);
      setRunId(id => id + 1);
      setPhase('probing');
    };
    window.addEventListener(replayBootSplashEvent, replay);
    return () => {
      window.removeEventListener(replayBootSplashEvent, replay);
      window.clearTimeout(exitTimer.current);
    };
  }, []);

  useEffect(() => {
    if (phase !== 'probing') return;
    const video = videoRef.current;
    if (!video) return;
    const candidate = BOOT_SOURCES[sourceIndex];
    if (!candidate) {
      setPhase('done');
      return;
    }
    let active = true;
    const timeout = window.setTimeout(() => {
      if (!active) return;
      if (sourceIndex + 1 < BOOT_SOURCES.length) setSourceIndex(i => i + 1);
      else setPhase('done');
    }, 2500);

    const onPlaying = () => {
      if (!active) return;
      window.clearTimeout(timeout);
      setPhase('playing');
    };
    const onError = () => {
      if (!active) return;
      window.clearTimeout(timeout);
      if (sourceIndex + 1 < BOOT_SOURCES.length) setSourceIndex(i => i + 1);
      else setPhase('done');
    };

    video.addEventListener('playing', onPlaying);
    video.addEventListener('error', onError);
    video.muted = true;
    video.playsInline = true;
    video.src = new URL(candidate, document.baseURI).href;
    void video.play().catch(() => {
      // Error listener or timeout dismisses silently if asset is missing or blocked.
    });

    return () => {
      active = false;
      window.clearTimeout(timeout);
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('error', onError);
    };
  }, [phase, sourceIndex, runId]);

  useEffect(() => {
    if (phase !== 'playing') return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || event.key === ' ' || event.key === 'Enter') {
        event.preventDefault();
        finish(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, finish]);

  if (phase === 'done') return null;

  const visible = phase === 'playing';
  const exiting = phase === 'exiting';

  return (
    <div
      className={`astra-boot-splash${visible ? ' is-playing' : ''}${exiting ? ' is-exiting' : ''}`}
      role="dialog"
      aria-label="Astra 开机动画"
      aria-hidden={phase === 'probing'}
      onClick={() => { if (visible) finish(false); }}
    >
      <div className="astra-boot-stage">
        <video
          ref={videoRef}
          className="astra-boot-video"
          muted
          playsInline
          preload="auto"
          onEnded={() => finish(false)}
        />
      </div>
      {visible && (
        <button
          type="button"
          className="astra-boot-skip"
          onClick={event => {
            event.stopPropagation();
            finish(false);
          }}
        >
          <span>跳过 · Esc</span>
          <FiSkipForward aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
