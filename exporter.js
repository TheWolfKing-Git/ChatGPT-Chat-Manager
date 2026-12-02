/* Encode each conversation once; bound individual ZIP size and file count. */
(function (root) {
  'use strict';
  const C = typeof module !== 'undefined' ? require('./core.js') : root.CBMCore;
  class ExportBatches {
    constructor({maxBytes = 32 * 1024 * 1024, maxChats = 250} = {}) {
      this.maxBytes = maxBytes;
      this.maxChats = maxChats;
      this.batches = [];
      this.encoder = new TextEncoder();
    }

    add(record, data) {
      const base = C.filename(record.title, record.id);
      const files = [
        {name: base + '.md', data: this.encoder.encode(C.markdown(data, record.title))},
        {name: base + '.json', data: this.encoder.encode(JSON.stringify(data, null, 2))}
      ];
      const bytes = files.reduce((total, file) => total + file.data.length, 0);
      let batch = this.batches.at(-1);
      if (!batch || batch.chats >= this.maxChats || batch.bytes + bytes > this.maxBytes) {
        batch = {files: [], bytes: 0, chats: 0};
        this.batches.push(batch);
      }
      for (const file of files) {
        const crc = C.crc32(file.data);
        batch.files.push({name: file.name, data: new Blob([file.data]), crc});
      }
      batch.bytes += bytes;
      batch.chats++;
    }

    finish(report) {
      const manifest = {name: 'EXPORT-MANIFEST.json', data: JSON.stringify(report, null, 2)};
      const readme = {name: 'README.txt', data:
        'Each ZIP contains a portion of the export and the full run manifest. Check statuses in EXPORT-MANIFEST.json for failed, uncertain and unattempted chats. Completed means prepared for download, not that the file was saved. Markdown contains the active branch; JSON preserves returned branches and metadata. Binary attachments and images are not downloaded. Verify all ZIPs before deleting.\n'};
      const batches = this.batches.length ? this.batches : [{files: []}];
      const archives = batches.map(batch => C.zip([...batch.files, manifest, readme]));
      this.batches = [];
      return archives;
    }
  }
  if (typeof module !== 'undefined') module.exports = {ExportBatches};
  else root.CBMExporter = {ExportBatches};
})(globalThis);
