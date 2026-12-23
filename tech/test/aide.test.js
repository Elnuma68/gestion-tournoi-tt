const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { servir } = require('./preparation');

const PUBLIC = path.join(__dirname, '..', 'src', 'public');

test('le guide illustre : images presentes, ancres valides, aide detaillee accessible', async () => {
  const locals = { phaseActif: null, groupeActif: null, versionApp: 'test', anneeCopyright: 2026 };
  await servir('/aide', require('../src/routes/aide'), locals, async (envoyer, lire) => {
    const guide = await lire('/aide');
    const images = [...guide.matchAll(/<img src="([^"]+)"/g)].map((m) => m[1]);
    assert.ok(images.length > 10);
    images.forEach((image) => assert.ok(fs.existsSync(path.join(PUBLIC, image)), image));
    [...guide.matchAll(/href="#([^"]+)"/g)].forEach(([, ancre]) => assert.ok(guide.includes(`id="${ancre}"`), ancre));

    const [, page, ancre] = guide.match(/href="(\/aide\/detail)#([^"]+)"/);
    assert.ok((await lire(page)).includes(`id="${ancre}"`));
  });
});
