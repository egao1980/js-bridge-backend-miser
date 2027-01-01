// octets.js -- The tests of octet vectors beside the JSON value, for run.js.
'use strict';

const assert = require('node:assert/strict');

const MiB = 1 << 20;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Octet I of vector K, as world.lisp makes them.
function pattern(length, k = 0) {
  const bytes = new Uint8Array(length);
  for (let i = 0; i < length; i++) bytes[i] = 7 * i + k;
  return bytes;
}

function isPattern(bytes, length, k = 0) {
  assert.ok(bytes instanceof Uint8Array);
  assert.equal(bytes.length, length);
  assert.equal(Buffer.compare(bytes, pattern(length, k)), 0, 'the octets differ');
}

// What world.lisp says of a vector.
function described(bytes) {
  const sample = [];
  for (let i = 0; i < bytes.length; i += Math.ceil(bytes.length / 64)) sample.push(bytes[i]);
  if (bytes.length) sample.push(bytes.at(-1));
  return { length: bytes.length, sample };
}

// Make the memory grow, which replaces its buffer: a view made before is empty after it.
function grow(miser) {
  const before = miser.HEAPU8;
  const block = miser._malloc(before.length + MiB);
  assert.notEqual(block, 0);
  miser._free(block);
  assert.equal(before.length, 0, 'the old view is detached');
  assert.ok(miser.HEAPU8.length > 0);
}

// What console.warn gets while RUN runs.
async function warningsOf(run) {
  const { warn } = console;
  const calls = [];
  console.warn = Object.assign((line) => calls.push(line), { calls });
  try { await run(); } finally { console.warn = warn; }
  return calls;
}

