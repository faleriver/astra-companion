import { FiStar, FiBookOpen, FiCode, FiCheckSquare, FiArrowUpRight } from 'react-icons/fi';
import './chat-welcome.css';
const starters=[
  {title:'解释一个知识点',detail:'从例子开始，把原理讲清楚',text:'请用一个具体例子，解释一个我想了解的概念：',icon:FiBookOpen},
  {title:'一起看代码',detail:'理清逻辑，找出值得注意的地方',text:'请帮我分析下面这段代码的逻辑和潜在问题：\n',icon:FiCode},
  {title:'整理今天的计划',detail:'把想法变成可以开始的小步骤',text:'我想整理今天的计划，请先问我有哪些事需要完成。',icon:FiCheckSquare},
];
export default function ChatWelcome():JSX.Element{return <div className="chat-welcome">
  <span className="chat-welcome-symbol" aria-hidden="true"><FiStar/></span>
  <span className="chat-welcome-eyebrow">和 ASTRA 一起</span>
  <h1>今天想一起做点什么？</h1><p>一个问题、一段代码，或一点想法，都可以从这里开始。</p>
  <div className="chat-starters">{starters.map(item=><button key={item.title} onClick={()=>window.dispatchEvent(new CustomEvent('astra-compose-text',{detail:{text:item.text}}))} title="填入输入框，发送前可以修改"><item.icon aria-hidden="true"/><strong>{item.title}</strong><small>{item.detail}</small><FiArrowUpRight className="starter-arrow" aria-hidden="true"/></button>)}</div>
  <div className="chat-welcome-footnote"><span>在本机聊天，按你的节奏使用记忆与工具。</span><button onClick={()=>window.dispatchEvent(new Event('astra-open-help'))}>使用帮助 <FiArrowUpRight/></button></div>
</div>;}
