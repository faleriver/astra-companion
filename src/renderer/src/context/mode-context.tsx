import { createContext, useContext, useState, useEffect, useCallback, type ReactNode } from 'react';
import type { PetState } from '../../../shared/astra';
export type ModeType = 'window' | 'pet';
interface ModeContextType { mode: ModeType; setMode: (mode: ModeType) => void; isElectron: boolean; chatOpen: boolean; pinned: boolean; setChatOpen: (open: boolean) => void; chatSide?: PetState['chatSide']; characterOffset?: PetState['characterOffset']; }
const ModeContext = createContext<ModeContextType | undefined>(undefined);
export function ModeProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<PetState>({mode:window.astra ? 'pet' : 'window',chatOpen:false,pinned:true,corner:'bottom-right'});
  useEffect(() => {
    const api=window.astra;if(!api)return;
    let live=true;let notified=false;
    const unsubscribe=api.onPetStateChanged((next) => {notified=true;if(live)setState(next);});
    void api.petState().then((result) => {if(live && !notified && result.ok && result.data)setState(result.data);});
    return () => {live=false;unsubscribe();};
  }, []);
  const setMode=useCallback((mode:ModeType) => {if(window.astra)void window.astra.setMode(mode);else if(mode==='window')setState((old) => ({...old,mode}));},[]);
  const setChatOpen=useCallback((open:boolean) => {if(window.astra)void window.astra.setPetChatOpen(open);},[]);
  return <ModeContext.Provider value={{...state,setMode,setChatOpen,isElectron:Boolean(window.astra)}}>{children}</ModeContext.Provider>;
}
export function useMode() {const value=useContext(ModeContext);if(!value)throw new Error('ModeProvider missing');return value;}