module.exports = (load) => ({
  async 'octets: both ways, none, one, several, an empty one'({ op, bridge, miser }) {
    assert.equal(op('moves-octets'), true);
    for (const lengths of [[], [0], [1], [3, 0, 1000], [MiB], Array(40).fill(9)]) {
      let own;
      bridge.register('echo', (args, call) => {
        assert.deepEqual(call.octets.map((bytes) => bytes.length), lengths);
        call.octets.forEach((bytes, k) => isPattern(bytes, lengths[k], k));
        own = call.octets.every((bytes) => bytes.buffer !== miser.HEAPU8.buffer);
        return bridge.withOctets(args, call.octets);
      });
      const { value, octets, sent } = op('octets', { fn: 'echo', args: { a: 1 }, lengths });
      assert.deepEqual(value, { a: 1 });
      assert.deepEqual(octets, lengths.map((length, k) => described(pattern(length, k))));
      assert.deepEqual(sent, octets);
      assert.equal(own, true);
      assert.equal(bridge.keptOctets(), 0);
    }
  },

  async 'octets: a function has copies, and may keep and change them'({ op, bridge }) {
    let kept;
    bridge.register('keep', (args, call) => { [kept] = call.octets; return null; });
    op('octets', { fn: 'keep', lengths: [1000] });
    for (let i = 0; i < 5; i++) op('octets', { fn: 'config.get', lengths: [MiB] }); // the heap is used again
    isPattern(kept, 1000);
    bridge.register('wipe', (args, call) => { call.octets[0].fill(0); return null; });
    assert.deepEqual(op('octets', { fn: 'wipe', lengths: [1000] }).sent, [described(pattern(1000))]);
  },

  async 'octets: an ArrayBuffer and other views; anything else is an error'({ op, bridge }) {
    const bytes = pattern(16);
    let result;
    bridge.register('give', () => bridge.withOctets(null, result));
    for (result of [[bytes.buffer], [new DataView(bytes.buffer)], [new Uint16Array(bytes.buffer)], [Buffer.from(bytes)]]) {
      assert.deepEqual(op('octets', { fn: 'give' }).octets, [described(bytes)]);
    }
    for (result of [['text'], [[1, 2]], [null], 7]) {
      assert.equal(op('octets', { fn: 'give' }).name, 'TypeError');
    }
    assert.equal(bridge.keptOctets(), 0);
  },

  async 'octets: the memory grows during the call'({ op, bridge, miser }) {
    let calls = 0;
    bridge.register('grows', (args, call) => {
      if (calls++ < 3) grow(miser);
      isPattern(call.octets[0], 5000);
      return bridge.withOctets(null, [pattern(7000, 3), ...call.octets]);
    });
    for (let i = 0; i < 4; i++) {
      assert.deepEqual(op('octets', { fn: 'grows', lengths: [5000] }).octets,
                       [described(pattern(7000, 3)), described(pattern(5000))]);
    }
    assert.equal(calls, 4);
  },

  async 'octets: the memory grows between a later result and its message'({ op, bridge, miser }) {
    bridge.register('grows.later', async (args, call) => {
      call.emit(1, { more: true, octets: [pattern(3000, 1)] });
      grow(miser);
      return bridge.withOctets(2, call.octets);
    });
    op('call-later', { fn: 'grows.later', key: 'g', lengths: [MiB] });
    await sleep(20);
    assert.deepEqual(op('results'), [['g', 1, [described(pattern(3000, 1))]], ['g', 2, [described(pattern(MiB))]]]);
  },

  async 'octets: the memory grows when Lisp makes the vectors of the answer'({ op, bridge, miser }) {
    const big = pattern(64 * MiB, 5);
    let before;
    bridge.register('big', () => { before = miser.HEAPU8; return bridge.withOctets(null, [big, pattern(10, 6)]); });
    assert.deepEqual(op('octets', { fn: 'big' }).octets, [described(big), described(pattern(10, 6))]);
    assert.equal(before.length, 0, 'it grew after the function returned');
  },

  async 'octets: 16 and 64 MiB both ways'({ op, bridge }) {
    bridge.register('echo', (args, call) => bridge.withOctets(null, call.octets));
    for (const length of [16 * MiB, 64 * MiB]) {
      const { octets } = op('octets', { fn: 'echo', lengths: [length] });
      assert.deepEqual(octets, [described(pattern(length))]);
    }
  },

  async 'octets: a failure leaves nothing behind'({ op, bridge, miser }) {
    bridge.register('fails', () => { throw new RangeError('no'); });
    bridge.register('unprintable', (args, call) => bridge.withOctets(1n, call.octets));
    const failing = () => {
      assert.equal(op('octets', { fn: 'fails', lengths: [MiB] }).name, 'RangeError');
      assert.equal(op('octets', { fn: 'absent', lengths: [MiB] }).condition, 'JS-FUNCTION-MISSING');
      assert.equal(op('octets', { fn: 'unprintable', lengths: [MiB] }).name, 'TypeError');
      assert.equal(op('call-later', { fn: 'fails', lengths: [MiB], key: 'x' }).name, 'RangeError');
      assert.equal(bridge.keptOctets(), 0);
    };
    for (let i = 0; i < 10; i++) failing();
    const before = miser.HEAPU8.length;
    for (let i = 0; i < 40; i++) failing(); // 160 MiB
    assert.ok(miser.HEAPU8.length <= before + 16 * MiB, `from ${before} to ${miser.HEAPU8.length}`);
    assert.deepEqual([op('pending'), bridge.openCalls()], [[], []]);
  },

  async 'octets: many calls do not fill the memory'({ op, bridge, miser }) {
    bridge.register('echo', (args, call) => bridge.withOctets(null, call.octets));
    for (let i = 0; i < 20; i++) op('octets', { fn: 'echo', lengths: [MiB] });
    const before = miser.HEAPU8.length;
    for (let i = 0; i < 100; i++) op('octets', { fn: 'echo', lengths: [MiB] });
    assert.ok(miser.HEAPU8.length <= before + 16 * MiB, `from ${before} to ${miser.HEAPU8.length}`);
  },

  // A full heap is a storage condition, which is no ERROR: it leaves HANDLE-MESSAGE, the VM's
  // call throws it, and the world goes on. wasm32 has at most 2 GiB in this VM.
  async 'octets: an answer Lisp has no room for is forgotten, and Lisp goes on'({ op, bridge }) {
    const exhausted = (run) => {
      try { run(); } catch (error) {
        assert.match(error.message, /heap is exhausted/);
        assert.equal(error.ended, false);
        return true;
      }
      return false;
    };
    let held = 0;
    while (held < 8 && !exhausted(() => op('keep', 256 * MiB))) held++;
    assert.ok(held >= 4 && held < 8, `${held} vectors of 256 MiB`);
    bridge.register('big', () => bridge.withOctets(null, [new Uint8Array(512 * MiB)]));
    assert.ok(exhausted(() => op('octets', { fn: 'big' })));
    assert.equal(bridge.keptOctets(), 0);
    op('keep', 0);
    bridge.register('small', () => bridge.withOctets(null, [pattern(10)]));
    assert.deepEqual(op('octets', { fn: 'small' }).octets, [described(pattern(10))]);
  },

  async 'octets: a stream with vectors in each result'({ op, bridge }) {
    bridge.register('chunks', async (n, call) => {
      for (let i = 0; i < n; i++) {
        call.emit(i, { more: true, octets: [pattern(100 * i, i), pattern(5, i)] });
        if (i % 2) await sleep(1);
      }
    });
    op('call-later', { fn: 'chunks', args: 5, key: 's' });
    while (op('pending').length) await sleep(5);
    assert.deepEqual(op('results'), [
      ...[0, 1, 2, 3, 4].map((i) => ['s', i, [described(pattern(100 * i, i)), described(pattern(5, i))]]),
      ['s', null]]);
    assert.equal(bridge.keptOctets(), 0);
  },

  async 'octets: canceled and stale results are forgotten'({ op, bridge, miser }) {
    bridge.register('emits', (args, call) => { call.emit(1, { more: true, octets: [pattern(MiB)] }); }, { async: true });
    const id = op('call-later', { fn: 'emits', key: 'x' });
    assert.equal(bridge.keptOctets(), MiB);
    op('cancel', id);
    assert.equal(bridge.keptOctets(), 0);
    op('call-later', { fn: 'emits', key: 'y' });
    bridge.connect((text) => miser.call('bridge-world:entry', text.replace(/"id":\d+/, '"id":999'))); // nobody's
    await sleep(5);
    assert.deepEqual([op('results'), bridge.keptOctets()], [[], 0]);
  },

  async 'octets: without the VM they are base64, arrive all the same, and one warning says so'({ world }) {
    const { op, bridge, messages } = await load(world, {
      vm: (bridge, createMiser) => createMiser({ hostFunctions: bridge.hostFunctions }),
    });
    const warnings = await warningsOf(async () => {
      assert.equal(op('moves-octets'), false);
      bridge.register('echo', (args, call) => {
        call.octets.forEach((bytes, k) => isPattern(bytes, [300, 0, 1][k], k));
        return bridge.withOctets(args, call.octets);
      });
      op('octets', { fn: 'echo', args: 1, lengths: [] });
      assert.deepEqual(console.warn.calls, [], 'no octets, no warning');
      const want = [pattern(300), pattern(0, 1), pattern(1, 2)].map(described);
      assert.deepEqual(op('octets', { fn: 'echo', args: 1, lengths: [300, 0, 1] }).octets, want);
      assert.equal(console.warn.calls.length, 1);
      op('call-later', { fn: 'echo', args: 1, key: 'l', lengths: [300, 0, 1] });
      await sleep(5);
      assert.deepEqual(op('results'), [['l', 1, want]]);
      assert.equal(typeof messages[0].octets[0], 'string');
      assert.equal(bridge.keptOctets(), 0);
    });
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /base64.*vmOptions.*attach/);
  },

  async 'octets: the warning comes for octets that only JavaScript sends, too'({ world }) {
    const { op, bridge } = await load(world, {
      vm: (bridge, createMiser) => createMiser({ hostFunctions: bridge.hostFunctions }),
    });
    const warnings = await warningsOf(async () => {
      bridge.register('give', () => bridge.withOctets(null, [pattern(10)]));
      for (let i = 0; i < 3; i++) assert.deepEqual(op('octets', { fn: 'give' }).octets, [described(pattern(10))]);
    });
    assert.equal(warnings.length, 1);
  },

  async 'octets: a VM from vmOptions needs no attach, and keeps its other options'({ world }) {
    const lines = [];
    const options = { print: (line) => lines.push(line), hostFunctions: { mine: () => 'yes', 'js-bridge': null } };
    let given;
    const { op, bridge, miser } = await load(world, {
      vm: (bridge, createMiser) => createMiser(given = bridge.vmOptions(options)),
    });
    assert.equal(miser, given, 'createMiser makes the object it is given the VM');
    assert.deepEqual(Object.keys(options.hostFunctions), ['mine', 'js-bridge'], 'the options are not changed');
    assert.equal(options.hostFunctions['js-bridge'], null);
    assert.equal(miser.print, options.print);
    assert.equal(miser.hostFunctions.mine(), 'yes');
    const warnings = await warningsOf(async () => {
      assert.equal(op('moves-octets'), true);
      bridge.register('echo', (args, call) => bridge.withOctets(args, call.octets));
      assert.deepEqual(op('octets', { fn: 'echo', lengths: [1000] }).octets, [described(pattern(1000))]);
      grow(miser);
      assert.deepEqual(op('octets', { fn: 'echo', lengths: [1000] }).octets, [described(pattern(1000))]);
    });
    assert.deepEqual(warnings, []);
  },

  async 'octets: attach is for a VM that was made without vmOptions'({ world }) {
    const { op, bridge, miser } = await load(world, {
      vm: async (bridge, createMiser) => bridge.attach(await createMiser({ hostFunctions: bridge.hostFunctions })),
    });
    assert.equal(op('moves-octets'), true);
    assert.equal(bridge.attach(miser), miser);
    assert.throws(() => bridge.attach({}), /HEAPU8/);
    assert.equal(op('moves-octets'), true);
  },
});
