/* eslint-disable no-shadow */
// import { StrictMode } from 'react';
import { Box, ChakraProvider, defaultSystem } from "@chakra-ui/react";
import { useState, useEffect, useRef, useSyncExternalStore, type CSSProperties } from "react";
import { FiStar, FiPlus, FiSettings, FiMaximize2, FiX, FiMessageCircle, FiMic, FiSquare, FiMoreHorizontal, FiSidebar, FiSearch, FiBookOpen, FiCheckSquare, FiShield, FiHelpCircle, FiCommand, FiMinimize2, FiSmile, FiUser, FiGlobe } from "react-icons/fi";
// import Canvas from './components/canvas/canvas'; // Likely unused now
import Footer from "./components/footer/footer";
import { AiStateProvider, useAiState } from "./context/ai-state-context";
import { Live2DConfigProvider } from "./context/live2d-config-context";
import { SubtitleProvider } from "./context/subtitle-context";
import { BgUrlProvider } from "./context/bgurl-context";
import WebSocketHandler from "./services/websocket-handler";
import { CameraProvider } from "./context/camera-context";
import { ChatHistoryProvider } from "./context/chat-history-context";
import { CharacterConfigProvider } from "./context/character-config-context";
import { Toaster } from "./components/ui/toaster";
import { VADProvider } from "./context/vad-context";
import { Live2D } from "./components/canvas/live2d";
import TitleBar from "./components/electron/title-bar";
import ChatHistoryPanel from "./components/sidebar/chat-history-panel";
import { useMicToggle } from "./hooks/utils/use-mic-toggle";
import { useInterrupt } from "./hooks/utils/use-interrupt";
import { useCompanionStatus } from "./hooks/utils/use-session-memory";
import "./product.css";
import "./pet.css";
import { ProactiveSpeakProvider } from "./context/proactive-speak-context";
import { ScreenCaptureProvider } from "./context/screen-capture-context";
import { GroupProvider } from "./context/group-context";
import { BrowserProvider } from "./context/browser-context";
// eslint-disable-next-line import/no-extraneous-dependencies, import/newline-after-import
import "@chatscope/chat-ui-kit-styles/dist/default/styles.min.css";
import Subtitle from "./components/canvas/subtitle";
import AstraPanel from "./components/astra/astra-panel";
import { ModeProvider, useMode } from "./context/mode-context";
import CharacterActions from './components/pet/character-actions';
import ConversationSidebar from './components/conversation/conversation-sidebar';
import { startNewConversation } from './utils/conversation-actions';
import { useChatHistory } from './context/chat-history-context';
import { useGenerationSession } from './hooks/utils/use-generation-session';
import { phaseLabels } from './utils/generation-session';
import { characterMotionPreferences } from './utils/character-motion';
import { characterModelPreferences } from './utils/character-model';
import ConnectionStatus from './components/product/connection-status';
import GettingStarted from './components/product/getting-started';
import CommandCenter, { type AppCommand } from './components/product/command-center';
import { workspacePreferences, characterStageVisible } from './utils/workspace-preferences';
import './workspace.css';

