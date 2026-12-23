import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import gifencPkg from 'gifenc';
const { GIFEncoder, quantize, applyPalette } = gifencPkg;

test('gifenc encodes animated RGBA frames into valid looping GIF89a bytes', () => {
  const width = 16;
  const height = 16;
  const gif = GIFEncoder();

  for (let frame = 0; frame < 4; frame++) {
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      rgba[i * 4] = frame * 60;
      rgba[i * 4 + 1] = 120;
      rgba[i * 4 + 2] = 255 - frame * 50;
      rgba[i * 4 + 3] = 255;
    }
    const palette = quantize(rgba, 64, { format: 'rgb565' });
    const indexed = applyPalette(rgba, palette, 'rgb565');
    gif.writeFrame(indexed, width, height, {
      palette,
      delay: 80,
      repeat: frame === 0 ? 0 : undefined,
    });
  }
  gif.finish();
  const bytes = gif.bytes();

  // Check GIF89a header signature
  const header = Buffer.from(bytes.slice(0, 6)).toString('ascii');
  assert.equal(header, 'GIF89a');
  // Check NETSCAPE2.0 looping application extension
  const rawAscii = Buffer.from(bytes).toString('latin1');
  assert.ok(rawAscii.includes('NETSCAPE2.0'), 'GIF should include infinite loop NETSCAPE2.0 block');
  // Check GIF trailer byte (0x3B)
  assert.equal(bytes[bytes.length - 1], 0x3b);
});

test('ZIP STORE archive builder creates standard archive verified by Python zipfile', async () => {
  const ts = (await import('typescript')).default;
  const source = fs.readFileSync(
    new URL('../src/services/zipBuilder.ts', import.meta.url),
    'utf8'
  );
  assert.ok(source.includes('0x04034b50'));
  assert.ok(source.includes('0x02014b50'));
  assert.ok(source.includes('0x06054b50'));

  const tmpJs = path.join(os.tmpdir(), `xsave_zip_test_${Date.now()}.mjs`);
  const tmpZip = path.join(os.tmpdir(), `xsave_zip_out_${Date.now()}.zip`);

  const transpiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  fs.writeFileSync(tmpJs, transpiled.outputText, 'utf8');

  try {
    const { buildZipBytes, crc32 } = await import(`file://${tmpJs}`);
    assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);

    const zipBytes = buildZipBytes([
      { name: '图片_01.txt', data: new TextEncoder().encode('hello xsave photo') },
      { name: 'video_02.bin', data: new Uint8Array([0, 1, 2, 3, 255, 254]) },
    ]);
    fs.writeFileSync(tmpZip, zipBytes);

    const verified = execFileSync(
      'python3',
      [
        '-c',
        `import zipfile, json; z=zipfile.ZipFile(${JSON.stringify(tmpZip)}); assert z.testzip() is None; print(json.dumps({n: len(z.read(n)) for n in z.namelist()}))`,
      ],
      { encoding: 'utf8' }
    ).trim();

    const parsed = JSON.parse(verified);
    assert.equal(parsed['图片_01.txt'], 17);
    assert.equal(parsed['video_02.bin'], 6);
  } finally {
    fs.rmSync(tmpJs, { force: true });
    fs.rmSync(tmpZip, { force: true });
  }
});
