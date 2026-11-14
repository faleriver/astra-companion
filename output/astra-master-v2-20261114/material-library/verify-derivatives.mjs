import assert from 'node:assert/strict';
import {readFile, writeFile} from 'node:fs/promises';
import {stripTypeScriptTypes} from 'node:module';
import {createHash} from 'node:crypto';
import {join} from 'node:path';

const root='/home/s/Projects/astra-companion';
const here=join(root,'output/astra-master-v2-20261114/material-library/derived-review-v1');
const indexPath=join(here,'catalog-candidate.json');
const metadata=JSON.parse(await readFile(join(here,'copied-artifacts.json'),'utf8'));
const index=JSON.parse(await readFile(indexPath,'utf8'));
const source=stripTypeScriptTypes(await readFile(join(root,'apps/desktop/src/main/material-library.ts'),'utf8'));
const {createMaterialLibrary}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const revealed=[];
const api=createMaterialLibrary({indexPath,roots:{project:root,drive:'/home/s/图片/Astra_Drive_恢复_20261111',pictures:'/home/s/图片'},
  reveal:p=>revealed.push(p),selectExportPath:async()=>undefined});
const all=await api.list({limit:24});
assert.equal(all.totalCatalog,index.entries.length);
const group=await api.list({group:'制作中素材 · 未接入动作',limit:120});
assert.equal(group.total,metadata.entries_added);
const rows=[];
for(const {entry,original_source} of metadata.files){
  const found=group.entries.find(x=>x.id===entry.id);assert.ok(found);
  assert.equal(found.runtimeStatus,'unverified');assert.equal(found.action,undefined);assert.equal(found.expression,undefined);
  const body=await readFile(join(root,entry.relativePath));
  assert.equal(createHash('sha256').update(body).digest('hex'),entry.sha256);
  assert.deepEqual(await readFile(original_source),body,'Copies must be exact, not edited previews');
  if(['image','text'].includes(entry.kind)){
    const preview=await api.preview(entry.id);assert.equal(preview.sourceChanged,false);assert.equal(preview.actualSha256,entry.sha256);
    if(entry.thumbnailPath){const thumb=await api.preview(entry.id,true);assert.equal(thumb.kind,'image');}
    rows.push({id:entry.id,preview:true,sha256:preview.actualSha256});
  }else{
    await assert.rejects(api.preview(entry.id),/MATERIAL_PREVIEW_UNSUPPORTED/);
    await api.reveal(entry.id);assert.equal(revealed.at(-1),join(root,entry.relativePath));
    rows.push({id:entry.id,preview:false,revealOnly:true,sha256:entry.sha256});
  }
}
await assert.rejects(api.preview('/etc/passwd'),/MATERIAL_NOT_AVAILABLE/);
const previous=JSON.parse(await readFile(join(here,'catalog-before.json'),'utf8'));
const present=new Map(index.entries.map(e=>[e.id,e]));
for(const old of previous.entries)assert.deepEqual(present.get(old.id),old,'All prior source entries retained byte-equivalent in JSON');
const report={ok:true,rows,sourceEntries:all.totalCatalog,distinctContents:all.totalUnique,
  added:metadata.entries_added,oldEntriesPreserved:previous.entries.length,
  runtimeActivated:0,sourceArtModified:false,usingActualProductionAPI:true,
  scope:'Read-only catalog boundary/preview/reveal behavior, no external editors launched. Not a visual animation approval.'};
await writeFile(join(here,'api-check.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({ok:true,added:report.added,total:report.sourceEntries}));
