// The ZIP writer used for Markdown exports with attachments.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc32, zipParts } from '../src/js/zip.js';

const bytes = (text) => new TextEncoder().encode(text);
const join = (parts) => Buffer.concat(parts.map((part) => Buffer.from(part)));

test('crc32 matches the standard check value', () => {
  assert.equal(crc32(bytes('123456789')), 0xcbf43926);
  assert.equal(crc32(new Uint8Array(0)), 0);
});

test('an archive lists every entry with its size, checksum and offset', () => {
  const entries = [
    { name: 'ملاحظة.md', bytes: bytes('# عنوان\n') },
    { name: 'attachments/chart 1.png', bytes: new Uint8Array([137, 80, 78, 71]) },
    { name: 'attachments/empty.bin', bytes: new Uint8Array(0) },
  ];
  const zip = join(zipParts(entries, new Date(2026, 0, 2, 3, 4, 6)));

  // End of central directory
  const end = zip.length - 22;
  assert.equal(zip.readUInt32LE(end), 0x06054b50);
  assert.equal(zip.readUInt16LE(end + 10), entries.length);
  const directorySize = zip.readUInt32LE(end + 12);
  let at = zip.readUInt32LE(end + 16);
  assert.equal(at + directorySize, end);

  for (const entry of entries) {
    assert.equal(zip.readUInt32LE(at), 0x02014b50);
    assert.equal(zip.readUInt16LE(at + 8) & 0x0800, 0x0800, 'names are flagged as UTF-8');
    assert.equal(zip.readUInt16LE(at + 10), 0, 'stored, not compressed');
    assert.equal(zip.readUInt32LE(at + 16), crc32(entry.bytes));
    assert.equal(zip.readUInt32LE(at + 20), entry.bytes.length);
    const nameLength = zip.readUInt16LE(at + 28);
    assert.equal(zip.subarray(at + 46, at + 46 + nameLength).toString('utf8'), entry.name);

    // The local record it points to carries the same name, followed by the data.
    const local = zip.readUInt32LE(at + 42);
    assert.equal(zip.readUInt32LE(local), 0x04034b50);
    const data = local + 30 + zip.readUInt16LE(local + 26);
    assert.deepEqual([...zip.subarray(data, data + entry.bytes.length)], [...entry.bytes]);
    at += 46 + nameLength;
  }
  assert.equal(at, end);
});
