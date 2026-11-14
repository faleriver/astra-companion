export const MAX_BYTES = 256 * 1024 * 1024;
const fail = message => { throw new Error(message); };
function imageSize(data,mime){
  const v=new DataView(data.buffer,data.byteOffset,data.byteLength);
  if(mime==='image/png'&&data.length>=24&&v.getUint32(0)===0x89504e47)return [v.getUint32(16),v.getUint32(20)];
  if(mime==='image/jpeg'&&data[0]===255&&data[1]===216){
    let p=2;
    while(p+4<data.length){
      if(data[p++]!==255)break;while(data[p]===255)p++;
      const marker=data[p++];if(marker===217||marker===218)break;
      const n=v.getUint16(p);if(n<2||p+n>data.length)break;
      if([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(marker)&&n>=7)return [v.getUint16(p+5),v.getUint16(p+3)];
      p+=n;
    }
  }
  if(mime==='image/webp'&&data.length>=30&&v.getUint32(0)===0x52494646&&v.getUint32(8)===0x57454250){
    const type=v.getUint32(12);
    if(type===0x56503858)return [1+data[24]+(data[25]<<8)+(data[26]<<16),1+data[27]+(data[28]<<8)+(data[29]<<16)];
    if(type===0x56503820&&data[23]===157&&data[24]===1&&data[25]===42)return [v.getUint16(26,true)&16383,v.getUint16(28,true)&16383];
    if(type===0x5650384c&&data[20]===47){const b=v.getUint32(21,true);return [(b&16383)+1,((b>>>14)&16383)+1];}
  }
  fail('无法在解码前核验嵌入贴图尺寸。');
}
export function validateVrm(buffer) {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 28 || buffer.byteLength > MAX_BYTES) fail('文件大小无效；上限 256 MiB。');
  const view = new DataView(buffer);
  if (view.getUint32(0,true)!==0x46546c67 || view.getUint32(4,true)!==2) fail('需要 GLB 2.0 格式的 .vrm 文件。');
  if (view.getUint32(8,true)!==buffer.byteLength) fail('GLB 声明长度与实际文件不一致。');
  let offset=12, json, binaryBytes=0, binaryOffset=0, bins=0, chunks=0;
  while (offset < buffer.byteLength) {
    if (offset+8>buffer.byteLength) fail('GLB chunk 头部被截断。');
    const length=view.getUint32(offset,true), type=view.getUint32(offset+4,true); offset+=8;
    if (length%4 || offset+length>buffer.byteLength) fail('GLB chunk 长度或对齐错误。');
    if (type===0x4e4f534a) {
      if (json || chunks!==0 || length>8*1024*1024) fail('GLB JSON 必须唯一、位于首块且不超过 8 MiB。');
      try { json=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(new Uint8Array(buffer,offset,length))); }
      catch { fail('GLB JSON 无法解析。'); }
    } else if (type===0x004e4942) { binaryBytes=length;binaryOffset=offset; if (++bins>1) fail('仅支持一个嵌入式二进制块。'); }
    else fail('不支持的 GLB chunk 类型。');
    offset+=length; chunks++;
  }
  if (!json || json.asset?.version!=='2.0') fail('缺少 glTF 2.0 元数据。');
  const vrm=json.extensions?.VRMC_vrm ?? json.extensions?.VRM;
  if (!vrm?.meta || !vrm.humanoid) fail('缺少 VRM 元数据或 humanoid 定义。');
  const name=vrm.meta.name ?? vrm.meta.title;
  if (typeof name!=='string' || !name.trim() || name.length>300) fail('模型需要有效名称。');
  const authors=vrm.meta.authors ?? [vrm.meta.author].filter(Boolean);
  if (!Array.isArray(authors) || !authors.length || authors.some(v=>typeof v!=='string' || v.length>300)) fail('模型需要有效作者信息。');
  const buffers=json.buffers ?? [], images=json.images ?? [], views=json.bufferViews ?? [];
  if (buffers.length!==1 || !Number.isInteger(buffers[0].byteLength) || buffers[0].byteLength<0 || buffers[0].byteLength>binaryBytes || binaryBytes-buffers[0].byteLength>3) fail('模型数据必须全部位于嵌入式 BIN 块。');
  if ((json.nodes?.length??0)>4096 || (json.meshes?.length??0)>2048 || images.length>128 || (json.accessors?.length??0)>16384) fail('模型结构超过此预览器的资源范围。');
  const visiting=new Set(),visited=new Set(),nodes=json.nodes??[];
  const visit=(index,depth=0)=>{
    if(!Number.isInteger(index)||!nodes[index]||depth>128||visiting.has(index))fail('节点层级无效、过深或存在循环。');
    if(visited.has(index))return;visiting.add(index);
    for(const child of nodes[index].children??[])visit(child,depth+1);
    visiting.delete(index);visited.add(index);
  };
  for(let i=0;i<nodes.length;i++)visit(i);
  // Reject all resource URIs, including data: images. GLB bufferViews are the
  // sole allowed resource representation, so loading cannot fetch any URL.
  for (const r of [...buffers,...images]) if ('uri' in r) fail('请导出资源全部嵌入 GLB 的 VRM；不允许外部或 data URI。');
  for (const r of views) if (r.buffer!==0 || !Number.isInteger(r.byteOffset??0) || !Number.isInteger(r.byteLength) || (r.byteOffset??0)<0 || r.byteLength<0 || (r.byteOffset??0)+r.byteLength>buffers[0].byteLength) fail('bufferView 超出嵌入数据范围。');
  for (const r of images) if (!Number.isInteger(r.bufferView) || !views[r.bufferView] || !['image/png','image/jpeg','image/webp'].includes(r.mimeType)) fail('贴图必须是嵌入式 PNG/JPEG/WebP。');
  let texturePixels=0;
  for(const image of images){const r=views[image.bufferView];const [w,h]=imageSize(new Uint8Array(buffer,binaryOffset+(r.byteOffset??0),r.byteLength),image.mimeType);texturePixels+=w*h;if(w<1||h<1||w>8192||h>8192||texturePixels>64*1024*1024)fail('嵌入贴图尺寸或总像素数超出预览范围。');}
  const unsupported=['KHR_draco_mesh_compression','EXT_meshopt_compression','KHR_texture_basisu'];
  if ([...(json.extensionsUsed??[]),...(json.extensionsRequired??[])].some(x=>unsupported.includes(x))) fail('此隔离预览尚未加载压缩资源解码器，请导出普通 GLB。');
  const deepCheck=(value,depth=0)=>{
    if(depth>80) fail('模型 JSON 嵌套过深。');
    if(value && typeof value==='object') for(const [key,child] of Object.entries(value)) {
      if(key==='uri' && typeof child==='string') fail('模型资源中存在不允许的 URI。');
      deepCheck(child,depth+1);
    }
  };
  deepCheck(json);
  return {json, name, authors, version:json.extensions?.VRMC_vrm?'1.x':'0.x', bytes:buffer.byteLength, images:images.length, sourcePose:'glTF authored node transforms; no T-pose reset'};
}
