(() => {
  'use strict';
  if (window.__cbmInstalled) return;
  window.__cbmInstalled = true;
  const C=globalThis.CBMCore, selected=new Set(), records=new Map(), removed=new Set();
  const sleep=ms=>new Promise(r=>setTimeout(r,ms));
  let host, shadow, el={}, opened=false, busy=false, stop=false, lastPanel=null,lastSide=null, sideOrder=[], scope=null, scanTimer, observer, token=null, lastRequest=0;
  const $=id=>shadow.getElementById(id);
  function cookie(name){try{return decodeURIComponent(document.cookie.split('; ').find(s=>s.startsWith(name+'='))?.slice(name.length+1)||'');}catch{return '';}}
  function workspace(){return cookie('_account');}
  async function session(){
    const r=await fetch('/api/auth/session',{credentials:'include',cache:'no-store',signal:AbortSignal.timeout(20000)});
    if(!r.ok)throw Error('ChatGPT session unavailable ('+r.status+'). Sign in and reload.');
    const j=await r.json();if(!j.accessToken)throw Error('Sign in to ChatGPT first.');
    const account=j.account?.id||'', user=j.user?.id||j.user?.email||'';
    if(!account&&!user)throw Error('Cannot identify the active account safely.');
    const key=JSON.stringify([account,user,workspace()]);
    if(scope&&scope!==key)throw Error('Account/workspace changed. Reload this tab before continuing.');
    scope=key;token={value:j.accessToken,account,workspace:workspace(),at:Date.now()};
  }
  async function api(path,method='GET',body){
    if(stop)throw Error('Stopped by user.');
    await sleep(Math.max(0,lastRequest+1100-Date.now()));
    if(stop)throw Error('Stopped by user.');
    if(!token||Date.now()-token.at>120000)await session();
    if(workspace()!==token.workspace)throw Error('Account/workspace changed. Reload this tab.');
    const headers={Authorization:'Bearer '+token.value};
    if(token.account)headers['chatgpt-account-id']=token.account;
    const device=cookie('oai-did');if(device)headers['oai-device-id']=device;
    if(body)headers['Content-Type']='application/json';
    lastRequest=Date.now();
    const r=await fetch('/backend-api'+path,{method,headers,body:body?JSON.stringify(body):undefined,credentials:'include',cache:'no-store',signal:AbortSignal.timeout(25000)});
    if(!r.ok){const e=Error('ChatGPT returned HTTP '+r.status+(r.status===429?' (rate limited; try again later).':'.'));e.status=r.status;throw e;}
    if(method==='GET')return r.json();
    return true;
  }
  function setStatus(s){el.status.textContent=s;}
  function setBusy(v){busy=v;stop=false;render();}
  function addRecord(id,title,extra={}){if(!removed.has(id))records.set(id,{...records.get(id),id,title:title||records.get(id)?.title||'Untitled',...extra});}
  function getSidebarLinks(){return [...document.querySelectorAll('nav a[href], aside a[href], #stage-slideover-sidebar a[href], [data-testid="history-item"] a[href], a[data-testid^="history-item"]')].filter(a=>{try{return new URL(a.href).origin===location.origin&&C.idFromPath(new URL(a.href).pathname)&&!removed.has(C.idFromPath(new URL(a.href).pathname));}catch{return false;}});}
  function scan(){
    if(!opened||busy)return;
    for(const b of document.querySelectorAll('.cbm-sidebar-check'))if(removed.has(b.dataset.cbmId))b.remove();
    const links=getSidebarLinks();sideOrder=[...new Set(links.map(a=>C.idFromPath(new URL(a.href).pathname)))];let changed=false;
    for(const a of links){const id=C.idFromPath(new URL(a.href).pathname), title=a.textContent.trim()||a.getAttribute('aria-label')||'Untitled';
      if(!records.has(id)){addRecord(id,title,{source:'sidebar'});changed=true;}
      let b=a.querySelector(':scope > .cbm-sidebar-check');if(b&&b.dataset.cbmId!==id){b.remove();b=null;}if(!b){b=document.createElement('input');b.type='checkbox';b.className='cbm-sidebar-check';b.dataset.cbmId=id;b.setAttribute('aria-label','Select '+title);
        b.addEventListener('pointerdown',e=>e.stopPropagation());
        b.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();if(busy)return;const next=!selected.has(id);choose(id,e.shiftKey,sideOrder,lastSide,next);lastSide=id;});
        b.addEventListener('keydown',e=>{if(e.key===' '){e.preventDefault();e.stopPropagation();if(!busy){choose(id,e.shiftKey,sideOrder,lastSide,!selected.has(id));lastSide=id;}}});
        a.prepend(b);
      }b.checked=selected.has(id);b.disabled=busy;
    }
    if(changed)render();
  }
  function syncSide(){for(const b of document.querySelectorAll('.cbm-sidebar-check')){b.checked=selected.has(b.dataset.cbmId);b.disabled=busy;}}
  function choose(id,shift,order,last,value){for(const x of shift?C.range(order,last,id):[id]){if(!records.has(x))continue;if(value)selected.add(x);else selected.delete(x);}render();setTimeout(syncSide,0);}
  function visible(){const q=el.search.value.trim().toLocaleLowerCase(), filter=el.filter.value;return [...records.values()].filter(r=>(!q||r.title.toLocaleLowerCase().includes(q))&&(filter==='all'||(filter==='selected'&&selected.has(r.id))||(filter==='archived'&&r.archived===true)||(filter==='active'&&r.archived!==true)));}
  function render(){if(!el.list)return;
    const scroll=el.list.scrollTop;
    const rows=visible(), ids=rows.map(r=>r.id), frag=document.createDocumentFragment();
    for(const r of rows){const row=document.createElement('label');row.className='chat';const b=document.createElement('input');b.type='checkbox';b.checked=selected.has(r.id);b.disabled=busy;
      b.addEventListener('click',e=>{choose(r.id,e.shiftKey,ids,lastPanel,b.checked);lastPanel=r.id;});
      const text=document.createElement('span');text.className='chattext';const title=document.createElement('span');title.textContent=r.title;title.title=r.title;text.append(title);
      if(r.archived||r.updated){const small=document.createElement('small');small.textContent=[r.archived?'Archived':'',r.updated?new Date(typeof r.updated==='number'&&r.updated<1e12?r.updated*1000:r.updated).toLocaleDateString():''].filter(Boolean).join(' · ');text.append(small);}
      row.append(b,text);frag.append(row);
    }
    if(!rows.length){const p=document.createElement('div');p.className='empty';p.textContent='No matching chats. Open your sidebar or load history.';frag.append(p);}
    el.list.replaceChildren(frag);el.list.scrollTop=scroll;el.count.textContent=`${selected.size} selected · ${rows.length} shown · ${records.size} found`;
    for(const id of ['all','none','load','loadArchived','archive','delete','export','close','search','filter'])el[id].disabled=busy||(['archive','delete','export','none'].includes(id)&&!selected.size)||id==='all'&&!rows.length;
    el.stop.disabled=!busy||stop;syncSide();
  }
  function build(){
    host=document.createElement('div');host.id='cbm-manager-host';host.style.cssText='position:fixed;top:76px;right:16px;z-index:2147483647;width:min(410px,calc(100vw - 32px));';shadow=host.attachShadow({mode:'closed'});
    shadow.innerHTML=`<style>
      :host{all:initial;font:13px system-ui,sans-serif;color:#17221e}*{box-sizing:border-box} .panel{border:1px solid #d5dfd9;background:#fff;border-radius:16px;box-shadow:0 12px 48px #0003;overflow:hidden;max-height:calc(100vh - 92px);display:flex;flex-direction:column}header{padding:16px 16px 10px;display:flex;align-items:flex-start;justify-content:space-between}h2{font-size:19px;margin:0 0 4px;letter-spacing:-.4px}small,.muted{color:#607169;font-size:12px}button,input,select{font:inherit}button{border:1px solid #d5dfd9;background:#f7faf8;color:#17221e;padding:8px 10px;border-radius:8px;font-weight:600;cursor:pointer}button:hover:not(:disabled){filter:brightness(.94)}button:disabled{opacity:.42;cursor:default}#close{padding:4px 10px;font-size:17px}.body{padding:0 16px 12px;display:flex;flex-direction:column;min-height:0;gap:8px}.row{display:flex;gap:7px;align-items:center;flex-wrap:wrap}#search{min-width:0;flex:1;padding:9px;border:1px solid #d5dfd9;border-radius:8px;background:transparent;color:inherit}select{border:1px solid #d5dfd9;border-radius:8px;padding:8px;background:#f7faf8;color:inherit}#list{overflow:auto;min-height:70px;max-height:40vh;border:1px solid #d5dfd9;border-radius:9px;overscroll-behavior:contain}.chat{padding:9px 10px;display:flex;gap:10px;align-items:center;border-bottom:1px solid #e8eee9;cursor:pointer}.chat:last-child{border:0}.chat:hover{background:#f1f8f4}.chat input{accent-color:#166b51;flex:0 0 auto;width:15px;height:15px;margin:0}.chattext{min-width:0;display:flex;flex-direction:column;gap:3px}.chattext>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%}.empty{padding:20px;color:#607169}#count{font-weight:600;font-variant-numeric:tabular-nums}footer{padding:12px 16px 14px;border-top:1px solid #d5dfd9;background:#f7faf8}.actions{display:grid;grid-template-columns:repeat(3,1fr);gap:7px}#archive{background:#166b51;color:white;border-color:#166b51}#delete{background:#b12c36;color:white;border-color:#b12c36}#status{white-space:pre-wrap;overflow-wrap:anywhere;max-height:100px;overflow:auto;line-height:1.45;margin:9px 0 0}#stop{margin-top:8px}#stop:disabled{display:none}@media(prefers-color-scheme:dark){:host{color:#e9efeb}.panel{background:#202623;border-color:#48534d}small,.muted,.empty{color:#b0c1b6}button,select,footer{background:#2b3630;color:#e9efeb;border-color:#48534d}#search,#list{border-color:#48534d}.chat{border-color:#354139}.chat:hover{background:#303c34}}
    </style><section class="panel" aria-label="Chat Bulk Manager"><header><div><h2>Chat Bulk Manager</h2><small>Local only · no limits · no ads</small></div><button id="close" title="Close manager" aria-label="Close manager">×</button></header><div class="body"><div class="row"><button id="load">Load active history</button><button id="loadArchived">Load archived</button></div><div class="row"><input type="search" id="search" placeholder="Search chat titles" aria-label="Search chat titles"><select id="filter" aria-label="Filter chats"><option value="all">All loaded</option><option value="active">Active</option><option value="archived">Archived</option><option value="selected">Selected</option></select></div><div class="row"><button id="all">Select shown</button><button id="none">Clear</button><span id="count"></span></div><div id="list"></div><small>Shift-click a range. Hidden selections remain selected.</small></div><footer><div class="actions"><button id="export">Export ZIP</button><button id="archive">Archive</button><button id="delete">Delete</button></div><div id="status" role="status" aria-live="polite">Select chats in the list or sidebar.</div><button id="stop">Stop after current request</button></footer></section>`;
    for(const id of ['close','load','loadArchived','search','filter','all','none','count','list','export','archive','delete','status','stop'])el[id]=$(id);
    el.close.onclick=close;el.search.oninput=()=>{lastPanel=null;render();};el.filter.onchange=()=>{lastPanel=null;render();};
    el.all.onclick=()=>{visible().forEach(r=>selected.add(r.id));render();};el.none.onclick=()=>{selected.clear();lastPanel=lastSide=null;render();};
    el.load.onclick=()=>load(false);el.loadArchived.onclick=()=>load(true);el.archive.onclick=()=>run('archive');el.delete.onclick=()=>run('delete');el.export.onclick=()=>run('export');el.stop.onclick=()=>{stop=true;el.stop.disabled=true;setStatus('Stopping after current request…');};
    document.body.append(host);render();
  }
  async function load(archived){
    if(busy)return;setBusy(true);let offset=0, added=0;const pages=new Set();
    try{await session();while(!stop){setStatus(`Loading ${archived?'archived':'active'} history… ${offset} scanned`);
      const j=await api('/conversations?offset='+offset+'&limit=100&order=updated&is_archived='+archived);
      if(!Array.isArray(j.items))throw Error('Unexpected history response.');if(!j.items.length)break;const signature=j.items.map(x=>x.id).join(',');if(pages.has(signature))throw Error('History endpoint returned a repeated page.');pages.add(signature);
      let newCount=0;for(const item of j.items){if(!C.uuid.test(item.id||''))continue;const id=item.id.toLowerCase();if(!records.has(id))added++;addRecord(id,item.title,{archived:item.is_archived??archived,updated:item.update_time,source:'history'});newCount++;}
      offset+=j.items.length;render();if(j.items.length<100&&(j.total==null||offset>=j.total)||j.total!=null&&offset>=j.total)break;if(!newCount)throw Error('No valid conversation IDs in history response.');
    }setStatus(`${stop?'Stopped.':'History loaded.'} ${added} new chats; ${offset} scanned. Project chats may need to be opened in the sidebar.`);
    }catch(e){setStatus((stop?'Stopped. ':`History load stopped: ${e.message} `)+`${added} new chats retained.`);}finally{token=null;setBusy(false);scan();}
  }
  async function detail(r){const j=await api('/conversation/'+r.id);if(!j||typeof j!=='object')throw Error('Invalid conversation response.');if(j.conversation_id&&j.conversation_id!==r.id)throw Error('Conversation identity mismatch.');if(j.has_previous_page===true||j.has_more===true)throw Error('Conversation response is paginated; use official data export for a complete copy.');return j;}
  function download(files,failures){if(failures.length)files.push({name:'EXPORT-WARNINGS.txt',data:failures.join('\n')});files.push({name:'README.txt',data:'Markdown contains the active conversation branch; JSON preserves returned metadata and branches. Binary attachments and generated images are not downloaded. Verify the backup before deleting.\n'});const url=URL.createObjectURL(C.zip(files));const a=document.createElement('a');a.href=url;a.download='chat-backup-'+new Date().toISOString().replace(/[:.]/g,'-')+'.zip';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);}
  async function run(op){
    if(busy||!selected.size)return;
    const targets=[...selected].map(id=>records.get(id)).filter(Boolean);if(!targets.length)return;
    const preview=targets.slice(0,12).map(r=>'• '+r.title.replace(/[\r\n]/g,' ')).join('\n')+(targets.length>12?'\n…and '+(targets.length-12)+' more':'');
    if(op==='delete'){
      if(!confirm(`Permanently delete ${targets.length} selected chat(s), including their uploaded/generated artifacts? This cannot be undone. Hidden selected chats are included.\n\n${preview}\n\nExport first if you need a backup.`))return;
      if(prompt(`Type DELETE ${targets.length} to confirm permanent deletion.`)!==`DELETE ${targets.length}`){setStatus('Deletion cancelled.');return;}
    }else if(op==='archive'&&!confirm(`Archive ${targets.length} selected chat(s)? Hidden selected chats are included.\n\n${preview}`))return;
    else if(op==='export'&&!confirm(`Export ${targets.length} selected chat(s) to a local ZIP? Markdown and JSON only; binary attachments are not included.`))return;
    setBusy(true);let ok=0, errors=[], files=[], attempted=0;
    try{await session();for(const r of targets){if(stop)break;attempted++;setStatus(`${op==='export'?'Exporting':op==='archive'?'Archiving':'Deleting'} ${attempted}/${targets.length}\n${r.title}`);
      try{if(op==='export'){const data=await detail(r), base=C.filename(r.title,r.id);const md=C.markdown(data,r.title);files.push({name:base+'.md',data:md},{name:base+'.json',data:JSON.stringify(data,null,2)});}
        else if(op==='archive'){await api('/conversation/'+r.id,'PATCH',{is_archived:true});r.archived=true;selected.delete(r.id);}
        else{await api('/conversation/id/'+r.id+'?delete_generated_artifacts=true&delete_uploaded_artifacts=true','DELETE');removed.add(r.id);records.delete(r.id);selected.delete(r.id);}
        ok++;
      }catch(e){errors.push(`${r.title} (${r.id}): ${e.message}`);if(stop||[401,403,429].includes(e.status)||!e.status||e.status>=500)break;}
      render();
    }
    if(op==='export'&&files.length)download(files,errors);
    setStatus(`${stop?'Stopped.':'Run ended.'} ${ok}/${targets.length} ${op==='export'?'prepared for download':op==='archive'?'archived':'deleted'}. ${errors.length} error(s), ${targets.length-attempted} not attempted.`+(errors.length?'\n'+errors.slice(0,4).join('\n'):'')+(op!=='export'&&ok?'\nRefresh ChatGPT to update its sidebar.':''));
    }catch(e){setStatus(`Stopped: ${e.message}. ${ok} completed; verify any uncertain operation in ChatGPT before retrying.`);}finally{token=null;setBusy(false);scan();}
  }
  function close(){if(busy)return;opened=false;observer?.disconnect();clearTimeout(scanTimer);document.querySelectorAll('.cbm-sidebar-check').forEach(b=>b.remove());host?.remove();host=null;shadow=null;el={};selected.clear();records.clear();removed.clear();scope=null;token=null;lastPanel=lastSide=null;}
  async function open(){opened=true;build();setBusy(true);setStatus('Checking your ChatGPT session…');try{await session();setStatus('Select chats in the list or sidebar.');}catch(e){setStatus('Session check failed: '+e.message+' Reload ChatGPT before using this extension.');host.remove();opened=false;window.alert('Chat Bulk Manager: '+e.message);return;}finally{token=null;setBusy(false);}scan();observer=new MutationObserver(()=>{clearTimeout(scanTimer);scanTimer=setTimeout(scan,150);});observer.observe(document.body,{childList:true,subtree:true});}
  chrome.runtime.onMessage.addListener((message,_sender,reply)=>{if(message?.type!=='CBM_TOGGLE')return;if(opened)close();else open();reply({ok:true});});
})();
