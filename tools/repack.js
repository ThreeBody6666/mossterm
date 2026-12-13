#!/usr/bin/env node
/**
 * 重打包 Codex Mobile APK（不依赖 apktool / aapt2 反编译）。
 *
 * 做三件事：
 *  1. 二进制 AXML 补丁：versionName / versionCode
 *  2. 替换 assets/www/*（含新增 acp-bridge.mjs）
 *  3. 替换 classes2.dex（CodexShellXX 独占该 dex，见 BUILD-REPORT.md）
 *
 * 其余条目按原始压缩方式逐字节复制，不重编码（避免动到 resources.arsc /
 * 已压缩的 rootfs），压缩方法保持 stored/deflate 原样，之后交给 zipalign。
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const [, , srcApk, outApk, wwwDir, newDex, versionName, versionCodeStr] = process.argv;
if (!srcApk || !outApk || !wwwDir || !newDex) {
  console.error('usage: node repack.js <src.apk> <out.apk> <wwwDir> <newClasses2.dex> [versionName] [versionCode]');
  process.exit(2);
}

/* ───────────────────────── zip 读取 ───────────────────────── */

function readZip(buf) {
  // 找 EOCD
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('EOCD not found');
  const total = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOff = buf.readUInt32LE(eocd + 16);
  const entries = [];
  let p = cdOff;
  for (let i = 0; i < total; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad central dir at ' + p);
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28);
    const elen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const lho = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    entries.push({ name, method, crc, csize, usize, lho, flags });
    p += 46 + nlen + elen + clen;
  }
  // 定位每条目的数据起点
  for (const e of entries) {
    if (buf.readUInt32LE(e.lho) !== 0x04034b50) throw new Error('bad local header: ' + e.name);
    const nlen = buf.readUInt16LE(e.lho + 26);
    const elen = buf.readUInt16LE(e.lho + 28);
    e.dataOff = e.lho + 30 + nlen + elen;
    e.raw = buf.subarray(e.dataOff, e.dataOff + e.csize);
  }
  return entries;
}

/* ───────────────────────── zip 写入 ───────────────────────── */

function crc32(buf) {
  let c;
  const table = crc32.table || (crc32.table = (() => {
    const t = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c;
    }
    return t;
  })());
  let crc = -1;
  for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xFF];
  return (crc ^ -1) >>> 0;
}

