const assert=require('node:assert/strict'), fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const C=require('../core.js');
const id='12345678-1234-1234-1234-123456789abc';
assert.equal(C.idFromPath('/c/'+id),id);assert.equal(C.idFromPath('/g/test/c/'+id),id);assert.equal(C.idFromPath('/share/'+id),null);assert.equal(C.idFromPath('/c/not-a-uuid'),null);
assert.deepEqual(C.range(['a','b','c','d'],'d','b'),['b','c','d']);assert.deepEqual(C.range(['a','b'],'x','b'),['b']);
assert.equal(C.crc32(new TextEncoder().encode('123456789')),0xcbf43926);
const d={current_node:'b',mapping:{a:{parent:null,message:{author:{role:'user'},content:{parts:['Hello']}}},b:{parent:'a',message:{author:{role:'assistant'},content:{parts:['World']}}},x:{parent:'a',message:{author:{role:'assistant'},content:{parts:['wrong branch']}}}}};
assert.match(C.markdown(d,'Example'),/Hello[\s\S]*World/);assert.doesNotMatch(C.markdown(d,'Example'),/wrong branch/);assert.throws(()=>C.messages({current_node:'x',mapping:{}}));
(async()=>{const z=C.zip([{name:'example.md',data:C.markdown(d,'Example')},{name:'ελληνικά.json',data:'{"ok":true}'}]);fs.writeFileSync(path.join(os.tmpdir(),'cbm-test.zip'),Buffer.from(await z.arrayBuffer()));console.log('Core tests passed');})();
