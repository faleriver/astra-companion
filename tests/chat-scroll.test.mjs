import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(file, dependencies = {}, globals = {}) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(code, { exports, require(name) {
    assert.ok(name in dependencies, `Unexpected dependency: ${name}`); return dependencies[name];
  }, ...globals });
  return exports;
}
const scroll = load('../src/renderer/src/utils/chat-scroll.ts');
const metric = (scrollTop = 0, scrollHeight = 1000, clientHeight = 300) => ({scrollTop,scrollHeight,clientHeight});
const plain = value => JSON.parse(JSON.stringify(value));

test('a confirmed conversation starts at the latest content and follows within the 72px reading boundary', () => {
  const state = new scroll.ChatScrollController();
  assert.deepEqual(plain(state.contentUpdated(metric(), 'chat-a', false)), {kind:'latest',top:700});
  state.userScrolled(metric(628));assert.equal(state.getSnapshot().following,true);
  state.userScrolled(metric(627));assert.equal(state.getSnapshot().following,false);
});
test('streamed growth preserves the exact reading top instead of maintaining distance from the bottom', () => {
  const state = new scroll.ChatScrollController();state.contentUpdated(metric(), 'chat-a', false);
  state.userScrolled(metric(200));
  assert.deepEqual(plain(state.contentUpdated(metric(400,1200), 'chat-a', true)), {kind:'preserve',top:200});
  assert.deepEqual(plain(state.getSnapshot()),{following:false,hasNewContent:true});
  const previous=state.getSnapshot();state.contentUpdated(metric(500,1300), 'chat-a', true);
  assert.equal(state.getSnapshot(),previous);
});
test('return to latest clears the new-content cue and resumes following subsequent chunks', () => {
  const state = new scroll.ChatScrollController();state.contentUpdated(metric(), 'chat-a', false);
  state.userScrolled(metric(100));state.contentUpdated(metric(300,1200), 'chat-a', true);
  assert.deepEqual(plain(state.latest(metric(100,1200))),{kind:'latest',top:900});
  assert.deepEqual(plain(state.getSnapshot()),{following:true,hasNewContent:false});
  assert.deepEqual(plain(state.contentUpdated(metric(900,1400),'chat-a',true)),{kind:'latest',top:1100});
});
test('hidden content does not erase a reading position; a confirmed different UID resets even while hidden', () => {
  const state = new scroll.ChatScrollController();state.contentUpdated(metric(),'chat-a',false);state.userScrolled(metric(180));
  assert.equal(state.contentUpdated(metric(0,0,0),'chat-a',true).kind,'none');
  assert.equal(state.getSnapshot().following,false);assert.equal(state.getSnapshot().hasNewContent,true);
  assert.equal(state.contentUpdated(metric(0,1200),'chat-a',false).top,180);
  state.contentUpdated(metric(0,0,0),'chat-b',true);assert.equal(state.getSnapshot().following,true);
  assert.deepEqual(plain(state.contentUpdated(metric(0,1200),'chat-b',false)),{kind:'latest',top:900});
});
test('invalid geometry is ignored, while shortened content that now fits resumes at its real end', () => {
  const state = new scroll.ChatScrollController();state.contentUpdated(metric(),'chat-a',false);state.userScrolled(metric(500));
  const before=state.getSnapshot();state.userScrolled(metric(NaN));assert.equal(state.getSnapshot(),before);
  assert.equal(state.contentUpdated(metric(0,0,0),'chat-a',false).kind,'none');
  assert.deepEqual(plain(state.contentUpdated(metric(0,250,300),'chat-a',true)),{kind:'latest',top:0});
  assert.equal(state.getSnapshot().following,true);
});

