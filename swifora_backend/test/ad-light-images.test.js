// Light ad pictures (the owner, 2026-12-21: the app banner waited for each
// picture): the dashboard sends every ad picture as a JPEG at most 1600 px
// wide, unless that is not smaller; GIFs and failures go up unchanged.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const main = fs.readFileSync(path.join(__dirname, '..', 'src/public/js/main.js'), 'utf8').replace(/\r\n/g, '\n');

function fnIn(name) {
  const match = main.match(new RegExp(`(?:async )?function ${name}\\([\\s\\S]*?\\n\\}\\n`));
  assert.ok(match, name);
  return match[0];
}

function harness({ width = 2400, height = 1080, outBytes = 100, fail = false } = {}) {
  const drawn = [];
  const context = {
    File, Blob, Promise, Math, String, Date,
    createImageBitmap: async () => {
      if (fail) throw new Error('bad image');
      return { width, height, close() {} };
    },
    document: {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ({ fillRect: () => {}, drawImage: (_b, x, y, w, h) => drawn.push([w, h]), set fillStyle(v) { drawn.push(v); } }),
        toBlob(done, type, quality) { done(new Blob([new Uint8Array(outBytes)], { type })); drawn.push(quality); },
      }),
    },
  };
  vm.createContext(context);
  vm.runInContext([
    main.match(/const AD_IMAGE_MAX_WIDTH = \d+;/)[0],
    main.match(/const AD_IMAGE_JPEG_QUALITY = [\d.]+;/)[0],
    fnIn('lightAdImage'),
    fnIn('lightAdImages'),
  ].join('\n'), context);
  return { context, drawn };
}

const png = (bytes = 900000, name = 'ShamAd2.png', type = 'image/png') => new File([new Uint8Array(bytes)], name, { type });

test('a heavy PNG goes up as a light JPEG, 1600 px wide at most', async () => {
  const { context, drawn } = harness({ width: 2400, height: 1080, outBytes: 140000 });
  context.input = [png()];
  const [out] = await vm.runInContext('lightAdImages(input)', context);
  assert.equal(out.type, 'image/jpeg');
  assert.equal(out.name, 'ShamAd2.jpg');
  assert.equal(out.size, 140000);
  assert.ok(drawn.some((d) => Array.isArray(d) && d[0] === 1600 && d[1] === 720), JSON.stringify(drawn));
  assert.ok(drawn.includes('#ffffff'), 'see-through parts get a white back');
  assert.ok(drawn.includes(0.85));
});

test('a picture already small enough keeps its size', async () => {
  const { context, drawn } = harness({ width: 1200, height: 540, outBytes: 50 });
  context.input = [png(200000, 'a.jpg', 'image/jpeg')];
  const [out] = await vm.runInContext('lightAdImages(input)', context);
  assert.equal(out.size, 50);
  assert.ok(drawn.some((d) => Array.isArray(d) && d[0] === 1200 && d[1] === 540));
});

test('no gain, a GIF, or a failure: the original goes up', async () => {
  let h = harness({ outBytes: 999999 });
  h.context.input = [png(1000, 'small.png')];
  assert.equal((await vm.runInContext('lightAdImages(input)', h.context))[0].name, 'small.png');

  h = harness();
  h.context.input = [png(5000, 'moving.gif', 'image/gif')];
  assert.equal((await vm.runInContext('lightAdImages(input)', h.context))[0].type, 'image/gif');

  h = harness({ fail: true });
  h.context.input = [png(5000, 'broken.png')];
  assert.equal((await vm.runInContext('lightAdImages(input)', h.context))[0].name, 'broken.png');
});

test('the ad form sends the light pictures', () => {
  assert.match(main, /const lightFiles = await lightAdImages\(imageFiles\);\n\s+lightFiles\.forEach\(\(file\) => payload\.append\('images', file\)\);/);
});
