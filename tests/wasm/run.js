// run.js -- Tests of the bridge on Miser's VM for a web worker, under Node.js.
//
//   node run.js miser-worker.js WORLD.mir...
//
// world.lisp has the operations these tests call; run.sh builds the worlds. The tests of
// octets are in octets.js.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const [vm, ...worlds] = process.argv.slice(2);
const createMiser = require(path.resolve(vm));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A worker's worth of state: a new jsBridge, a new VM with the world. VM makes the VM for
// jsBridge; this one lets it use the VM's memory.
const withOptions = (bridge) => createMiser(bridge.vmOptions());
async function load(world, { vm = withOptions } = {}) {
  for (const file of ['js-bridge.js', 'web-worker.js']) {
    const full = path.join(__dirname, '../../js', file);
    delete require.cache[full];
    require(full);
  }
  const miser = await vm(jsBridge, createMiser);
  miser.boot(fs.readFileSync(world));
  assert.equal(miser.call('bridge-world:start', ''), 'miser');
  const messages = []; // the results Lisp got
  const deliver = (text) => {
    messages.push(JSON.parse(text));
    return miser.call('bridge-world:entry', text);
  };
  jsBridge.connect(deliver);
  const entry = (name, args) =>
    JSON.parse(miser.call('bridge-world:entry', JSON.stringify({ kind: 'call', id: 'x', op: name, args })));
  const op = (name, args) => {
    const answer = entry(name, args);
    assert.equal(answer.ok, true, JSON.stringify(answer));
    return answer.value;
  };
  return { miser, entry, op, messages, deliver, world, bridge: jsBridge, host: webWorkerHost };
}