function writeZip(outPath, items) {
  const chunks = [];
  const central = [];
  let offset = 0;
  const now = new Date();
  const dosTime = ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)) & 0xFFFF;
  const dosDate = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xFFFF;

  for (const it of items) {
    const nameBuf = Buffer.from(it.name, 'utf8');
    const data = it.data;
    const method = it.method;              // 0 = stored, 8 = deflate
    const body = method === 0 ? data : zlib.deflateRawSync(data, { level: 6 });
    const crc = crc32(data);
    const flags = 0x0800;                  // UTF-8 文件名

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(flags, 6);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(dosTime, 10);
    lh.writeUInt16LE(dosDate, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(body.length, 18);
    lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);

    chunks.push(lh, nameBuf, body);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(flags, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt16LE(dosTime, 12);
    cd.writeUInt16LE(dosDate, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(body.length, 20);
    cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE(0, 38);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, nameBuf);

    offset += lh.length + nameBuf.length + body.length;
  }

  const cdBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(items.length, 8);
  eocd.writeUInt16LE(items.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  fs.writeFileSync(outPath, Buffer.concat([...chunks, cdBuf, eocd]));
}

/* ───────────────────────── AXML ───────────────────────── */

const RES_STRING_POOL_TYPE = 0x0001;
const RES_XML_TYPE = 0x0003;

function patchAxm(buf, versionName, versionCode) {
  if (buf.readUInt16LE(0) !== RES_XML_TYPE) throw new Error('not AXML');
  const xmlSize = buf.readUInt32LE(4);

  // 第一个子 chunk 必然是 string pool
  const sp = 8;
  if (buf.readUInt16LE(sp) !== RES_STRING_POOL_TYPE) throw new Error('no string pool');
  const spHeaderSize = buf.readUInt16LE(sp + 2);
  const spSize = buf.readUInt32LE(sp + 4);
  const strCount = buf.readUInt32LE(sp + 8);
  const styleCount = buf.readUInt32LE(sp + 12);
  const spFlags = buf.readUInt32LE(sp + 16);
  const stringsStart = buf.readUInt32LE(sp + 20);
  const stylesStart = buf.readUInt32LE(sp + 24);
  const isUtf8 = (spFlags & 0x100) !== 0;

  const offsets = [];
  for (let i = 0; i < strCount; i++) offsets.push(buf.readUInt32LE(sp + spHeaderSize + i * 4));

  const dataBase = sp + stringsStart;
  const decode = (off) => {
    let p = dataBase + off;
    if (isUtf8) {
      // utf16 length (varint), then utf8 length (varint)
      let n = buf[p++];
      if (n & 0x80) { n = ((n & 0x7F) << 8) | buf[p++]; }
      let n2 = buf[p++];
      if (n2 & 0x80) { n2 = ((n2 & 0x7F) << 8) | buf[p++]; }
      return buf.toString('utf8', p, p + n2);
    }
    let n = buf.readUInt16LE(p); p += 2;
    if (n & 0x8000) { n = ((n & 0x7FFF) << 16) | buf.readUInt16LE(p); p += 2; }
    return buf.toString('utf16le', p, p + n * 2);
  };
  const encode = (s) => {
    if (isUtf8) {
      const b = Buffer.from(s, 'utf8');
      const lenBytes = (n) => n < 0x80 ? Buffer.from([n]) : Buffer.from([(n >> 8) | 0x80, n & 0xFF]);
      // 这里 code-unit 长度用 UTF-16 计，简化：取 utf16 长度
      const u16 = Buffer.from(s, 'utf16le').length / 2;
      return Buffer.concat([lenBytes(u16), lenBytes(b.length), b, Buffer.from([0])]);
    }
    const b = Buffer.from(s, 'utf16le');
    const n = b.length / 2;
    const head = n < 0x8000 ? Buffer.from([n & 0xFF, (n >> 8) & 0xFF]) : Buffer.from([((n >> 16) & 0x7F) | 0x80, (n >> 8) & 0xFF, n & 0xFF, 0]);
    return Buffer.concat([head, b, Buffer.from([0, 0])]);
  };

  const strings = [];
  for (let i = 0; i < strCount; i++) strings.push(decode(offsets[i]));

  const changes = [];
  if (versionName) {
    const idx = strings.indexOf('0.2.73');
    if (idx < 0) {
      // 退一步：找形如 x.y.z 的那条
      const cand = strings.findIndex((s) => /^\d+\.\d+\.\d+$/.test(s));
      if (cand < 0) throw new Error('versionName string not found');
      strings[cand] = versionName;
      changes.push(`versionName[${cand}] -> ${versionName}`);
    } else {
      strings[idx] = versionName;
      changes.push(`versionName[${idx}] -> ${versionName}`);
    }
  }

  // 重建 string data
  const parts = [];
  const newOffsets = [];
  let cur = 0;
  for (const s of strings) {
    newOffsets.push(cur);
    const b = encode(s);
    parts.push(b);
    cur += b.length;
  }
  // 4 字节对齐
  while (cur % 4 !== 0) { parts.push(Buffer.from([0])); cur++; }
  const strData = Buffer.concat(parts);

  const newSpSize = spHeaderSize + strCount * 4 + styleCount * 4 + strData.length;
  const spBuf = Buffer.alloc(newSpSize);
  spBuf.writeUInt16LE(RES_STRING_POOL_TYPE, 0);
  spBuf.writeUInt16LE(spHeaderSize, 2);
  spBuf.writeUInt32LE(newSpSize, 4);
  spBuf.writeUInt32LE(strCount, 8);
  spBuf.writeUInt32LE(styleCount, 12);
  spBuf.writeUInt32LE(spFlags, 16);
  spBuf.writeUInt32LE(spHeaderSize + strCount * 4 + styleCount * 4, 20);  // stringsStart
  spBuf.writeUInt32LE(stylesStart === 0 ? 0 : newSpSize, 24);
  for (let i = 0; i < strCount; i++) spBuf.writeUInt32LE(newOffsets[i], spHeaderSize + i * 4);
  strData.copy(spBuf, spHeaderSize + strCount * 4 + styleCount * 4);

  const head = buf.subarray(0, 8);
  const tail = buf.subarray(sp + spSize, xmlSize);
  const out = Buffer.concat([head, spBuf, tail]);
  out.writeUInt32LE(out.length, 4);   // 修正外层 XML chunk size

  // versionCode：在 manifest 起始元素的属性里就地改 32 位整数
  if (versionCode) {
    const RES_XML_START_ELEMENT = 0x0102;
    let p = 8 + newSpSize;
    while (p + 8 <= out.length) {
      const type = out.readUInt16LE(p);
      const sz = out.readUInt32LE(p + 4);
      if (sz <= 0) break;
      if (type === RES_XML_START_ELEMENT) {
        // ResXMLTree_node: chunkHdr(8) + lineNumber(4) + comment(4) = 16
        // ResXMLTree_attrExt: ns(4) + name(4) + attributeStart(2) + attributeSize(2)
        //                     + attributeCount(2) + idIndex(2) + classIndex(2) + styleIndex(2)
        const ext = p + 16;
        const attrStart = out.readUInt16LE(ext + 8);
        const attrSize = out.readUInt16LE(ext + 10);
        const attrCount = out.readUInt16LE(ext + 12);
        let ap = ext + attrStart;
        for (let i = 0; i < attrCount; i++) {
          const nameIdx = out.readUInt32LE(ap + 4);
          const nm = strings[nameIdx];
          if (nm === 'versionCode' || nm === 'versionCodeMajor') {
            out.writeUInt32LE(versionCode, ap + 16);       // typedValue.data
            changes.push(`${nm} -> ${versionCode}`);
          }
          ap += attrSize;
        }
        break;   // 只改 manifest 根元素
      }
      p += sz;
    }
  }

  return { buf: out, changes };
}

/* ───────────────────────── main ───────────────────────── */

const src = fs.readFileSync(srcApk);
const entries = readZip(src);
console.log('entries:', entries.length);

const replace = new Map();

// 1) manifest
{
  const e = entries.find((x) => x.name === 'AndroidManifest.xml');
  const raw = e.method === 0 ? e.raw : zlib.inflateRawSync(e.raw);
  const { buf, changes } = patchAxm(raw, versionName || null, versionCodeStr ? Number(versionCodeStr) : 0);
  replace.set('AndroidManifest.xml', { data: buf, method: e.method });
  console.log('AXML:', changes.join(', ') || 'no change');
}

// 2) assets/www
{
  const files = fs.readdirSync(wwwDir).filter((f) => {
    const st = fs.statSync(path.join(wwwDir, f));
    return st.isFile();
  });
  const want = new Set(['index.html', 'app.js', 'app.css', 'acp-bridge.mjs']);
  for (const f of files) {
    if (!want.has(f)) continue;
    const data = fs.readFileSync(path.join(wwwDir, f));
    const old = entries.find((x) => x.name === 'assets/www/' + f);
    // HTML/CSS/JS 用 deflate（体积小很多）；.mjs 同样
    replace.set('assets/www/' + f, { data, method: 8 });
    console.log('www:', f, data.length, 'bytes', old ? '(replace)' : '(new)');
  }
}

// 3) classes2.dex
{
  const data = fs.readFileSync(newDex);
  const old = entries.find((x) => x.name === 'classes2.dex');
  if (!old) throw new Error('classes2.dex not found in source apk');
  replace.set('classes2.dex', { data, method: 8 });
  console.log('dex: classes2.dex', old.usize, '->', data.length);
}

// 组装
const DROP = /^META-INF\/(MANIFEST\.MF|[^/]+\.(SF|RSA|DSA|EC))$/i;
const items = entries.filter((e) => !DROP.test(e.name)).map((e) => {
  if (replace.has(e.name)) {
    const r = replace.get(e.name);
    return { name: e.name, data: r.data, method: r.method };
  }
  // 原样保留：按原压缩方式解压再按同方式写回，避免误改
  const rawData = e.method === 0 ? Buffer.from(e.raw) : zlib.inflateRawSync(e.raw);
  return { name: e.name, data: rawData, method: e.method };
});

// 新增但原包没有的
for (const [name, r] of replace) {
  if (!entries.some((e) => e.name === name)) {
    items.push({ name, data: r.data, method: r.method });
    console.log('added:', name);
  }
}

writeZip(outApk, items);
console.log('written:', outApk, fs.statSync(outApk).size, 'bytes');
