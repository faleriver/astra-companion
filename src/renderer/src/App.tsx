/* eslint-disable no-shadow */
// import { StrictMode } from 'react';
import { Box, Flex, ChakraProvider, defaultSystem } from "@chakra-ui/react";
import { useState, useEffect, useRef } from "react";
import { FiStar, FiPlus, FiSettings, FiMaximize2, FiX, FiMessageCircle, FiMic, FiSquare, FiMoreHorizontal } from "react-icons/fi";
// import Canvas from './components/canvas/canvas'; // Likely unused now
import Sidebar from "./components/sidebar/sidebar";
import Footer from "./components/footer/footer";
import { AiStateProvider, useAiState } from "./context/ai-state-context";
import { Live2DConfigProvider } from "./context/live2d-config-context";
import { SubtitleProvider } from "./context/subtitle-context";
import { BgUrlProvider } from "./context/bgurl-context";
import { layoutStyles } from "./layout";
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
import { useWebSocket } from "./context/websocket-context";
import { useCompanionStatus } from "./hooks/utils/use-session-memory";
import "./product.css";
import "./pet.css";
import { ProactiveSpeakProvider } from "./context/proactive-speak-context";
import { ScreenCaptureProvider } from "./context/screen-capture-context";
import { GroupProvider } from "./context/group-context";
import { BrowserProvider } from "./context/browser-context";
// eslint-disable-next-line import/no-extraneous-dependencies, import/newline-after-import
import "@chatscope/chat-ui-kit-styles/dist/default/styles.min.css";
import Background from "./components/canvas/background";
import WebSocketStatus from "./components/canvas/ws-status";
import Subtitle from "./components/canvas/subtitle";
import AstraPanel from "./components/astra/astra-panel";
import { ModeProvider, useMode } from "./context/mode-context";
import CharacterActions from './components/pet/character-actions';

