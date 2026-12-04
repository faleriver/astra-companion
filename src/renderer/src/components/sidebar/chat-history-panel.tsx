/* eslint-disable function-paren-newline */
/* eslint-disable react/jsx-one-expression-per-line */
/* eslint-disable no-trailing-spaces */
/* eslint-disable no-nested-ternary */
/* eslint-disable import/order */
/* eslint-disable import/no-extraneous-dependencies */
/* eslint-disable react/require-default-props */
import { Box, Spinner, Flex, Text, Icon } from '@chakra-ui/react';
import { useSyncExternalStore } from 'react';
import { sidebarStyles, chatPanelStyles } from './sidebar-styles';
import { MainContainer, ChatContainer, MessageList as ChatMessageList, Message as ChatMessage, Avatar as ChatAvatar } from '@chatscope/chat-ui-kit-react';
import '@chatscope/chat-ui-kit-styles/dist/default/styles.min.css';
import { useChatHistory } from '@/context/chat-history-context';
import { Global } from '@emotion/react';
import { useConfig } from '@/context/character-config-context';
import { useWebSocket } from '@/context/websocket-context';
import { FaTools, FaCheck, FaTimes } from 'react-icons/fa';
import { FiInfo, FiArrowDown } from 'react-icons/fi';
import ChatText from './chat-text';
import CopyButton from '../conversation/copy-button';
import { messageTime } from '@/utils/conversation-history';
import ChatWelcome from '../product/chat-welcome';
import WebSearchResults, { searchReceiptError } from '../search/web-search-results';
import { parseWebSearchReceipt } from '../../../../shared/web-search';
import { useGenerationSession } from '@/hooks/utils/use-generation-session';
import { generationSession } from '@/utils/generation-session';
import { useChatScroll } from '@/hooks/sidebar/use-chat-scroll';
import { characterModelPreferences } from '@/utils/character-model';
import { companion2DProfiles, isCompanion2DModel } from '@/utils/companion-2d-profiles';
import './chat-scroll.css';

