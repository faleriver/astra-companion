import { createContext, useContext, useState, useEffect, type ReactNode } from 'react';
export type ModeType = 'window' | 'pet';
interface ModeContextType { mode: ModeType; setMode: (mode: ModeType) => void; isElectron: boolean; }
const ModeContext = createContext<ModeContextType | undefined>(undefined);
export function ModeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ModeType>('window');
  useEffect(() => window.astra?.onModeChanged(setModeState), []);
  const setMode = (next: ModeType) => { if (window.astra) void window.astra.setMode(next); else if (next === 'window') setModeState(next); };
  return <ModeContext.Provider value={{ mode, setMode, isElectron: Boolean(window.astra) }}>{children}</ModeContext.Provider>;
}
export function useMode() { const value = useContext(ModeContext); if (!value) throw new Error('ModeProvider missing'); return value; }
