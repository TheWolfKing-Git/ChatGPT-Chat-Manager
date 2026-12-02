/* Independent implementation; no external dependencies. */
(function(root){
  'use strict';
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  function idFromPath(path){const m = /^\/(?:g\/[^/]+\/)?c\/([^/]+)\/?$/i.exec(path);return m && uuid.test(m[1]) ? m[1].toLowerCase():null;}
  function range(ids, previous, current){const a=ids.indexOf(previous),b=ids.indexOf(current);return a<0||b<0?[current]:ids.slice(Math.min(a,b),Math.max(a,b)+1);}
  function filename(title,id){return (String(title||'Untitled').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/[. ]+$/g,'').slice(0,100)||'Untitled')+'--'+id;}
  function messages(data){
    if(Array.isArray(data.messages))return data.messages.map(n=>n.message||n);
    if(!data.mapping||!data.current_node)throw Error('Unknown conversation format; cannot produce a complete Markdown backup.');
    const result=[], seen=new Set();let id=data.current_node;
    while(id){if(seen.has(id)||!data.mapping[id])throw Error('Conversation branch incomplete.');seen.add(id);const n=data.mapping[id];if(n.message)result.push(n.message);id=n.parent;}
    return result.reverse();
  }
  function markdown(data,title){
    const lines=['# '+String(title||data.title||'Untitled').replace(/[\r\n]/g,' '),''];
    for(const msg of messages(data)){
      const role=msg.author?.role||msg.role;if(!['user','assistant','tool'].includes(role)||msg.metadata?.is_visually_hidden_from_conversation)continue;
      const c=msg.content;const parts=typeof c==='string'?[c]:Array.isArray(c?.parts)?c.parts:Array.isArray(c)?c:typeof c?.text==='string'?[c.text]:[];
      const body=parts.map(p=>typeof p==='string'?p:typeof p?.text==='string'?p.text:`[Non-text content: ${p?.content_type||p?.type||'attachment'}; see JSON metadata]`).join('\n\n');
      if(body.trim())lines.push('## '+role[0].toUpperCase()+role.slice(1),'',body,'');
    }
    return lines.join('\n');
  }
  const table=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
  function crc32(bytes){let c=0xffffffff;for(const b of bytes)c=table[(c^b)&255]^(c>>>8);return (c^0xffffffff)>>>0;}
  // Standard uncompressed ZIP (UTF-8 filenames); no network or third-party library.
  function zip(files){
    if(files.length>65535)throw Error('Too many files for one ZIP. Export smaller batches.');
    const enc=new TextEncoder(), chunks=[], central=[];let offset=0, size=0;
    const header=(n)=>{const a=new Uint8Array(n),v=new DataView(a.buffer);return {a,w:(o,x)=>v.setUint16(o,x,true),d:(o,x)=>v.setUint32(o,x,true)};};
    for(const f of files){const name=enc.encode(f.name), bytes=typeof f.data==='string'?enc.encode(f.data):f.data;
      const length=bytes instanceof Blob?bytes.size:bytes.length;
      const crc=bytes instanceof Blob?f.crc:crc32(bytes);
      if(!Number.isInteger(crc))throw Error('Blob ZIP entries require a precomputed CRC.');
      if(name.length>65535)throw Error('ZIP filename too long.');
      if(offset+length+name.length+30>=0xffffffff)throw Error('ZIP too large. Export smaller batches.');
      const h=header(30);h.d(0,0x04034b50);h.w(4,20);h.w(6,0x800);h.w(12,33);h.d(14,crc);h.d(18,length);h.d(22,length);h.w(26,name.length);
      const c=header(46);c.d(0,0x02014b50);c.w(4,20);c.w(6,20);c.w(8,0x800);c.w(14,33);c.d(16,crc);c.d(20,length);c.d(24,length);c.w(28,name.length);c.d(42,offset);
      chunks.push(h.a,name,bytes);central.push(c.a,name);offset+=30+name.length+length;size+=46+name.length;
    }
    if(offset+size+22>=0xffffffff)throw Error('ZIP too large.');
    const end=header(22);end.d(0,0x06054b50);end.w(8,files.length);end.w(10,files.length);end.d(12,size);end.d(16,offset);
    return new Blob([...chunks,...central,end.a],{type:'application/zip'});
  }
  const api={uuid,idFromPath,range,filename,messages,markdown,crc32,zip};if(typeof module!=='undefined')module.exports=api;else root.CBMCore=api;
})(globalThis);
