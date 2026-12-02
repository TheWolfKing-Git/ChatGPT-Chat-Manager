const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const C = require('../core.js');
const {ExportBatches} = require('../exporter.js');

async function entries(blob) {
  const buffer = Buffer.from(await blob.arrayBuffer()), result = new Map();
  let at = 0;
  while (buffer.readUInt32LE(at) === 0x04034b50) {
    const crc = buffer.readUInt32LE(at + 14), size = buffer.readUInt32LE(at + 18);
    const nameSize = buffer.readUInt16LE(at + 26), extraSize = buffer.readUInt16LE(at + 28);
    const name = buffer.subarray(at + 30, at + 30 + nameSize).toString('utf8');
    const start = at + 30 + nameSize + extraSize, data = buffer.subarray(start, start + size);
    assert.equal(C.crc32(data), crc, 'ZIP entry checksum: ' + name);
    result.set(name, data.toString('utf8')); at = start + size;
  }
  return result;
}
const data = {current_node: 'm', mapping: {m: {parent: null, message: {author: {role: 'user'}, content: {parts: ['Hello Ελληνικά 😀']}}}}};

test('every ZIP part includes all target outcomes, including stopped/unattempted chats', async () => {
  const exporter = new ExportBatches({maxChats: 1});
  exporter.add({id: 'a', title: 'First'}, data);
  exporter.add({id: 'b', title: 'Second'}, data);
  const report = {operation: 'export', results: [{id: 'a', status: 'completed'}, {id: 'b', status: 'completed'}, {id: 'c', status: 'not-attempted'}, {id: 'd', status: 'failed'}]};
  const zips = exporter.finish(report); assert.equal(zips.length, 2);
  for (const [index, zip] of zips.entries()) {
    const files = await entries(zip);
    assert.deepEqual(JSON.parse(files.get('EXPORT-MANIFEST.json')), report);
    assert.match([...files.entries()].find(([name]) => name.endsWith('.md'))[1], /Ελληνικά 😀/);
    fs.writeFileSync(path.join(os.tmpdir(), `cbm-export-test-${index}.zip`), Buffer.from(await zip.arrayBuffer()));
  }
  assert.equal(exporter.batches.length, 0);
});

test('byte threshold splits batches; an individual oversized chat remains whole', async () => {
  const exporter = new ExportBatches({maxBytes: 1});
  exporter.add({id: 'a', title: 'A'}, data); exporter.add({id: 'b', title: 'B'}, data);
  assert.equal(exporter.batches.length, 2);
  for (const zip of exporter.finish({results: []})) assert.equal((await entries(zip)).size, 4);
});

test('zero successful exports still produce a manifest; incomplete branches are rejected', async () => {
  const exporter = new ExportBatches();
  assert.throws(() => exporter.add({id: 'a'}, {mapping: {}, current_node: 'missing'}), /incomplete/);
  const [zip] = exporter.finish({results: [{id: 'a', status: 'failed'}]});
  const files = await entries(zip);
  assert.equal(files.size, 2); assert.match(files.get('EXPORT-MANIFEST.json'), /failed/);
});
