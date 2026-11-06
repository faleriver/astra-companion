import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
const require = createRequire(import.meta.url);
function load(file, dependencies = {}, globals = {}) {
  const exports={};
  const code=ts.transpileModule(readFileSync(new URL(file,import.meta.url),'utf8'),{
    fileName:file,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX},
  }).outputText;
  vm.runInNewContext(code,{exports,Intl,require(name){
    if(name in dependencies)return dependencies[name];
    if(['react','react/jsx-runtime','react-icons/fi'].includes(name))return require(name);
    throw new Error('Unexpected dependency: '+name);
  },...globals});return exports;
}
const format=load('../src/renderer/src/utils/chat-format.ts');
const history=load('../src/renderer/src/utils/conversation-history.ts',{'./chat-format':format});
const plain=value=>JSON.parse(JSON.stringify(value));

test('composer mode switches in place and respects history, recording and generation gates', () => {
  const { GenerationSession } = load('../src/renderer/src/utils/generation-session.ts');
  const generation = new GenerationSession();
  generation.confirmHistory('mode-fixture');
  let blocked = false, micOn = false;
  const { default: Footer } = load('../src/renderer/src/components/footer/footer.tsx', {
    react: { ...React, useEffect() {}, useRef: () => ({ current: null }), useState: value => [value, () => {}],
      useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot() },
    '@chakra-ui/react': { Box: 'div', Textarea: 'textarea' },
    '@/components/ui/toaster': { toaster: { create() { assert.fail('Unexpected mode error'); } } },
    '@/utils/voice-output': { voiceOutputEnabled: () => false },
    'react-i18next': {}, './footer-styles': { footerStyles: { footer: { container: () => ({}) } } },
    './ai-state-indicator': { default: () => null },
    '@/hooks/footer/use-footer': { useFooter: () => ({ inputValue: '', micOn }) },
    '@/hooks/utils/use-generation-session': { useGenerationSession: generation.getSnapshot },
    '@/utils/generation-session': { generationSession: generation },
    './memory-references': { default: () => null }, './session-controls': { default: () => null },
    '@/hooks/utils/use-session-memory': { useSessionMemory: () => ({}), useCompanionStatus: () => ({}) },
    '@/utils/history-navigation': { historyNavigation: { getSnapshot: () => ({ blocked }) } },
    '@/context/websocket-context': { useWebSocket: () => ({ wsState: 'OPEN' }) }, './composer.css': {},
  }, { window: {} });
  const findModeGroup = node => {
    if (!React.isValidElement(node)) return;
    if (node.props['aria-label'] === '当前对话的生成模式') return node;
    return React.Children.toArray(node.props.children).map(findModeGroup).find(Boolean);
  };
  const modes = () => Array.from(findModeGroup(Footer({})).props.children[1].props.children, button => button.props);
  const selected = () => modes().find(button => button['aria-pressed']).children;
  assert.doesNotMatch(renderToStaticMarkup(findModeGroup(Footer({}))), /<select\b/);
  assert.equal(selected(), '普通');
  assert.deepEqual(modes().map(button => button.disabled), [false, true]);
  generation.setFeatures({ enabled: true, thinking_enabled: true });
  modes()[1].onClick();
  assert.equal(selected(), '深入');
  assert.equal(generation.begin('mode-fixture-request').mode, 'deep');
  assert.ok(modes().every(button => button.disabled));
  generation.receiveState({ request_id: 'mode-fixture-request', mode: 'deep', state: 'completed' });
  blocked = true;
  assert.ok(modes().every(button => button.disabled));
  blocked = false;
  micOn = true;
  assert.ok(modes().every(button => button.disabled));
  micOn = false;
  modes()[0].onClick();
  assert.equal(selected(), '普通');
});