function AppContent(): JSX.Element {
  const [showSidebar, setShowSidebar] = useState(true);
  const [isFooterCollapsed, setIsFooterCollapsed] = useState(false);
  const { mode, setMode, chatOpen, setChatOpen, pinned } = useMode();
  const { handleMicToggle, micOn } = useMicToggle();
  const { interrupt } = useInterrupt();
  const {sendMessage}=useWebSocket();const companion=useCompanionStatus();
  const { isThinkingSpeaking } = useAiState();
  const isElectron = Boolean(window.astra);
  const isPet = mode === "pet";
  const live2dContainerRef = useRef<HTMLDivElement>(null);
  useEffect(() => { void window.astra?.reportRendererReady(); }, []);
  useEffect(() => {
    document.body.dataset.mode = mode;
    document.body.dataset.petChat = chatOpen ? 'open' : 'closed';
  }, [mode, chatOpen]);
  useEffect(() => {
    const update = () => document.documentElement.style.setProperty('--vh', `${window.innerHeight * .01}px`);
    update();window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  const openAssistant = () => {
    setChatOpen(true);
    window.dispatchEvent(new CustomEvent('astra-open-assistant'));
  };
  return <>
    {/* This instance remains mounted across chat/mode changes: it owns audio/lip sync. */}
    <Box ref={live2dContainerRef} id="astra-character-stage" position="absolute" overflow="hidden"
      top={isPet ? 'auto' : isElectron ? '30px' : '0'} bottom={0} right={0}
      left={isPet ? 'auto' : {base:'0',md:showSidebar ? '440px' : '24px'}}
      width={isPet ? 'min(320px, 100vw)' : {base:'100%',md:`calc(100% - ${showSidebar ? '440px' : '24px'})`}}
      height={isPet ? 'min(460px, 100vh)' : `calc(100% - ${isElectron ? '30px' : '0px'})`} zIndex={5}>
      <Live2D />
    </Box>
    {!isPet && <>
      {isElectron && <TitleBar />}
      <Flex {...layoutStyles.appContainer}>
        <Box {...layoutStyles.sidebar} {...(!showSidebar && {width:'24px'})}>
          <Sidebar isCollapsed={!showSidebar} onToggle={() => setShowSidebar(!showSidebar)} />
        </Box>
        <Box {...layoutStyles.mainContent}>
          <Background />
          <Box position="absolute" top="20px" left="20px" zIndex={10}><WebSocketStatus /></Box>
        </Box>
      </Flex>
    </>}
    {isPet && <section className="pet-chat" aria-label="Astra 聊天面板" hidden={!chatOpen}>
      <header className="pet-chat-header">
        <div className="pet-brand"><div className="pet-brand-mark" aria-hidden="true"><FiStar /></div><div><strong>Astra<span className="pet-brand-caption">COMPANION</span></strong><span>在这里，陪你把事情做好</span></div></div>
        <div className="pet-header-actions">
          <button className="pet-new-chat" title="开始新的聊天，已保存记忆不变" aria-label="开始新聊天" onClick={()=>{interrupt(true,false);sendMessage({type:"create-new-history"});}}><FiPlus /><span>新聊天</span></button>
          <button onClick={openAssistant} title="设置、记忆与权限" aria-label="打开设置"><FiSettings /></button>
          <button onClick={() => setMode('window')} title="打开完整窗口" aria-label="打开完整窗口"><FiMaximize2 /></button>
          <button onClick={() => setChatOpen(false)} title="收起聊天面板" aria-label="收起聊天面板"><FiX /></button>
        </div>
      </header>
      <div className="pet-chat-connection"><WebSocketStatus /><small>{companion.pendingCount>0?`${companion.pendingCount} 项操作待审核`:"本地运行 · 数据由你掌控"}</small></div>
      <div className="pet-chat-history"><ChatHistoryPanel /></div>
      <div className="pet-chat-footer-space" />
    </section>}
    {/* Only one Footer/input/microphone controller, retained when the panel is hidden. */}
    <div className={isPet ? 'astra-footer pet-footer' : 'astra-footer window-footer'}
      style={{display:isPet && !chatOpen ? 'none' : undefined,
        ...(!isPet ? {left:showSidebar ? '440px' : '24px',height:isFooterCollapsed ? 24 : 'min(calc(var(--astra-composer-height,198px) + 22px),65vh)'} : {})}}>
      <Footer isCollapsed={isPet ? false : isFooterCollapsed} onToggle={() => setIsFooterCollapsed(!isFooterCollapsed)} />
    </div>
    <div className={isPet ? 'pet-subtitle' : 'window-subtitle'}
      style={!isPet ? {left:showSidebar ? '440px' : '24px',bottom:isFooterCollapsed ? 44 : 'calc(min(calc(var(--astra-composer-height,198px) + 22px),65vh) + 15px)'} : {}}>
      {(!isPet || isThinkingSpeaking) && <Subtitle />}
    </div>
    {isPet && <div className="pet-controls" aria-label="桌宠控制">
      <button className={chatOpen ? 'selected' : ''} title={chatOpen ? '收起聊天' : '打开聊天'} aria-label={chatOpen ? '收起聊天' : '打开聊天'} onClick={() => setChatOpen(!chatOpen)}><FiMessageCircle />{(companion.pendingCount>0||companion.memoryPendingCount>0)&&<i className="pet-notification-dot" />}</button>
      <CharacterActions chatOpen={chatOpen} />
      <button className={micOn ? 'recording' : ''} title={micOn ? '结束录音并发送' : '语音输入'} aria-label={micOn ? '结束录音并发送' : '语音输入'} onClick={() => void handleMicToggle()}><FiMic /></button>
      <button title="停止生成、语音和本机命令" aria-label="停止生成、语音和本机命令" onClick={() => interrupt(true,true)}><FiSquare /></button>
      <button title={pinned ? '桌宠菜单 · 已置顶' : '桌宠菜单'} aria-label="桌宠菜单" onClick={() => void window.astra?.petMenu()}><FiMoreHorizontal /></button>
    </div>}
    <AstraPanel />
  </>;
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