function harness() {
  const slots=[], effects=[], wrapperEvents=new Map(), windowEvents=new Map(), documentEvents=new Map(), raf=new Map();
  const calls={api:[],focus:0,setState:0};let cursor=0,dirty=false,output,clock=0,frame=0;
  let messages=[{id:'one',content:'initial'}],uid='chat-a',top=0;
  const same=(a,b)=>a&&b&&a.length===b.length&&a.every((value,index)=>Object.is(value,b[index]));
  const react={
    useRef(initial){const index=cursor++;if(!(index in slots))slots[index]={current:initial};return slots[index];},
    useState(initial){const index=cursor++;if(!(index in slots))slots[index]=initial;
      return [slots[index],value=>{calls.setState++;const next=typeof value==='function'?value(slots[index]):value;if(!Object.is(next,slots[index])){slots[index]=next;dirty=true;}}];},
    useCallback(callback,deps){const index=cursor++;if(!slots[index]||!same(slots[index].deps,deps))slots[index]={callback,deps};return slots[index].callback;},
    useLayoutEffect(callback,deps){const index=cursor++;if(!effects[index]||!same(effects[index].deps,deps))effects[index]={callback,deps,cleanup:effects[index]?.cleanup,pending:true};},
  };
  const add=(map,name,fn)=>{if(!map.has(name))map.set(name,new Set());map.get(name).add(fn);};
  const remove=(map,name,fn)=>map.get(name)?.delete(fn);
  const emit=(map,name,event={})=>{for(const listener of map.get(name)||[])listener(event);};
  const tail={};const attributes=new Map();
  const wrapper={scrollHeight:1000,clientHeight:300,tabIndex:-1,
    get scrollTop(){return top;},set scrollTop(value){top=Math.max(0,Math.min(value,this.scrollHeight-this.clientHeight));},
    addEventListener:(name,fn)=>add(wrapperEvents,name,fn),removeEventListener:(name,fn)=>remove(wrapperEvents,name,fn),
    querySelector:()=>tail,getAttribute:name=>attributes.get(name)??null,removeAttribute:name=>attributes.delete(name),
    focus(options){assert.equal(options.preventScroll,true);calls.focus++;},
  };
  const root={querySelector(selector){assert.equal(selector,'.cs-message-list__scroll-wrapper');return wrapper;}};
  const document={visibilityState:'visible',addEventListener:(name,fn)=>{assert.equal(name,'visibilitychange');add(documentEvents,name,fn);},removeEventListener:(name,fn)=>remove(documentEvents,name,fn)};
  const window={addEventListener:(name,fn)=>{assert.equal(name,'resize');add(windowEvents,name,fn);},removeEventListener:(name,fn)=>remove(windowEvents,name,fn)};
  const observers=[];
  class ResizeObserver {constructor(callback){this.callback=callback;this.disconnected=false;observers.push(this);}observe(){}unobserve(){}disconnect(){this.disconnected=true;}}
  const {useChatScroll}=load('../src/renderer/src/hooks/sidebar/use-chat-scroll.ts',{react,'@/utils/chat-scroll':scroll},{
    document,window,ResizeObserver,performance:{now:()=>clock},
    requestAnimationFrame(callback){raf.set(++frame,callback);return frame;},cancelAnimationFrame:id=>raf.delete(id),
  });
  const api={scrollToBottom(behavior){calls.api.push(behavior);wrapper.scrollTop=wrapper.scrollHeight-wrapper.clientHeight;}};
  const render=(beforeLayout)=>{
    for(let count=0;count<10;count++){
      dirty=false;cursor=0;output=useChatScroll(messages,uid);output.rootRef.current=root;output.messageListRef.current=api;
      if(beforeLayout){beforeLayout();beforeLayout=null;}
      for(const effect of effects)if(effect?.pending){effect.pending=false;effect.cleanup?.();effect.cleanup=effect.callback();}
      if(!dirty)return output;
    }
    throw new Error('HOOK_RENDER_LOOP');
  };
  render();
  return {calls,wrapper,document,get current(){return output;},
    update(nextMessages=messages,nextUid=uid,beforeLayout){messages=nextMessages;uid=nextUid;return render(beforeLayout);},
    userScroll(value){emit(wrapperEvents,'wheel');wrapper.scrollTop=value;emit(wrapperEvents,'scroll');render();},
    programScroll(value){wrapper.scrollTop=value;emit(wrapperEvents,'scroll');render();},
    key(event){emit(wrapperEvents,'keydown',{altKey:false,ctrlKey:false,metaKey:false,target:{closest:()=>null},...event});},
    scroll(value){wrapper.scrollTop=value;emit(wrapperEvents,'scroll');render();},
    resize(){emit(windowEvents,'resize');},
    visible(value){document.visibilityState=value;emit(documentEvents,'visibilitychange');},
    flushFrames(){const frames=[...raf.values()];raf.clear();for(const callback of frames)callback();render();},
    advance(milliseconds){clock+=milliseconds;},
    unmount(){for(const effect of effects)effect?.cleanup?.();assert.equal([...wrapperEvents.values()].reduce((n,set)=>n+set.size,0),0);assert.equal([...windowEvents.values()].reduce((n,set)=>n+set.size,0),0);assert.ok(observers.every(observer=>observer.disconnected));},
  };
}