test('the caption is available only in a collapsed pet and preserves a polite live region while idle',()=>{
  const subtitle = { subtitleText: '正在准备回答…', showSubtitle: true };
  const {default:Subtitle}=load('../src/renderer/src/components/canvas/subtitle.tsx',{
    '@/context/subtitle-context':{useSubtitle:()=>subtitle},
  });
  const render=(collapsedPet,active)=>renderToStaticMarkup(React.createElement(Subtitle,{collapsedPet,active}));
  assert.equal(render(false,true),''); // Expanded chat and the ordinary window use the composer status.
  const idle=render(true,false);
  assert.match(idle,/data-visible="false" role="status" aria-atomic="true"/);
  assert.doesNotMatch(idle,/正在准备回答/);
  assert.match(render(true,true),/data-visible="true"[^>]*><p>正在准备回答…<\/p>/);
  subtitle.subtitleText='语音内容 <script>test</script>';
  assert.match(render(true,true),/语音内容 &lt;script&gt;test&lt;\/script&gt;/);
  subtitle.showSubtitle=false;
  assert.doesNotMatch(render(true,true),/语音内容|data-visible="true"/);
});

test('search results escape source text, hide browser actions on Web and preserve provider error details',()=>{
  const {default:Results,searchReceiptError}=load('../src/renderer/src/components/search/web-search-results.tsx',{
    '../conversation/copy-button':{default:()=>null},'./web-search.css':{},
  },{window:{},URL});
  const html=renderToStaticMarkup(React.createElement(Results,{
    data:{provider:'DuckDuckGo',query:'Go',results:[
      {title:'<img src=x>',url:'https://go.dev/doc/',snippet:'<script>snippet</script>'},
    ]},
  }));
  assert.match(html,/&lt;img src=x&gt;/);
  assert.match(html,/&lt;script&gt;snippet&lt;\/script&gt;/);
  assert.doesNotMatch(html,/<img|<script|<a href|在浏览器打开/);
  assert.match(html,/桌面版中打开来源/);
  assert.match(searchReceiptError('Error: {"error_code":"WEB_SEARCH_BLOCKED"}'),/暂时拦截/);
  assert.match(searchReceiptError('WEB_SEARCH_TIMEOUT'),/响应超时/);
});

