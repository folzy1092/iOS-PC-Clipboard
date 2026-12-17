// Run: node --test tests/image-preview.test.cjs
// No server, clipboard, devices or network: synthetic state_update and fetch only.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
const settle = () => new Promise(setImmediate);
const ok = (image) => ({ ok: true, json: async () => ({ image }) });

function fakePage() {
  const events = new Map(), nodes = new Map(), requests = [];
  const node = (id) => {
    if (!nodes.has(id)) nodes.set(id, {
      style: { display: 'none' },
      removeAttribute(name) { delete this[name]; },
    });
    return nodes.get(id);
  };
  vm.runInContext(script, vm.createContext({
    document: { getElementById: node },
    io: () => ({ on(name, cb) { events.set(name, cb); } }),
    fetch(url) {
      assert.ok(url === '/get-image' || url === '/get-phone-image', 'synthetic image preview');
      return new Promise((resolve, reject) => requests.push({ url, resolve, reject }));
    },
  }));
  function state(fields) { events.get('state_update')({ updated_at: 0, ...fields }); }
  return { node, state, requests };
}

test('an older PC image response cannot overwrite a newer preview', async () => {
  const p = fakePage();
  p.state({ has_pc_image: true, last_img_hash: 'old-fixture' });
  p.state({ has_pc_image: true, last_img_hash: 'new-fixture' });
  p.requests[1].resolve(ok('bmV3'));
  await settle();
  p.requests[0].resolve(ok('b2xk'));
  await settle();
  assert.equal(p.node('pcImg').src, 'data:image/png;base64,bmV3');
  assert.equal(p.node('pcImgDownload').href, 'data:image/png;base64,bmV3');
});

test('an image cleared while in flight stays hidden and its link stays cleared', async () => {
  const p = fakePage();
  p.state({ has_pc_image: true, last_img_hash: 'fixture' });
  p.requests[0].resolve(ok('bmV3'));
  await settle();
  assert.equal(p.node('pcImgSection').style.display, 'block');
  p.state({ has_pc_image: true, last_img_hash: 'second-fixture' });
  p.state({ has_pc_image: false });
  p.requests[1].resolve(ok('b2xk'));
  await settle();
  assert.equal(p.node('pcImgSection').style.display, 'none');
  assert.equal(p.node('pcImg').src, undefined);
  assert.equal(p.node('pcImgDownload').href, undefined);
});

test('a failed phone preview is retried on the next state; duplicate events do not multiply requests', async () => {
  const p = fakePage(), image = { has_phone_image: true, last_phone_img_hash: 'fixture' };
  p.state(image);
  p.state(image);
  assert.equal(p.requests.length, 1);
  p.requests[0].resolve({ ok: false });
  await settle();
  p.state(image);
  assert.equal(p.requests.length, 2);
  p.requests[1].resolve(ok('bmV3'));
  await settle();
  p.state(image);
  assert.equal(p.requests.length, 2);
  assert.equal(p.node('phoneImg').src, 'data:image/png;base64,bmV3');
});
