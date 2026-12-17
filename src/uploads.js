// Upload validation + metadata stripping (launch plan §4.4, spec §5.2).
// Magic bytes, not extensions. Images are processed in memory and never stored.

const MAX_FILE_BYTES = 6 * 1024 * 1024;
const MAX_FILES = 3;

function sniffMime(bytes) {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 12 && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' &&
      String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP') return 'image/webp';
  return null;
}

// Strip EXIF/metadata segments without decoding pixels:
// JPEG: drop APP1 (Exif/XMP) segments. PNG: drop eXIf/tEXt/iTXt/zTXt chunks.
// WebP: drop EXIF/XMP chunks. Anything unrecognized passes through unchanged
// (bytes are never stored or re-hosted; this is defense in depth).
function stripMetadata(bytes, mimeType) {
  try {
    if (mimeType === 'image/jpeg') return stripJpeg(bytes);
    if (mimeType === 'image/png') return stripPng(bytes);
    if (mimeType === 'image/webp') return stripWebp(bytes);
  } catch { /* fall through to original bytes */ }
  return bytes;
}

function stripJpeg(bytes) {
  const out = [bytes.subarray(0, 2)]; // SOI
  let i = 2;
  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0xff) break;
    const marker = bytes[i + 1];
    if (marker === 0xda) { out.push(bytes.subarray(i)); return concat(out); } // SOS: rest is scan data
    const len = (bytes[i + 2] << 8) | bytes[i + 3];
    if (len < 2 || i + 2 + len > bytes.length) break;
    if (marker !== 0xe1) out.push(bytes.subarray(i, i + 2 + len)); // drop APP1 (Exif/XMP)
    i += 2 + len;
  }
  out.push(bytes.subarray(i));
  return concat(out);
}

function stripPng(bytes) {
  const drop = new Set(['eXIf', 'tEXt', 'iTXt', 'zTXt']);
  const out = [bytes.subarray(0, 8)];
  let i = 8;
  while (i + 12 <= bytes.length) {
    const len = (bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3];
    const type = String.fromCharCode(...bytes.subarray(i + 4, i + 8));
    if (len < 0 || i + 12 + len > bytes.length) break;
    if (!drop.has(type)) out.push(bytes.subarray(i, i + 12 + len));
    i += 12 + len;
    if (type === 'IEND') break;
  }
  return concat(out);
}

function stripWebp(bytes) {
  const drop = new Set(['EXIF', 'XMP ']);
  const chunks = [];
  let i = 12;
  while (i + 8 <= bytes.length) {
    const type = String.fromCharCode(...bytes.subarray(i, i + 4));
    const len = bytes[i + 4] | (bytes[i + 5] << 8) | (bytes[i + 6] << 16) | (bytes[i + 7] << 24);
    const total = 8 + len + (len % 2);
    if (len < 0 || i + total > bytes.length) break;
    if (!drop.has(type)) chunks.push(bytes.subarray(i, i + total));
    i += total;
  }
  const body = concat(chunks);
  const header = new Uint8Array(12);
  header.set(bytes.subarray(0, 4), 0); // RIFF
  const riffSize = 4 + body.length;
  header[4] = riffSize & 0xff; header[5] = (riffSize >> 8) & 0xff;
  header[6] = (riffSize >> 16) & 0xff; header[7] = (riffSize >> 24) & 0xff;
  header.set(bytes.subarray(8, 12), 8); // WEBP
  return concat([header, body]);
}

function concat(parts) {
  const total = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

// Validate one uploaded File (web File API). Returns {bytes, mimeType} with
// metadata stripped, or throws {status, code, message}.
async function validateUpload(file, label) {
  if (!file || typeof file.arrayBuffer !== 'function' || file.size === 0) return null;
  if (file.size > MAX_FILE_BYTES) {
    const e = new Error(`${label} is too large (max ${MAX_FILE_BYTES / 1024 / 1024} MB). A phone screenshot at native size is fine.`);
    e.status = 413; e.code = 'FILE_TOO_LARGE'; throw e;
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mimeType = sniffMime(bytes);
  if (!mimeType) {
    const e = new Error(`${label} doesn\u2019t look like a PNG, JPG, or WebP image.`);
    e.status = 415; e.code = 'UNSUPPORTED_IMAGE'; throw e;
  }
  return { bytes: stripMetadata(bytes, mimeType), mimeType };
}

module.exports = { validateUpload, sniffMime, stripMetadata, MAX_FILE_BYTES, MAX_FILES };