test('fenced code keeps its exact body and language without interpreting HTML or image URLs',()=>{
  const body='if (x < y) {\n  return "😊";\n}\n';
  const blocks=plain(format.chatBlocks('说明\n\n```go\n'+body+'```\n完成'));
  assert.deepEqual(blocks,[{kind:'text',text:'说明\n\n'},{kind:'code',code:body,language:'go'},{kind:'text',text:'完成'}]);
});
test('streaming unfinished blocks and longer matching fences preserve nested fence literals',()=>{
  assert.deepEqual(plain(format.chatBlocks('```java\nreturn 1;')),[{kind:'code',code:'return 1;',language:'java'}]);
  const nested=plain(format.chatBlocks('````txt\r\n```literal\r\n````\r\n'));
  assert.equal(nested[0].code,'```literal\r\n');assert.equal(nested[0].language,'txt');
  assert.equal(format.chatBlocks('```<script>\nx\n```')[0].language,'');
});
test('inline code and emphasis remain literal text values with escaped/unpaired delimiters intact',()=>{
  assert.deepEqual(plain(format.inlineParts('看 `a < b` 和 **你好😊**。')),[{kind:'text',text:'看 '},{kind:'code',text:'a < b'},{kind:'text',text:' 和 '},{kind:'strong',text:'你好😊'},{kind:'text',text:'。'}]);
  assert.deepEqual(plain(format.inlineParts('\\`literal\\` and `unfinished')),[{kind:'text',text:'\\`literal\\` and `unfinished'}]);
  assert.equal(format.chatBlocks('`'.repeat(12000)+'\nvalue\n')[0].code,'value\n');
});
test('actual prose/code rendering escapes HTML and never loads markdown images or links',()=>{
  const emoji=load('../src/renderer/src/utils/emoji-text.ts');
  const CopyButton=({text})=>React.createElement('button',{'aria-label':'复制代码','data-copy-body':text},'复制');
  const {default:ChatText}=load('../src/renderer/src/components/sidebar/chat-text.tsx',{
    '@/utils/emoji-text':emoji,'@/utils/chat-format':format,'../conversation/copy-button':{default:CopyButton},'./chat-text.css':{},
  });
  const html=renderToStaticMarkup(React.createElement(ChatText,{text:'**你好😊**\n\n<img src=x onerror=alert(1)> ![x](https://example.invalid/x.png)\n\n```html\n<script>alert(1)</script>\n```'}));
  assert.ok(html.includes('astra-emoji'));assert.ok(html.includes('<strong>'));assert.ok(html.includes('conversation-code-header'));
  assert.ok(html.includes('&lt;img'));assert.ok(html.includes('&lt;script&gt;'));assert.ok(!html.includes('<script>'));assert.ok(!html.includes('<img'));assert.ok(!html.includes('href='));
});
test('headings and consecutive flat lists keep hierarchy, inline values and explicit ordered numbers',()=>{
  assert.deepEqual(plain(format.proseBlocks('### 方案 😊\n- 使用 `Go`\n- **保留**接口\n\n3. 检查\n7) 完成\n说明')),[
    {kind:'heading',level:3,text:'方案 😊'},
    {kind:'list',ordered:false,items:[{text:'使用 `Go`'},{text:'**保留**接口'}]},
    {kind:'list',ordered:true,start:3,items:[{text:'检查',value:3},{text:'完成',value:7}]},
    {kind:'paragraph',text:'说明'},
  ]);
  assert.deepEqual(plain(format.proseBlocks('#tag\n-1\n1.5\n\\# literal')),[{kind:'paragraph',text:'#tag\n-1\n1.5\n\\# literal'}]);
});
test('heading/list content stays escaped and formatting never leaks into fenced source code',()=>{
  const emoji=load('../src/renderer/src/utils/emoji-text.ts');
  const {default:ChatText}=load('../src/renderer/src/components/sidebar/chat-text.tsx',{
    '@/utils/emoji-text':emoji,'@/utils/chat-format':format,'../conversation/copy-button':{default:()=>null},'./chat-text.css':{},
  });
  const html=renderToStaticMarkup(React.createElement(ChatText,{text:'### <img src=x> 😊\n- [link](javascript:alert(1))\n- `safe < x`\n\n```txt\n# literal\n- not a list\n```'}));
  assert.ok(html.includes('<h5>'));assert.ok(html.includes('<ul>'));assert.equal((html.match(/<li/g)||[]).length,2);
  assert.ok(html.includes('&lt;img src=x&gt;'));assert.ok(!html.includes('<img'));assert.ok(!html.includes('href='));
  assert.ok(html.includes('# literal\n- not a list\n</code>'));assert.ok(html.includes('astra-emoji'));
});
test('history grouping uses actual dates, removes duplicate IDs and labels unknown dates honestly',()=>{
  const now=new Date(2026,10,5,12);
  const entries=[
    {uid:'today',timestamp:new Date(2026,10,5,10).toISOString(),latest_message:{content:' Hello   World ',timestamp:'bad-date'}},
    {uid:'old',timestamp:new Date(2026,8,1).toISOString(),latest_message:null},
    {uid:'yesterday',timestamp:new Date(2026,10,4,23).toISOString(),latest_message:null},
    {uid:'bad',timestamp:'bad-date',latest_message:null},{uid:'today',timestamp:null,latest_message:null},
  ];
  const rows=plain(history.conversationRows(entries,null,undefined,now));
  assert.equal(rows.length,4);assert.equal(rows[0].uid,'today');assert.equal(rows[0].title,'Hello World');
  assert.equal(rows[1].group,'昨天');assert.equal(rows[2].group,'更早');assert.equal(rows[3].group,'其他日期');
  assert.deepEqual(plain(history.messageTime('invalid')),{label:'时间未提供',full:''});
});
test('search uses loaded summary only and current message overlay without changing saved histories',()=>{
  const entries=[{uid:'active',timestamp:null,latest_message:{content:'old title',timestamp:null}}];
  const rows=history.conversationRows(entries,'active',{content:'Java 示例 😊',timestamp:new Date().toISOString()});
  assert.equal(history.filterConversations(rows,' java ')[0].title,'Java 示例 😊');
  assert.equal(history.filterConversations(rows,'Go').length,0);assert.equal(entries[0].latest_message.content,'old title');
});
test('history preview removes display markup while raw summary search and original code/content remain intact',()=>{
  const content='### Java 基础示例\n* **定义**类结构\n3. 调用 `main`\n\n```java\nSystem.out.println("**literal**");\n```';
  const entry={uid:'fixture',timestamp:null,latest_message:{content,timestamp:null}};
  const row=history.conversationRows([entry],null,undefined)[0];
  assert.equal(row.preview,'Java 基础示例 定义类结构 调用 main System.out.println("**literal**");');
  assert.equal(row.title,row.preview.slice(0,72));assert.ok(!row.preview.includes('```'));
  assert.equal(history.filterConversations([row],'```java').length,1);
  assert.equal(history.filterConversations([row],'定义类结构').length,1);
  assert.equal(entry.latest_message.content,content);
});
function actions({online=true,accepted=true,sent=true,throws=false}={}){
  const calls=[];
  const navigation={beginNew(){calls.push('begin-new');return accepted;},beginLoad(uid){calls.push(['begin-load',uid]);return accepted;},getSnapshot:()=>({navigationId:'fixture-nonce'}),failed:code=>calls.push(['failed',code])};
  const transport={getCurrentState:()=>online?'OPEN':'CLOSED',sendMessage:value=>{calls.push(['send',plain(value)]);return sent;}};
  const api=load('../src/renderer/src/utils/conversation-actions.ts',{'./history-navigation':{historyNavigation:navigation},'@/services/websocket-service':{wsService:transport}});
  const interrupt=(...args)=>{calls.push(['interrupt',...args]);if(throws)throw new Error('fixture');};
  return {calls,api,interrupt};
}
test('history load stops the old turn and sends the exact controlled UID and navigation nonce',()=>{
  const h=actions();assert.equal(h.api.loadConversation('history-1',h.interrupt),true);
  assert.deepEqual(h.calls,[['begin-load','history-1'],['interrupt',true,false],['send',{type:'fetch-and-set-history',history_uid:'history-1',navigation_id:'fixture-nonce'}]]);
});
test('new conversation shares the same authoritative navigation path and never opts into host-command cancellation',()=>{
  const h=actions();assert.equal(h.api.startNewConversation(h.interrupt),true);
  assert.deepEqual(h.calls,['begin-new',['interrupt',true,false],['send',{type:'create-new-history',navigation_id:'fixture-nonce'}]]);
});
test('offline or already pending navigation never interrupts or sends, while failures remain unconfirmed',()=>{
  const offline=actions({online:false});assert.equal(offline.api.startNewConversation(offline.interrupt),false);assert.deepEqual(offline.calls,[['failed','BACKEND_OFFLINE']]);
  const pending=actions({accepted:false});assert.equal(pending.api.startNewConversation(pending.interrupt),false);assert.deepEqual(pending.calls,['begin-new']);
  const failed=actions({sent:false});assert.equal(failed.api.loadConversation('id',failed.interrupt),false);assert.deepEqual(failed.calls.at(-1),['failed','BACKEND_OFFLINE']);
  const interrupted=actions({throws:true});assert.equal(interrupted.api.startNewConversation(interrupted.interrupt),false);assert.equal(interrupted.calls.some(call=>Array.isArray(call)&&call[0]==='send'),false);
});