test('the actual hook preserves a user reading position against Chatscope streaming adjustments and ignores its own scroll events', () => {
  const h=harness();assert.equal(h.wrapper.scrollTop,700);assert.deepEqual(h.calls.api,['auto']);
  h.userScroll(200);assert.equal(h.current.following,false);
  h.wrapper.scrollHeight=1200;
  h.update([{id:'one',content:'stream grows'}],'chat-a',()=>{h.wrapper.scrollTop=400;});
  assert.equal(h.wrapper.scrollTop,200);assert.equal(h.current.following,false);assert.equal(h.current.hasNewContent,true);
  const writes=h.calls.setState;h.programScroll(200);assert.equal(h.calls.setState,writes);assert.equal(h.current.following,false);
  h.unmount();
});
test('the actual hook follows near-bottom reading and the explicit latest action uses the library public API', () => {
  const h=harness();h.userScroll(650);assert.equal(h.current.following,true);
  h.wrapper.scrollHeight=1200;h.update([{id:'one',content:'more'}]);assert.equal(h.wrapper.scrollTop,900);
  h.userScroll(200);h.wrapper.scrollHeight=1400;h.update([{id:'one',content:'even more'}]);
  assert.equal(h.current.hasNewContent,true);h.current.jumpToLatest();h.update();
  assert.equal(h.wrapper.scrollTop,1100);assert.equal(h.current.following,true);assert.equal(h.current.hasNewContent,false);
  assert.equal(h.calls.api.at(-1),'auto');assert.equal(h.calls.focus,1);h.unmount();
});
test('resize and hidden/reopen programmatic movement cannot silently change user follow intent', () => {
  const h=harness();h.userScroll(200);h.wrapper.scrollHeight=1300;
  h.resize();h.programScroll(1000);assert.equal(h.current.following,false);h.flushFrames();assert.equal(h.wrapper.scrollTop,200);
  h.visible('hidden');h.wrapper.clientHeight=0;h.programScroll(0);h.flushFrames();assert.equal(h.current.following,false);
  h.update([{id:'one',content:'changed while hidden'}]);assert.equal(h.current.hasNewContent,true);
  h.wrapper.clientHeight=300;h.visible('visible');h.flushFrames();assert.equal(h.wrapper.scrollTop,200);assert.equal(h.current.following,false);
  h.update([{id:'other',content:'loaded history'}],'chat-b');assert.equal(h.wrapper.scrollTop,1000);assert.equal(h.current.following,true);
  h.unmount();
});
test('only owned viewport gestures change follow intent, and repeated scroll events do not schedule redundant React state', () => {
  const h=harness();const baseline=h.calls.setState;h.programScroll(100);assert.equal(h.current.following,true);assert.equal(h.wrapper.scrollTop,700);assert.equal(h.calls.setState,baseline);
  h.key({key:'PageUp'});h.scroll(150);assert.equal(h.current.following,false);
  const detached=h.calls.setState;for(let index=0;index<20;index++)h.scroll(150+index);
  assert.equal(h.calls.setState,detached);h.advance(1300);h.programScroll(700);assert.equal(h.current.following,false);assert.equal(h.wrapper.scrollTop,169);
  h.unmount();
});
