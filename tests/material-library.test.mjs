import assert from 'node:assert/strict';
import test from 'node:test';
import{createHash}from'node:crypto';
import {mkdtemp, mkdir,writeFile,readFile,symlink,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import{join}from'node:path';
import{spawnSync}from'node:child_process';
import{stripTypeScriptTypes}from'node:module';
const source=stripTypeScriptTypes(await readFile(new URL('../src/main/material-library.ts',import.meta.url),'utf8'));
const{createMaterialLibrary}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==','base64');
const entry=(id,relativePath,details={})=>({id,relativePath,root:'drive',group:'test',label:relativePath,kind:'image',size:png.length,...details});
async function fixture(t,entries){
 const folder=await mkdtemp(join(tmpdir(),'astra-material-'));t.after(()=>rm(folder,{recursive:true,force:true}));
 const roots={drive:join(folder,'drive'),project:join(folder,'project'),pictures:join(folder,'pictures')};for(const path of Object.values(roots))await mkdir(path);
 const index=join(folder,'index.json');await writeFile(index,JSON.stringify({version:2,entries}));
 const revealed=[];let target;
 const api=createMaterialLibrary({indexPath:index,roots,reveal:path=>revealed.push(path),selectExportPath:async()=>target});
 return{folder,roots,index,api,revealed,setTarget:path=>target=path};
}
test('listing is lazy, content hashes collapse duplicates, every alias remains searchable and browsable',async t=>{
 const hash='a'.repeat(64),rows=[entry('one','not-opened.png',{sha256:hash,featured:true}),entry('two','old-copy.png',{sha256:hash}),entry('zip','a.zip',{kind:'archive'}),entry('member','a.zip',{member:'inside.png',sha256:hash}),entry('other','b.png',{sha256:'b'.repeat(64)})];
 const f=await fixture(t,rows);const first=await f.api.list({limit:2});assert.equal(first.totalCatalog,5);assert.equal(first.totalUnique,3);assert.equal(first.entries.length,2);assert.equal(first.entries[0].duplicateCount,3);assert.equal(first.entries[0].sourceLocation,'drive:not-opened.png');
 assert.equal((await f.api.list({query:'old-copy'})).entries[0].id,'two');
 assert.equal((await f.api.list({duplicateOf:'one'})).total,3);
 assert.equal((await f.api.list({archiveId:'zip'})).entries[0].id,'member');
 assert.equal((await f.api.list({offset:500})).entries.length,0);
 assert.equal((await f.api.list({limit:500})).limit,120);
 await assert.rejects(f.api.list({duplicateOf:'missing'}),/MATERIAL_NOT_AVAILABLE/);
 // No material file exists: list must not open/decode them.
});
test('only allowlisted directories and canonical relative paths become source entries',async t=>{
 const f=await fixture(t,[entry('good','astra/source.png',{root:'pictures'}),entry('outside','private.png',{root:'pictures'}),entry('traverse','../source.png'),entry('absolute','/etc/passwd'),entry('backslash','a\\b.png'),entry('badproject','secrets.txt',{root:'project'}),entry('validasset','apps/desktop/src/renderer/src/assets/white-dragon-stance.png',{root:'project'})]);
 assert.deepEqual((await f.api.list()).entries.map(e=>e.id),['good','validasset']);
});
test('realpath plus opened descriptor excludes symlink escape; safe original can be revealed',async t=>{
 const f=await fixture(t,[entry('safe','safe.png'),entry('escape','escape.png')]);await writeFile(join(f.roots.drive,'safe.png'),png);await writeFile(join(f.folder,'private.png'),png);await symlink(join(f.folder,'private.png'),join(f.roots.drive,'escape.png'));
 assert.equal((await f.api.preview('safe')).kind,'image');await f.api.reveal('safe');assert.deepEqual(f.revealed,[join(f.roots.drive,'safe.png')]);
 await assert.rejects(f.api.preview('escape'),/MATERIAL_NOT_AVAILABLE/);await assert.rejects(f.api.reveal('escape'),/MATERIAL_NOT_AVAILABLE/);
});
test('recovered two-pass assets remain bounded to their reviewed directory',async t=>{
 const prefix='Astra_TwoPass_补齐_20261114';
 const f=await fixture(t,[entry('recovered',`${prefix}/README.txt`,{root:'pictures',kind:'text'}),entry('lookalike',`${prefix}-private/note.txt`,{root:'pictures',kind:'text'}),entry('escape',`${prefix}/../../private.txt`,{root:'pictures',kind:'text'}),entry('index','00_READ_FIRST_两轮交付与验收范围.md',{root:'pictures',kind:'text'}),entry('screenshot','截图/private.png',{root:'pictures'})]);
 assert.deepEqual((await f.api.list()).entries.map(e=>e.id),['recovered','index']);
 await mkdir(join(f.roots.pictures,prefix));await writeFile(join(f.roots.pictures,prefix,'README.txt'),'actual recovered source');
 assert.equal((await f.api.preview('recovered')).text,'actual recovered source');
 await rm(join(f.roots.pictures,prefix,'README.txt'));await writeFile(join(f.folder,'private.txt'),'private');await symlink(join(f.folder,'private.txt'),join(f.roots.pictures,prefix,'README.txt'));
 await assert.rejects(f.api.preview('recovered'),/MATERIAL_NOT_AVAILABLE/);
});
test('preview rejects huge decoded images and oversized streams while bounded text is truncated',async t=>{
 const f=await fixture(t,[entry('huge','huge.png'),entry('large','large.png'),entry('text','note.txt',{kind:'text'})]);
 const huge=Buffer.from(png);huge.writeUInt32BE(8192,16);huge.writeUInt32BE(8192,20);await writeFile(join(f.roots.drive,'huge.png'),huge);await writeFile(join(f.roots.drive,'large.png'),Buffer.alloc(25*1024*1024));await writeFile(join(f.roots.drive,'note.txt'),'字'.repeat(100000));
 await assert.rejects(f.api.preview('huge'),/MATERIAL_PREVIEW_UNSUPPORTED/);await assert.rejects(f.api.preview('large'),/MATERIAL_TOO_LARGE/);
 const preview=await f.api.preview('text');assert.equal(preview.actualSha256,undefined);assert.equal(preview.sourceChanged,undefined);assert.equal(preview.kind,'text');assert.equal(preview.truncated,true);assert.ok(preview.text.length<50000);
});
test('ZIP previews and export use exact members; duplicate names and symlink members are refused',async t=>{
 const f=await fixture(t,[entry('safe','a.zip',{member:'safe.txt',kind:'text'}),entry('duplicate','a.zip',{member:'duplicate.txt',kind:'text'}),entry('link','a.zip',{member:'link.txt',kind:'text'}),entry('ziplarge','a.zip',{member:'large.png'})]);
 const made=spawnSync('/usr/bin/python3',['-I','-S','-c',`import zipfile,sys,stat\nwith zipfile.ZipFile(sys.argv[1],'w') as z:\n z.writestr('safe.txt','safe source')\n z.writestr('large.png',b'0'*(25*1024*1024),compress_type=zipfile.ZIP_DEFLATED)\n z.writestr('duplicate.txt','first');z.writestr('duplicate.txt','second')\n i=zipfile.ZipInfo('link.txt');i.create_system=3;i.external_attr=(stat.S_IFLNK|0o777)<<16;z.writestr(i,'/etc/passwd')`,join(f.roots.drive,'a.zip')]);assert.equal(made.status,0);
 assert.equal((await f.api.preview('safe')).text,'safe source');await assert.rejects(f.api.preview('ziplarge'),/MATERIAL_TOO_LARGE/);await assert.rejects(f.api.preview('duplicate'),/MATERIAL_NOT_AVAILABLE/);await assert.rejects(f.api.preview('link'),/MATERIAL_NOT_AVAILABLE/);
 const exported=join(f.folder,'export.txt');f.setTarget(exported);assert.equal(await f.api.exportMember('safe'),true);assert.equal(await readFile(exported,'utf8'),'safe source');
 await writeFile(exported,'original must survive');
 f.setTarget(exported);await assert.rejects(f.api.exportMember('safe'),/MATERIAL_TARGET_EXISTS/);assert.equal(await readFile(exported,'utf8'),'original must survive');
 f.setTarget(undefined);assert.equal(await f.api.exportMember('safe'),false);assert.equal(await readFile(exported,'utf8'),'original must survive');
 f.setTarget(join(f.roots.drive,'a.zip'));await assert.rejects(f.api.exportMember('safe'),/INVALID_PARAMS/);
});
test('candidate metadata cannot register arbitrary runtime actions or unknown coordinates',async t=>{
 const f=await fixture(t,[entry('candidate','pose.png',{action:'heart',runtimeStatus:'linked',status:'static',canvas:[1024,1536]}),entry('palm','palm.png',{action:'palm-explain',runtimeStatus:'linked'}),entry('face','face.png',{expression:'happy',runtimeStatus:'linked',canvas:[-1,Infinity]})]);const p=await f.api.list();assert.equal(p.entries[0].runtimeStatus,'unverified');assert.equal(p.entries[1].runtimeStatus,'linked');assert.equal(p.entries[2].runtimeStatus,'unverified');assert.equal(p.entries[2].canvas,undefined);assert.equal(p.entries[0].coordinateSpace,undefined);
});
test('real frozen catalog is complete, hash-foldable and does not claim 48 runtime expressions',async()=>{
 const index='/home/s/Projects/astra-companion/output/astra-master-v2-20261114/material-library/catalog.json';const data=JSON.parse(await readFile(index,'utf8'));
 const api=createMaterialLibrary({indexPath:index,roots:{drive:'/home/s/图片/Astra_Drive_恢复_20261111',project:'/home/s/Projects/astra-companion',pictures:'/home/s/图片'},reveal(){},async selectExportPath(){}});
 const page=await api.list({featured:true});assert.equal(page.totalCatalog,data.entries.length);assert.equal(page.totalUnique,new Set(data.entries.map(e=>e.sha256)).size);assert.ok(page.totalUnique<page.totalCatalog/2);
 assert.equal(data.entries.filter(e=>e.expression).length,48);assert.equal(data.entries.filter(e=>e.expression&&e.runtimeStatus==='linked').length,0);assert.deepEqual([...new Set(data.entries.filter(e=>e.runtimeStatus==='linked').map(e=>e.action))],['palm-explain']);
 const phase=JSON.parse(await readFile('/home/s/Projects/astra-companion/output/astra-master-v2-20261114/phase0/asset_manifest.json','utf8'));
 const roots={drive:'/home/s/图片/Astra_Drive_恢复_20261111',project:'/home/s/Projects/astra-companion',pictures:'/home/s/图片'};const disk=new Set(data.entries.filter(e=>!e.member).map(e=>join(roots[e.root],e.relativePath)));assert.ok(phase.files.every(f=>disk.has(f.path)));
 assert.ok((await stat(index)).size<48*1024*1024);
});
test('ZIP traversal metadata is rejected and active text formats remain inert text',async t=>{
 const f=await fixture(t,[entry('up','a.zip',{member:'../private.txt',kind:'text'}),entry('absolutezip','a.zip',{member:'/etc/passwd',kind:'text'}),entry('html','view.html',{kind:'text'}),entry('js','script.js',{kind:'text'})]);
 assert.equal((await f.api.list()).totalCatalog,2);
 const payload='<script>window.__should_not_run=true</script>';await writeFile(join(f.roots.drive,'view.html'),payload);await writeFile(join(f.roots.drive,'script.js'),'process.exit(99)');
 for(const id of ['html','js']){const p=await f.api.preview(id);assert.equal(p.kind,'text');assert.equal(p.dataUrl,undefined);}
 assert.equal((await f.api.preview('html')).text,payload);
 await assert.rejects(f.api.reveal('/etc/passwd'),/MATERIAL_NOT_AVAILABLE/);
 await assert.rejects(f.api.exportMember('html'),/INVALID_PARAMS/);
});

test('preview reports actual content version after a frozen source changes',async t=>{
 const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
 const f=await fixture(t,[entry('source','source.txt',{kind:'text',sha256:digest('original')})]);
 await writeFile(join(f.roots.drive,'source.txt'),'original');let p=await f.api.preview('source');assert.equal(p.sourceChanged,false);assert.equal(p.actualSha256,digest('original'));
 await writeFile(join(f.roots.drive,'source.txt'),'edited bytes');p=await f.api.preview('source');assert.equal(p.sourceChanged,true);assert.equal(p.actualSha256,digest('edited bytes'));assert.equal((await f.api.list()).entries[0].sha256,digest('original'));
});