const tests = {
  async 'a call: arguments in, the value back'({ op, bridge }) {
    bridge.register('echo', (args) => args);
    for (const value of [null, true, 1.5, 'π 🙂 "\n', [1, ['a']], { a: { b: [] } }, 'x'.repeat(500_000)]) {
      assert.deepEqual(op('call', { fn: 'echo', args: value }), value);
    }
    bridge.register('nothing', () => undefined);
    assert.equal(op('call', { fn: 'nothing' }), null);
  },

  async 'what a function throws is a js-call-error, and use-value answers for it'({ op, bridge }) {
    bridge.register('fails', () => { throw new TypeError('not today'); });
    bridge.register('throws-text', () => { throw 'plain'; });
    assert.deepEqual(op('call', { fn: 'fails' }),
                     { condition: 'JS-CALL-ERROR', function: 'fails', name: 'TypeError', message: 'not today' });
    assert.equal(op('call', { fn: 'throws-text' }).message, 'plain');
    assert.equal(op('call-or-else', { fn: 'fails', else: 7 }), 7);
  },

  async 'a function that is not there is js-function-missing'({ op }) {
    assert.deepEqual(op('call', { fn: 'page.print' }),
                     { condition: 'JS-FUNCTION-MISSING', function: 'page.print', name: 'FunctionMissing', message: 'no function page.print' });
    assert.equal(op('call', { fn: 'toString' }).condition, 'JS-FUNCTION-MISSING');
  },

  async 'no js-bridge.js: a js-call-error that says so'({ op, miser }) {
    const { 'js-bridge': bridgeFunction, ...others } = miser.hostFunctions;
    miser.hostFunctions = others;
    const failure = op('call', { fn: 'config.get' });
    assert.equal(failure.condition, 'JS-CALL-ERROR');
    assert.equal(failure.name, 'HOST-CALL-ERROR');
    assert.match(failure.message, /no host function has this name/);
    miser.hostFunctions = { 'js-bridge': bridgeFunction };
    assert.deepEqual(op('call', { fn: 'config.get' }), {});
  },

  async 'the registered modules find their functions'({ op, bridge }) {
    bridge.register('my.own', () => 1);
    assert.deepEqual(op('functions'), {
      present: ['config.get', 'console.log', 'my.own', 'timer.set'], missing: [],
    });
  },

  async 'a promise is a later message'({ op, bridge, messages }) {
    bridge.register('slow.double', async (n) => { await sleep(5); return 2 * n; });
    const id = op('call-later', { fn: 'slow.double', args: 21, key: 'a' });
    assert.deepEqual(op('results'), []);
    assert.deepEqual(op('pending'), [id]);
    assert.deepEqual(bridge.openCalls(), [id]);
    await sleep(30);
    assert.deepEqual(op('results'), [['a', 42]]);
    assert.deepEqual(op('pending'), []);
    assert.deepEqual(bridge.openCalls(), []);
    assert.deepEqual(messages, [{ kind: 'result', id, ok: true, value: 42, more: false }]);
  },

  async 'a rejected promise and call.fail are failed results'({ op, bridge }) {
    bridge.register('rejects', async () => { throw new RangeError('too far'); });
    bridge.register('fails.later', (args, call) => { setTimeout(() => call.fail(new Error('gone')), 1); }, { async: true });
    bridge.register('unprintable', async () => 1n);
    op('call-later', { fn: 'rejects', key: 'a' });
    await sleep(10);
    op('call-later', { fn: 'fails.later', key: 'b' });
    await sleep(20);
    op('call-later', { fn: 'unprintable', key: 'c' });
    await sleep(10);
    const [a, b, c] = op('results');
    assert.deepEqual([a, b], [['a', 'RangeError', 'too far'], ['b', 'Error', 'gone']]);
    assert.equal(c[1], 'TypeError');
    assert.deepEqual(op('pending'), []);
  },

  async 'a stream: results with more, then the last'({ op, bridge }) {
    bridge.register('count', async (n, call) => {
      for (let i = 1; i < n; i++) { call.emit(i, { more: true }); await sleep(1); }
      return n;
    });
    op('call-later', { fn: 'count', args: 4, key: 's' });
    await sleep(60);
    assert.deepEqual(op('results'), [['s', 1], ['s', 2], ['s', 3], ['s', 4]]);
    assert.deepEqual(op('pending'), []);
  },

  async 'a result at once waits until Lisp has answered'({ op, bridge }) {
    bridge.register('now', (args) => args);
    op('call-later', { fn: 'now', args: 1, key: 'n' });
    assert.deepEqual(op('results'), []);
    await sleep(5);
    assert.deepEqual(op('results'), [['n', 1]]);
  },

  async 'a call that cannot start is not pending'({ op, bridge }) {
    bridge.register('breaks', (args, call) => { call.emit('never seen', { more: true }); throw new Error('no'); }, { async: true });
    assert.equal(op('call-later', { fn: 'breaks', key: 'x' }).message, 'no');
    assert.equal(op('call-later', { fn: 'absent', key: 'x' }).condition, 'JS-FUNCTION-MISSING');
    await sleep(5);
    assert.deepEqual([op('results'), op('pending'), bridge.openCalls()], [[], [], []]);
  },

  async 'a function with later results refuses a synchronous call'({ op, bridge }) {
    bridge.register('promised', async () => { throw new Error('unseen'); });
    assert.match(op('call', { fn: 'timer.set', args: { ms: 1 } }).message, /timer\.set answers later: it needs an id/);
    assert.match(op('call', { fn: 'promised' }).message, /promised answers later/);
  },

  async 'cancel aborts the signal and drops what is queued'({ op, bridge, messages }) {
    let aborted = false;
    bridge.register('stream', (args, call) => {
      call.signal.addEventListener('abort', () => { aborted = true; });
      call.emit(1, { more: true });
    }, { async: true });
    const id = op('call-later', { fn: 'stream', key: 'x' });
    assert.equal(op('cancel', id), true);
    await sleep(5);
    assert.deepEqual([aborted, op('results'), messages, bridge.openCalls()], [true, [], [], []]);
  },

  async 'timer.set: fires once, not early; a canceled one does not'({ op, bridge, messages }) {
    const start = performance.now();
    let rang;
    const deliverAt = setInterval(() => { if (messages.length) rang ??= performance.now(); }, 1);
    op('call-later', { fn: 'timer.set', args: { ms: 30 }, key: 't' });
    const canceled = op('call-later', { fn: 'timer.set', args: { ms: 10 }, key: 'c' });
    op('cancel', canceled);
    op('call-later', { fn: 'timer.set', args: { ms: 2 ** 40 }, key: 'years' });
    await sleep(80);
    clearInterval(deliverAt);
    assert.deepEqual(op('results'), [['t', null]]);
    assert.ok(rang - start >= 29, `${rang - start} ms`);
    assert.equal(bridge.openCalls().length, 1);
    op('cancel', op('pending')[0]); // the timer of many years, or Node would wait for it
    assert.match(op('call-later', { fn: 'timer.set', args: { ms: -1 }, key: 'x' }).message, /not a number of milliseconds: -1/);
  },

  async 'console.log: the method of the level, and the page on request'({ op, host }) {
    const seen = [];
    const posted = [];
    const saved = { warn: console.warn, info: console.info };
    console.warn = (...args) => seen.push(['warn', ...args]);
    console.info = (...args) => seen.push(['info', ...args]);
    host.postRecord = (record) => posted.push(record);
    try {
      op('call', { fn: 'console.log', args: { level: 'warn', logger: 'shop', msg: 'low', fields: { left: 2 }, page: true } });
      op('call', { fn: 'console.log', args: { level: 'info', logger: 'shop', msg: 'open', fields: {}, page: false } });
    } finally {
      Object.assign(console, saved);
    }
    assert.deepEqual(seen, [['warn', 'shop: low', { left: 2 }], ['info', 'shop: open']]);
    assert.deepEqual(posted, [{ level: 'warn', logger: 'shop', msg: 'low', fields: { left: 2 }, page: true }]);
  },

  async 'config.get: what the worker was given'({ op, host }) {
    assert.deepEqual(op('call', { fn: 'config.get' }), {});
    host.config = { greeting: 'Bonjour', api: { url: 'u' } };
    assert.deepEqual(op('call', { fn: 'config.get' }), { greeting: 'Bonjour', api: { url: 'u' } });
  },

  async 'results before connect are kept'({ op, bridge, messages, deliver }) {
    bridge.connect(null);
    bridge.register('now', (args) => args);
    op('call-later', { fn: 'now', args: 1, key: 'n' });
    await sleep(5);
    assert.deepEqual(messages, []);
    bridge.connect(deliver);
    await sleep(5);
    assert.deepEqual(op('results'), [['n', 1]]);
  },

  async 'names that cannot be registered'({ bridge }) {
    for (const name of ['', 'bridge.x', undefined]) assert.throws(() => bridge.register(name, () => 1), TypeError);
    assert.throws(() => bridge.register('x', 'not a function'), TypeError);
  },

  ...require('./octets.js')(load),
};

(async () => {
  let failed = 0;
  for (const world of worlds) {
    console.log(path.basename(world));
    for (const [name, test] of Object.entries(tests)) {
      try {
        await test(await load(world));
        console.log(`ok   ${name}`);
      } catch (error) {
        failed++;
        console.log(`FAIL ${name}\n${error.stack}`);
      }
    }
  }
  const total = worlds.length * Object.keys(tests).length;
  console.log(`${total - failed} of ${total} tests passed.`);
  process.exitCode = failed || !worlds.length ? 1 : 0;
})();
