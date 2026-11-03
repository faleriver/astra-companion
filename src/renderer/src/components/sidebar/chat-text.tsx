import { splitDisplayText } from '@/utils/emoji-text';
import './chat-text.css';

export default function ChatText({ text }: { text: string }): JSX.Element {
  return <div className="astra-chat-text">{splitDisplayText(text).map((part, index) => part.emoji
    ? <span className="astra-emoji" key={index}>{part.text}</span>
    : part.text)}</div>;
}
