"""Explicit authenticated WS preference checks; never enables user memory."""
import argparse,asyncio,http.client,json,os,socket,time
from pathlib import Path
from uuid import uuid4
from websockets.asyncio.client import connect
ROOT=Path(__file__).resolve().parents[1]
RUNTIME=Path(os.environ.get('XDG_RUNTIME_DIR',f'/run/user/{os.getuid()}'))/'astra-companion'
class UnixHTTP(http.client.HTTPConnection):
 def connect(self):self.sock=socket.socket(socket.AF_UNIX,socket.SOCK_STREAM);self.sock.settimeout(5);self.sock.connect(str(RUNTIME/'core.sock'))
def core():
 c=UnixHTTP('localhost')
 try:
  c.request('GET','/api/state',headers={'Authorization':'Bearer '+(RUNTIME/'ui.token').read_text().strip()});r=c.getresponse();v=json.loads(r.read());assert r.status==200 and v['ok'];return v['data']
 finally:c.close()
async def event(ws,kind,where=lambda e:True):
 end=time.monotonic()+12
 while time.monotonic()<end:
  e=json.loads(await asyncio.wait_for(ws.recv(),max(.1,end-time.monotonic())))
  if e.get('type')==kind and where(e):return e
 raise AssertionError('EVENT_NOT_RECEIVED:'+kind)
async def opened():
 ws=await connect('ws://127.0.0.1:12393/client-ws',additional_headers={'Authorization':'Bearer '+(RUNTIME/'backend.token').read_text().strip()},origin='http://astra.localhost',max_size=8*1024*1024)
 first=await event(ws,'session-memory-settings');return ws,first
async def run():
 before=core();records=[];ws,initial=await opened();other=None;history=None
 try:
  assert initial['use_memory'] is True and initial['allow_proposals'] is True
  records.append({'case':'initial_ack_authoritative_session','passed':True,'ack':initial})
  await ws.send(json.dumps({'type':'session-memory-settings','use_memory':False,'allow_proposals':False}))
  off=await event(ws,'session-memory-settings');assert not off['use_memory'] and not off['allow_proposals'] and off['session_id']==initial['session_id'] and off['revision']==1
  records.append({'case':'both_choices_really_acknowledged','passed':True,'ack':off})
  request=uuid4().hex
  await ws.send(json.dumps({'type':'remember-input','request_id':request,'selected_message_id':'not-a-real-selected-message'}))
  denied=await event(ws,'generation-state',lambda e:e.get('request_id')==request and e.get('state')=='error')
  assert denied['reason_code']=='SESSION_MEMORY_PROPOSALS_DISABLED'
  records.append({'case':'disabled_candidates_rejected_before_source_creation','passed':True,'reason_code':denied['reason_code']})
  await ws.send(json.dumps({'type':'session-memory-settings','use_memory':'false','allow_proposals':False}))
  invalid=await event(ws,'session-memory-settings-error');assert invalid['error_code']=='INVALID_SESSION_MEMORY_SETTINGS'
  records.append({'case':'strict_boolean_metadata_rejected','passed':True,'error_code':invalid['error_code']})
  other,other_initial=await opened();assert other_initial['use_memory'] and other_initial['allow_proposals'] and other_initial['session_id']!=initial['session_id']
  records.append({'case':'other_connection_policy_unchanged','passed':True,'ack':other_initial})
  await ws.send(json.dumps({'type':'create-new-history'}))
  reset=await event(ws,'session-memory-settings');assert reset['session_id']!=initial['session_id'] and reset['use_memory'] and reset['allow_proposals'] and reset['revision']==0
  created=await event(ws,'new-history-created');history=created['history_uid']
  records.append({'case':'explicit_new_chat_defaults_acknowledged','passed':True,'ack':reset})
  # Remove only this test's newly created empty history, never an existing chat.
  await ws.send(json.dumps({'type':'delete-history','history_uid':history}));removed=await event(ws,'history-deleted');assert removed.get('success') is True;history=None
  after=core();unchanged=before['settings']==after['settings'] and len(before['memories'])==len(after['memories']) and len(before['memory_proposals'])==len(after['memory_proposals'])
  assert unchanged
  records.append({'case':'production_settings_and_memory_counts_preserved','passed':True,'settings':after['settings'],'memories':len(after['memories']),'proposals':len(after['memory_proposals']),'approval_mode':after['host_access']['approval_mode']})
  result={'passed':True,'scope':'Authenticated real backend WS and Core state; synthetic client preferences only. No user memory enabled/created, no model inference, no command approval; the empty test history was removed.','records':records}
  (ROOT/'tests/product_memory_live_results.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n');print(json.dumps({'passed':True,'cases':len(records)},ensure_ascii=False),flush=True)
 finally:
  if history:
   try:await ws.send(json.dumps({'type':'delete-history','history_uid':history}))
   except Exception:pass
  if other:await other.close()
  await ws.close()
if __name__=='__main__':
 parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--run',action='store_true');args=parser.parse_args()
 if args.run:asyncio.run(run())
 else:print('Read-only plan; --run creates synthetic WS preferences and an empty disposable chat, never enables memory or runs tools.')
