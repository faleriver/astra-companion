import { createContext, useContext, useRef, useState, type ReactNode } from 'react';
interface CameraConfig { width: number; height: number; }
interface CameraState { isStreaming: boolean; stream: MediaStream | null; startCamera(): Promise<void>; stopCamera(): void; cameraConfig: CameraConfig; setCameraConfig(p: CameraConfig): void; videoRef: React.RefObject<HTMLVideoElement>; backgroundStream: MediaStream | null; startBackgroundCamera(): Promise<void>; stopBackgroundCamera(): void; isBackgroundStreaming: boolean; }
const CameraContext = createContext<CameraState | null>(null);
export function CameraProvider({ children }: { children: ReactNode }) {
  const videoRef = useRef<HTMLVideoElement>(null); const [cameraConfig, setCameraConfig] = useState({ width: 320, height: 240 });
  const value: CameraState = { videoRef, cameraConfig, setCameraConfig, isStreaming: false, stream: null, backgroundStream: null, isBackgroundStreaming: false, startCamera: async () => {}, stopCamera: () => {}, startBackgroundCamera: async () => {}, stopBackgroundCamera: () => {} };
  return <CameraContext.Provider value={value}>{children}</CameraContext.Provider>;
}
export function useCamera() { const value = useContext(CameraContext); if (!value) throw new Error('CameraProvider missing'); return value; }