// Main component
function ChatHistoryPanel(): JSX.Element {
  const { messages, currentHistoryUid } = useChatHistory(); // Get messages directly from context
  const scroll = useChatScroll(messages, currentHistoryUid);
  const { confName, confUid } = useConfig();
  const { baseUrl } = useWebSocket();
  const { active } = useGenerationSession();
  const { model } = useSyncExternalStore(characterModelPreferences.subscribe, characterModelPreferences.getSnapshot);
  const companionAvatar = isCompanion2DModel(model)
    ? new URL(`./${companion2DProfiles[model].avatarFile}`, document.baseURI).href
    : new URL('./characters/white-dragon.png', document.baseURI).href;
  const isDragonAvatar = model === 'white-dragon';
  const userName = "你";

  const validMessages = messages.filter((msg) => msg.content || // Keep messages with content
     (msg.type === 'tool_call_status' && msg.status === 'running') || // Keep running tools
     (msg.type === 'tool_call_status' && msg.status === 'completed') || // Keep completed tools
     (msg.type === 'tool_call_status' && msg.status === 'error'), // Keep error tools
  );

  return (
    <Box
      ref={scroll.rootRef}
      h="full"
      overflow="hidden"
      bg="transparent"
      className="astra-chat-history"
    >
      <Global styles={chatPanelStyles} />
      <MainContainer>
        <ChatContainer>
          <ChatMessageList ref={scroll.messageListRef} autoScrollToBottom={scroll.following} autoScrollToBottomOnMount scrollBehavior="auto">
            {validMessages.length === 0 ? (
              <ChatWelcome />
            ) : (
              validMessages.map((msg) => {
                // Check if it's a tool call message
                if (msg.type === 'tool_call_status') {
                  if (msg.tool_name === 'web_search') {
                    const data = msg.status === 'completed' && msg.request_id
                      ? parseWebSearchReceipt(msg.content) : null;
                    const running = msg.status === 'running' && active?.request_id === msg.request_id
                      && generationSession.isBusy() && !active?.stopping && !active?.invalidated;
                    const outcome = msg.status === 'error' ? searchReceiptError(msg.content)
                      : msg.status === 'completed' ? '未收到有效的搜索回执。'
                        : running ? '正在搜索公开网页…'
                          : active && active.request_id === msg.request_id && active.state === 'timeout'
                            ? '网页搜索超时，未收到结果。' : '网页搜索已结束，未收到结果。';
                    return <section key={msg.id} className="web-search-tool" aria-label="网页搜索回执">
                      {data ? <WebSearchResults data={data} />
                        : <><strong>网页搜索</strong><p role="status">{outcome}</p></>}
                    </section>;
                  }
                  if (msg.tool_name === 'web_fetch') {
                    let pageTitle = '';
                    let pageHost = '';
                    if (msg.status === 'completed' && msg.content) {
                      try {
                        const parsed = JSON.parse(msg.content);
                        if (parsed?.ok === true && parsed.data?.url) {
                          pageTitle = typeof parsed.data.title === 'string' ? parsed.data.title : '';
                          pageHost = new URL(parsed.data.url).hostname;
                        }
                      } catch { /* fallback to generic label */ }
                    }
                    const fetchLabel = msg.status === 'running' ? '正在读取公开网页正文…'
                      : msg.status === 'error' ? searchReceiptError(msg.content)
                        : pageTitle ? `已读取正文：${pageTitle}${pageHost ? ` (${pageHost})` : ''}`
                          : pageHost ? `已读取公开网页正文（${pageHost}）` : '已读取公开网页正文';
                    return <section key={msg.id} className="web-search-tool" aria-label="网页正文读取回执">
                      <strong>网页正文</strong><p role="status">{fetchLabel}</p>
                    </section>;
                  }
                  return (
                    // Render Tool Call Indicator using msg properties
                    <Flex
                      key={msg.id} // Use tool_id as key
                      {...sidebarStyles.toolCallIndicator.container}
                      alignItems="center"
                    >
                      <Icon
                        as={FaTools}
                        {...sidebarStyles.toolCallIndicator.icon}
                      />
                      <Text {...sidebarStyles.toolCallIndicator.text}>
                        {/* {msg.tool_name}: {msg.status === 'running' ? 'Running...' : msg.content} */}
                        {msg.status === "running" ? `正在调用工具：${msg.tool_name}` : msg.status === "error" ? `工具调用失败：${msg.tool_name}` : `工具已返回：${msg.tool_name}（操作结果以回执为准）`}
                      </Text>
                      {/* Show spinner if running, checkmark if completed, maybe error icon? */}
                      {msg.status === "running" && (
                        <Spinner
                          size="xs"
                          color={sidebarStyles.toolCallIndicator.spinner.color}
                          ml={sidebarStyles.toolCallIndicator.spinner.ml}
                        />
                      )}
                      {msg.status === "completed" && (
                        <Icon
                          as={FaCheck}
                          {...sidebarStyles.toolCallIndicator.completedIcon}
                        />
                      )}
                      {/* Optional: Add an error icon */}
                      {msg.status === "error" && (
                        <Icon
                          as={FaTimes}
                          {...sidebarStyles.toolCallIndicator.errorIcon}
                        />
                      )}
                    </Flex>
                  );
                } 
                // Render Standard Chat Message (human or ai text)
                const time = messageTime(msg.timestamp);
                const copy = msg.memory_invalidated ? `[记忆已变化；此旧回答仅作可见历史，不自动回灌]\n${msg.content}` : msg.content;
                const speaker = msg.name?.trim();
                const isAstra = (speaker === 'Astra' || (!speaker && confUid === 'astra_local_001'))
                  && (!msg.avatar || msg.avatar === 'mao.png');
                return (
                  <ChatMessage
                    key={msg.id}
                    model={{
                      type: 'text', // Untrusted chat/tool text must never be rendered as HTML.
                      message: msg.memory_invalidated ? `[记忆已变化；此旧回答仅作可见历史，不自动回灌]\n${msg.content}` : msg.content,
                      sentTime: msg.timestamp,
                      sender: msg.role === 'ai'
                        ? (msg.name || confName || 'AI')
                        : userName,
                      direction: msg.role === 'ai' ? 'incoming' : 'outgoing',
                      position: 'single',
                    }}
                    avatarPosition={msg.role === 'ai' ? 'tl' : 'tr'}
                    avatarSpacer={false}
                  >
                    <ChatMessage.CustomContent>
                      {msg.memory_invalidated && <div className="conversation-memory-note"><FiInfo aria-hidden="true" /><span>参考记忆已变化。这条旧回答仅作历史展示，不会自动用于后续对话。</span></div>}
                      <ChatText text={msg.content} />
                      <div className="conversation-message-meta"><time dateTime={time.iso} title={time.full}>{time.label}</time><CopyButton text={copy} label={msg.role === 'ai' ? '复制回复' : '复制消息'} compact /></div>
                    </ChatMessage.CustomContent>
                    <ChatAvatar>
                      {msg.role === 'ai' ? (
                        isAstra ? (
                          <span className={isDragonAvatar ? 'astra-dragon-avatar' : 'astra-companion-avatar'} aria-hidden="true">
                            <img src={companionAvatar} alt="" />
                          </span>
                        ) : msg.avatar ? (
                          <img
                            src={`${baseUrl}/avatars/${msg.avatar}`}
                            alt="avatar"
                            style={{ width: '100%', height: '100%', borderRadius: '50%' }}
                            onError={(e) => {
                              const target = e.target as HTMLImageElement;
                              const fallbackName = msg.name || confName || 'A';
                              const parent = target.parentElement;
                              if (parent) parent.textContent = fallbackName[0].toUpperCase();
                            }}
                          />
                        ) : (
                          (msg.name && msg.name[0].toUpperCase()) ||
                            (confName && confName[0].toUpperCase()) ||
                            'A'
                        )
                      ) : (
                        userName[0].toUpperCase()
                      )}
                    </ChatAvatar>
                  </ChatMessage>
                );
              })
            )}
          </ChatMessageList>
        </ChatContainer>
      </MainContainer>
      {!scroll.following && <button className="astra-chat-latest" type="button" onClick={scroll.jumpToLatest}
        aria-label={scroll.hasNewContent ? '有新内容，回到最新消息' : '回到最新消息'}>
        <FiArrowDown aria-hidden="true" /><span>{scroll.hasNewContent ? '有新内容 · 回到最新' : '回到最新'}</span>
      </button>}
    </Box>
  );
}

export default ChatHistoryPanel;
