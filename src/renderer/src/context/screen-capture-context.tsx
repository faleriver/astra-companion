import { createContext, useContext, type ReactNode } from 'react';
interface ScreenState { stream: MediaStream | null; isStreaming: boolean; error: string; startCapture(): Promise<void>; stopCapture(): void; }
const value: ScreenState = { stream: null, isStreaming: false, error: 'AC1 不提供屏幕捕获权限', startCapture: async () => {}, stopCapture: () => {} };
const ScreenCaptureContext = createContext(value);
export function ScreenCaptureProvider({ children }: { children: ReactNode }) { return <ScreenCaptureContext.Provider value={value}>{children}</ScreenCaptureContext.Provider>; }
export const useScreenCaptureContext = () => useContext(ScreenCaptureContext);
