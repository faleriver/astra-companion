import { splitDisplayText } from '@/utils/emoji-text';
import { chatBlocks, inlineParts, proseBlocks } from '@/utils/chat-format';
import CopyButton from '../conversation/copy-button';
import './chat-text.css';

function EmojiText({ text }: { text: string }): JSX.Element {
  return <>{splitDisplayText(text).map((part, index) => part.emoji
    ? <span className="astra-emoji" key={index}>{part.text}</span>
    : part.text)}</>;
}

function InlineText({ text }: { text: string }): JSX.Element {
  return <>{inlineParts(text).map((part, index) => part.kind === 'code'
    ? <code key={index}><EmojiText text={part.text} /></code>
    : part.kind === 'strong' ? <strong key={index}><EmojiText text={part.text} /></strong>
      : <EmojiText key={index} text={part.text} />)}</>;
}

function ProseText({ text }: { text: string }): JSX.Element {
  return <div className="conversation-prose">{proseBlocks(text).map((part, index) => {
    if (part.kind === 'paragraph') return <p key={index}><InlineText text={part.text} /></p>;
    if (part.kind === 'heading') {
      const Heading = part.level === 1 ? 'h3' : part.level === 2 ? 'h4' : part.level === 3 ? 'h5' : 'h6';
      return <Heading key={index}><InlineText text={part.text} /></Heading>;
    }
    const items = part.items.map((item, itemIndex) => <li key={itemIndex} value={item.value}><InlineText text={item.text} /></li>);
    return part.ordered ? <ol key={index} start={part.start}>{items}</ol> : <ul key={index}>{items}</ul>;
  })}</div>;
}

export default function ChatText({ text }: { text: string }): JSX.Element {
  return <div className="astra-chat-text">{chatBlocks(text).map((block, index) => block.kind === 'code'
    ? <div className="conversation-code" key={index}>
      <div className="conversation-code-header"><span>{block.language || '代码'}</span><CopyButton text={block.code} label="复制代码" /></div>
      <pre tabIndex={0} aria-label={`${block.language || ''}代码`}><code>{block.code}</code></pre>
    </div>
    : <ProseText key={index} text={block.text} />)}</div>;
}
