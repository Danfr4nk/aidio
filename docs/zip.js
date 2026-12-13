const encoder = new TextEncoder();
const ZIP32_MAX = 0xffffffff;
const UTF8 = 0x0800;
const CHUNK_BYTES = 1024 * 1024;
const crcTable = Uint32Array.from({length: 256}, (_, index) => {
  let value = index;
  for (let i = 0; i < 8; i++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  return value >>> 0;
});

function header(size, signature) {
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, signature, true);
  return {bytes, view};
}

function localHeader(entry) {
  const {bytes, view} = header(30, 0x04034b50);
  view.setUint16(4, 20, true);
  view.setUint16(6, UTF8, true);
  view.setUint16(12, 33, true); // 1980-01-01, the earliest DOS date.
  view.setUint32(14, entry.crc, true);
  view.setUint32(18, entry.data.size, true);
  view.setUint32(22, entry.data.size, true);
  view.setUint16(26, entry.name.length, true);
  return bytes;
}

function directoryHeader(entry) {
  const {bytes, view} = header(46, 0x02014b50);
  view.setUint16(4, 20, true);
  view.setUint16(6, 20, true);
  view.setUint16(8, UTF8, true);
  view.setUint16(14, 33, true);
  view.setUint32(16, entry.crc, true);
  view.setUint32(20, entry.data.size, true);
  view.setUint32(24, entry.data.size, true);
  view.setUint16(28, entry.name.length, true);
  view.setUint32(42, entry.offset, true);
  return bytes;
}

export function safeFileName(value, fallback = 'audio') {
  const cleaned = value.replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g, '-').trim().replace(/^[. ]+|[. ]+$/g, '');
  return cleaned || fallback;
}

export async function makeZip(files, onProgress = () => {}, signal) {
  const entries = files.map(({path, data}) => ({
    name: encoder.encode(path),
    data: data instanceof Blob ? data : new Blob([data]),
  }));
  const directorySize = entries.reduce((sum, entry) => sum + 46 + entry.name.length, 0);
  const dataSize = entries.reduce((sum, entry) => sum + entry.data.size, 0);
  const archiveSize = directorySize + dataSize + 22
    + entries.reduce((sum, entry) => sum + 30 + entry.name.length, 0);
  if (entries.length >= 65535 || archiveSize >= ZIP32_MAX || entries.some(entry => entry.name.length > 65535)) {
    throw new Error('The report exceeds the 4 GB ZIP limit. Remove some comparison audio or stems and try again.');
  }

  const content = [];
  const directory = [];
  let offset = 0, read = 0;
  for (const entry of entries) {
    let crc = 0xffffffff;
    for (let cursor = 0; cursor < entry.data.size; cursor += CHUNK_BYTES) {
      signal?.throwIfAborted();
      const chunk = new Uint8Array(await entry.data.slice(cursor, cursor + CHUNK_BYTES).arrayBuffer());
      for (const value of chunk) crc = (crc >>> 8) ^ crcTable[(crc ^ value) & 255];
      read += chunk.length;
      onProgress(read / dataSize);
    }
    entry.crc = (crc ^ 0xffffffff) >>> 0;
    entry.offset = offset;
    content.push(localHeader(entry), entry.name, entry.data);
    directory.push(directoryHeader(entry), entry.name);
    offset += 30 + entry.name.length + entry.data.size;
  }
  const {bytes, view} = header(22, 0x06054b50);
  view.setUint16(8, entries.length, true);
  view.setUint16(10, entries.length, true);
  view.setUint32(12, directorySize, true);
  view.setUint32(16, offset, true);
  return new Blob([...content, ...directory, bytes], {type: 'application/zip'});
}