function AppContent(): JSX.Element {
  const layout = useSyncExternalStore(workspacePreferences.subscribe, workspacePreferences.getSnapshot);
  const { model } = useSyncExternalStore(characterModelPreferences.subscribe, characterModelPreferences.getSnapshot);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [commandsOpen, setCommandsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [viewportWidth, setViewportWidth] = useState(window.innerWidth);
  const { mode, setMode, chatOpen, setChatOpen, pinned, chatSide, characterOffset, characterSize } = useMode();
  const { handleMicToggle, micOn } = useMicToggle();
  const { interrupt } = useInterrupt();
  const companion = useCompanionStatus();
  const { isThinkingSpeaking } = useAiState();
  const { historyList, currentHistoryUid, messages } = useChatHistory();
  const generation = useGenerationSession();
  const isElectron = Boolean(window.astra), isPet = mode === 'pet';
  const narrow = viewportWidth <= 740;
  const sidebarExpanded = !isPet && narrow ? historyOpen : layout.sidebarExpanded;
  const setSidebarExpanded = (value: boolean) => {
    if (isPet || narrow) setHistoryOpen(value);
    else workspacePreferences.update({ sidebarExpanded: value });
  };
  const characterShown = characterStageVisible(mode, layout.characterVisible, viewportWidth);
  const historyIsModal = historyOpen && (isPet || narrow);
  const historyRef = useRef<HTMLElement>(null), historyTrigger = useRef<HTMLButtonElement>(null);
  const helpDialog = useRef<HTMLDialogElement>(null);
  const current = historyList.find(item => item.uid === currentHistoryUid);
  const rawTitle = (messages.find(message=>message.role==='human'&&message.content)?.content || current?.latest_message?.content)?.replace(/\s+/g, ' ').trim() || '新对话';
  const title = [...rawTitle].slice(0, 24).join('') + ([...rawTitle].length > 24 ? '…' : '');
  const focusComposer = () => requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('.composer-input')?.focus());
  const openAssistant = (tab?: string) => { setHistoryOpen(false);setCommandsOpen(false);if(!isElectron){setHelpOpen(true);return;}setHelpOpen(false); if (isPet) setChatOpen(true); window.dispatchEvent(new CustomEvent('astra-open-assistant', {detail:tab?{tab}:undefined})); };
  const newChat = () => { if (startNewConversation(interrupt)) { setHistoryOpen(false); if(isPet)setChatOpen(true); focusComposer(); } };
  const openHistory = () => { if(isPet)setChatOpen(true); setSidebarExpanded(true); setHistoryOpen(true); requestAnimationFrame(() => window.dispatchEvent(new Event('astra-focus-history-search'))); };
  const openCommands = () => { if(isPet)setChatOpen(true);setHistoryOpen(false);setCommandsOpen(true); };
  const openHelp = () => {if(isPet)setChatOpen(true);setHelpOpen(true);};
  useEffect(() => { void window.astra?.reportRendererReady(); }, []);
  useEffect(() => {document.body.dataset.mode=mode;document.body.dataset.petChat=chatOpen?'open':'closed';setHistoryOpen(false);},[mode,chatOpen]);
  useEffect(() => { if(helpOpen && !helpDialog.current?.open)helpDialog.current?.showModal();else if(!helpOpen)helpDialog.current?.close(); },[helpOpen]);
  useEffect(() => {
    const update=()=>{document.documentElement.style.setProperty('--vh',`${window.innerHeight*.01}px`);setViewportWidth(window.innerWidth);};update();window.addEventListener('resize',update);return()=>window.removeEventListener('resize',update);
  },[]);
  useEffect(()=>{const openSettings=()=>{setHelpOpen(!isElectron);setCommandsOpen(false);setHistoryOpen(false);};window.addEventListener('astra-open-assistant',openSettings);return()=>window.removeEventListener('astra-open-assistant',openSettings);},[isElectron]);
  useEffect(()=>{const start=()=>newChat();window.addEventListener('astra-new-conversation',start);return()=>window.removeEventListener('astra-new-conversation',start);});
  useEffect(()=>{const help=()=>openHelp();window.addEventListener('astra-open-help',help);return()=>window.removeEventListener('astra-open-help',help);});
  useEffect(()=>{if(companion.pendingCount>0){setHelpOpen(false);setCommandsOpen(false);setHistoryOpen(false);}},[companion.pendingCount]);
  useEffect(() => {
    const shortcuts=(event:KeyboardEvent)=>{
      if(event.isComposing||event.keyCode===229)return;
      if(event.key==='Escape'&&historyOpen){event.preventDefault();setHistoryOpen(false);historyTrigger.current?.focus();return;}
      if(document.querySelector('dialog[open],.astra-panel[aria-modal="true"]:not([hidden])'))return;
      if((event.ctrlKey||event.metaKey)&&!event.altKey){
        if(event.key.toLowerCase()==='k'){event.preventDefault();openCommands();}
        else if(event.key.toLowerCase()==='n'){event.preventDefault();newChat();}
        else if(event.key===','){event.preventDefault();openAssistant('总览');}
      }else if(event.key==='F1'){event.preventDefault();openHelp();}
    };window.addEventListener('keydown',shortcuts);return()=>window.removeEventListener('keydown',shortcuts);
  });
  useEffect(()=>{
    if(!historyOpen)return;
    requestAnimationFrame(()=>historyRef.current?.querySelector<HTMLInputElement>('input')?.focus());
    const trap=(event:KeyboardEvent)=>{if(event.key!=='Tab'||!isPet&&window.innerWidth>740)return;const nodes=Array.from(historyRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input')||[]).filter(node=>node.getClientRects().length);if(!nodes.length)return;const first=nodes[0],last=nodes[nodes.length-1];if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}};
    window.addEventListener('keydown',trap);return()=>window.removeEventListener('keydown',trap);
  },[historyOpen,isPet]);
  const commands:AppCommand[]=[
    {id:'new',label:'开始新对话',detail:'已保存的记忆由当前设置控制',shortcut:'Ctrl N',run:newChat},
    {id:'search',label:'搜索对话',detail:'查找最近对话的会话摘要',run:openHistory},
    {id:'web-search',label:'网页搜索',detail:isElectron?'将提交的搜索词发送给 DuckDuckGo':'仅 Astra 桌面版可用',run:()=>openAssistant('搜索')},
    {id:'memory',label:'记忆与偏好',detail:'查看、采纳或更正记忆',run:()=>openAssistant('记忆')},
    {id:'tasks',label:'待办与提醒',detail:'安排计划与本机提醒',run:()=>openAssistant('待办')},
    {id:'permissions',label:'权限与访问',detail:'查看授权、管理员会话和逐次确认',run:()=>openAssistant('权限')},
    {id:'character',label:'角色与语音',detail:'调整陪伴方式、外观与语音',run:()=>openAssistant('角色')},
    {id:'settings',label:'设置',detail:'管理应用偏好',shortcut:'Ctrl ,',run:()=>openAssistant('总览')},
    {id:'mode',label:isPet?'打开完整窗口':'回到桌面陪伴',detail:'保留当前对话与语音状态',run:()=>setMode(isPet?'window':'pet')},
    {id:'layout',label:'恢复默认布局',detail:'恢复侧栏与角色的默认显示偏好',run:()=>workspacePreferences.reset()},
    {id:'help',label:'使用帮助',detail:'聊天、记忆、权限和快捷键',shortcut:'F1',run:openHelp},
  ];
  const sidebarHidden=(isPet||narrow)?!historyOpen:false;
  const dragon = model === 'white-dragon';
  const petWidth = characterSize?.width ?? 360;
  const petHeight = characterSize?.height ?? 520;
  const stageWidth = dragon ? petWidth : Math.round(petWidth * 320 / 360);
  const stageHeight = dragon ? petHeight : Math.round(petHeight * 460 / 520);
  const overlayChat = viewportWidth <= 800 || viewportWidth - petWidth < 340;
  const workspaceCharacterWidth = dragon ? 300 : 260;
  const layoutStyle = {
    '--workspace-sidebar-width': sidebarExpanded ? 'var(--workspace-expanded-sidebar-width,230px)' : '72px',
    '--workspace-character-width': characterShown ? `${workspaceCharacterWidth}px` : '0px',
    '--pet-character-width': `${petWidth}px`,
    '--pet-character-height': `${petHeight}px`,
    '--pet-character-x': `${characterOffset?.x ?? Math.max(0, viewportWidth - petWidth)}px`,
    '--pet-character-y': `${characterOffset?.y ?? Math.max(0, window.innerHeight - petHeight)}px`,
  } as CSSProperties;
  return <div className={`companion-layout ${!characterShown?'character-hidden':''}`} style={layoutStyle}
    data-pet-chat-side={chatSide ?? 'left'} data-pet-chat-layout={overlayChat ? 'overlay' : 'beside'}>
    {!isPet&&<><div className="workspace-backdrop"/>{isElectron&&<TitleBar/>}</>}
    <Subtitle collapsedPet={isPet && !chatOpen} active={isThinkingSpeaking} />
    <Box id="astra-character-stage" aria-hidden={!characterShown} position="fixed" overflow="hidden"
      bottom={isPet?undefined:64} right={isPet?undefined:0}
      left={isPet?'var(--pet-character-x)':undefined} top={isPet?'var(--pet-character-y)':undefined}
      width={isPet ? `min(${stageWidth}px, 100vw)` : `${workspaceCharacterWidth}px`}
      height={isPet ? `min(${stageHeight}px, 100vh)` : 'min(520px, calc(100vh - 235px))'} zIndex={5}>
      <Live2D/>
    </Box>
    {historyIsModal&&<button className="workspace-history-scrim" aria-label="关闭对话列表" onClick={()=>{setHistoryOpen(false);if(!isPet)setSidebarExpanded(false);}}/>}
    <aside ref={historyRef} hidden={sidebarHidden} className={`workspace-sidebar ${!sidebarExpanded&&!isPet?'compact':''}`} aria-label="对话导航" role={historyIsModal?'dialog':undefined} aria-modal={historyIsModal?true:undefined}>
      <div className="workspace-brand"><div className="workspace-brand-mark"><FiStar aria-hidden="true"/></div><div className="workspace-brand-copy"><strong>Astra</strong><small>你的本地桌面伴侣</small></div></div>
      <button className="history-drawer-close" aria-label="关闭对话列表" onClick={()=>{setHistoryOpen(false);if(!isPet)setSidebarExpanded(false);historyTrigger.current?.focus();}}><FiX/></button>
      <div className="workspace-history-content" hidden={!sidebarExpanded&&!isPet}><ConversationSidebar onNavigate={()=>{setHistoryOpen(false);if(!isPet&&narrow)setSidebarExpanded(false);focusComposer();}}/></div>
      {!sidebarExpanded&&!isPet&&<button className="sidebar-expand-control" aria-label="展开对话列表" title="展开对话列表" onClick={()=>setSidebarExpanded(true)}><FiSearch/></button>}
      <nav className="workspace-navigation" aria-label="应用功能">
        <button aria-label={isElectron?'网页搜索':'网页搜索 · 仅桌面版'} title={isElectron?'网页搜索':'网页搜索仅在 Astra 桌面版可用'} onClick={()=>openAssistant('搜索')}><FiGlobe/><span>网页搜索</span></button>
        <button disabled={!isElectron} aria-label="记忆与偏好" title={isElectron?'记忆与偏好':'请在桌面版管理记忆'} onClick={()=>openAssistant('记忆')}><FiBookOpen/><span>记忆与偏好</span></button>
        <button disabled={!isElectron} aria-label="待办与提醒" title={isElectron?'待办与提醒':'请在桌面版管理待办'} onClick={()=>openAssistant('待办')}><FiCheckSquare/><span>待办与提醒</span></button>
        <button disabled={!isElectron} aria-label="权限与访问" title={isElectron?'权限与访问':'请在桌面版管理权限'} onClick={()=>openAssistant('权限')}><FiShield/><span>权限与访问</span>{companion.pendingCount>0&&<span className="workspace-count">{companion.pendingCount}</span>}</button>
        <button aria-label="打开设置" title="设置 · Ctrl ," onClick={()=>openAssistant('总览')}><FiSettings/><span>设置</span></button>
        <button className="workspace-help-trigger" aria-label="使用帮助" title="使用帮助 · F1" onClick={openHelp}><FiHelpCircle/><span>使用帮助</span></button>
      </nav>
    </aside>
    <section className={`chat-surface ${isPet?'pet-chat':'workspace-chat'}`} aria-label="Astra 聊天面板" hidden={isPet&&!chatOpen}>
      <header className="pet-chat-header">
        <div className="pet-brand"><button ref={historyTrigger} className="chat-history-toggle" aria-label="对话列表" title="对话列表" onClick={()=>{if(isPet)historyOpen?setHistoryOpen(false):openHistory();else if(window.innerWidth<=740){setSidebarExpanded(!historyOpen);setHistoryOpen(!historyOpen);}else setSidebarExpanded(!sidebarExpanded);}}><FiSidebar/></button><div className="pet-brand-copy"><strong>{isPet?'Astra':title}</strong><span className="chat-header-subtitle">{isPet?'在这里，陪你把事情做好':'本机对话 · 由你掌控'}</span></div></div>
        <div className="pet-header-actions">
          <button className="chat-quick-action" title="快捷操作 · Ctrl K" aria-label="快捷操作" onClick={openCommands}><FiCommand/></button>
          <button className="pet-new-chat" title="开始新对话 · Ctrl N" aria-label="开始新聊天" onClick={newChat}><FiPlus/><span>新对话</span></button>
          <button title="设置" aria-label="打开设置" onClick={()=>openAssistant('总览')}><FiSettings/></button>
          {!isPet&&<button disabled={viewportWidth<=1100} title={viewportWidth<=1100?'放大窗口后可显示角色':characterShown?'收起角色':'显示角色'} aria-label={characterShown?'收起角色':'显示角色'} aria-pressed={characterShown} onClick={()=>workspacePreferences.update({characterVisible:!layout.characterVisible})}><FiUser/></button>}
          {isElectron&&<button onClick={()=>setMode(isPet?'window':'pet')} title={isPet?'打开完整窗口':'回到桌面陪伴'} aria-label={isPet?'打开完整窗口':'回到桌面陪伴'}>{isPet?<FiMaximize2/>:<FiMinimize2/>}</button>}
          {isPet&&<button onClick={()=>setChatOpen(false)} title="收起聊天面板" aria-label="收起聊天面板"><FiX/></button>}
        </div>
      </header>
      <div className="pet-chat-connection"><ConnectionStatus compact/><small>{companion.pendingCount>0?`${companion.pendingCount} 项操作等待你确认`:isElectron?'本地模型与语音 · 网页搜索需联网':'本地模型与语音 · 网页搜索仅桌面版'}</small></div>
      <div className="chat-history-region"><div className="pet-chat-history"><ChatHistoryPanel/></div><div className="chat-footer-space"/></div>
    </section>
    <div className={isPet?'astra-footer pet-footer':'astra-footer workspace-footer'} style={{display:isPet&&!chatOpen?'none':undefined}}><Footer/></div>
    {!isPet&&<aside className="workspace-character" aria-label="桌面陪伴" aria-hidden={!characterShown}><div className="character-welcome"><span>ASTRA COMPANION</span><h2>我在这里</h2><p>一起学习、写代码，<br/>也可以只是聊聊天。</p><small>{generation.active&&!['completed','cancelled','error','timeout','incomplete','budget_exceeded'].includes(generation.active.state)?phaseLabels[generation.active.state]:'安静陪伴中'}</small></div><div className="workspace-character-actions">{!dragon&&<button onClick={()=>characterMotionPreferences.preview('greet')}><FiSmile/>打个招呼</button>}{isElectron&&<button onClick={()=>setMode('pet')}><FiMinimize2/>回到桌面</button>}</div></aside>}
    {isPet&&<div className="pet-controls" aria-label="桌宠控制">
      <button className={chatOpen?'selected':''} title={chatOpen?'收起聊天':'打开聊天'} aria-label={chatOpen?'收起聊天':'打开聊天'} onClick={()=>setChatOpen(!chatOpen)}><FiMessageCircle/>{(companion.pendingCount>0||companion.memoryPendingCount>0)&&<i className="pet-notification-dot"/>}</button>
      <CharacterActions chatOpen={chatOpen}/>
      <button className={micOn?'recording':''} title={micOn?'结束录音并发送':'语音输入'} aria-label={micOn?'结束录音并发送':'语音输入'} onClick={()=>void handleMicToggle()}><FiMic/></button>
      <button title="停止生成、语音和本机命令" aria-label="停止生成、语音和本机命令" onClick={()=>interrupt(true,true)}><FiSquare/></button>
      <button title={pinned?'桌宠菜单 · 已置顶':'桌宠菜单'} aria-label="桌宠菜单" onClick={()=>void window.astra?.petMenu()}><FiMoreHorizontal/></button>
    </div>}
    <AstraPanel/>
    <CommandCenter open={commandsOpen} onClose={()=>setCommandsOpen(false)} commands={commands}/>
    <dialog ref={helpDialog} className="app-help-dialog" aria-label="使用帮助" onCancel={event=>{event.preventDefault();setHelpOpen(false);}}><header><strong>开始使用 Astra</strong><button aria-label="关闭帮助" onClick={()=>setHelpOpen(false)}><FiX/></button></header><GettingStarted/><div className="app-shortcuts"><span>快捷操作</span><kbd>Ctrl K</kbd><span>新对话</span><kbd>Ctrl N</kbd><span>设置</span><kbd>Ctrl ,</kbd><span>使用帮助</span><kbd>F1</kbd><span>发送 / 换行</span><kbd>Enter / Shift Enter</kbd></div></dialog>
  </div>;
}

function App(): JSX.Element {
  return (
    <ChakraProvider value={defaultSystem}>
      {/* ModeProvider needs to wrap AppContent to provide mode to getGlobalStyles */}
      <ModeProvider>
        <AppWithGlobalStyles />
      </ModeProvider>
    </ChakraProvider>
  );
}

// New component to access mode for global styles
function AppWithGlobalStyles(): JSX.Element {
  return (
    <>
      <CameraProvider>
        <ScreenCaptureProvider>
          <CharacterConfigProvider>
            <ChatHistoryProvider>
              <AiStateProvider>
                <ProactiveSpeakProvider>
                  <Live2DConfigProvider>
                    <SubtitleProvider>
                      <VADProvider>
                        <BgUrlProvider>
                          <GroupProvider>
                            <BrowserProvider>
                              <WebSocketHandler>
                                <Toaster />
                                <AppContent />
                              </WebSocketHandler>
                            </BrowserProvider>
                          </GroupProvider>
                        </BgUrlProvider>
                      </VADProvider>
                    </SubtitleProvider>
                  </Live2DConfigProvider>
                </ProactiveSpeakProvider>
              </AiStateProvider>
            </ChatHistoryProvider>
          </CharacterConfigProvider>
        </ScreenCaptureProvider>
      </CameraProvider>
    </>
  );
}

export default App;
