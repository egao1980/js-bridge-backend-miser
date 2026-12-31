# js-bridge-backend-miser

[`js-bridge-protocol`](https://github.com/egao1980/js-bridge-protocol) on [Miser](https://github.com/egao1980/miser) in a web worker: the bridge between a Common Lisp image in WebAssembly and the JavaScript around it. It has two halves:

- **Lisp**: `miser-bridge`, whose `bridge-call` is `(miser-sys:host-call "js-bridge" text)`.
- **JavaScript**: [`js/js-bridge.js`](js/js-bridge.js), the one host function that calls every registered function by name, and [`js/web-worker.js`](js/web-worker.js), the functions that [`cl-stack-web-worker`](https://github.com/egao1980/cl-stack-web-worker) calls (`timer.set`, `console.log`, `config.get`).

An application depends on `cl-stack-web-worker`, which takes this backend on Miser. A demo that runs in a browser: [cl-stack-demos `harness/web-worker-app/`](https://github.com/egao1980/cl-stack-demos/tree/main/harness/web-worker-app). The contract: [js-bridge.md](https://github.com/egao1980/cl-stack/blob/main/docs/capabilities/js-bridge.md).

## In the worker

```js
importScripts('miser-worker.js', 'js/js-bridge.js', 'js/web-worker.js');

webWorkerHost.config = { greeting: 'Hello' };                     // what config.get returns
jsBridge.register('page.origin', () => self.location.origin);     // your own functions

const miser = await createMiser({ hostFunctions: jsBridge.hostFunctions });
miser.boot(world);                                                // the bytes of the .mir file
miser.call('my-app:start', '');
jsBridge.connect((text) => miser.call('my-app:entry', text));     // later results
onmessage = ({ data }) => postMessage(miser.call('my-app:entry', data));
```

`my-app:entry` takes the text of a message and returns the text of the answer: `cl-stack-web-worker:serve-message`, or a function that calls it. In a world stripped to level 3, name `my-app:start` and `my-app:entry` in `:keep-functions`.

Without the facade, set the bridge yourself when the world starts:

```lisp
(setf js-bridge-protocol:*js-bridge* (js-bridge-backend-miser:make-miser-bridge))
```

## JavaScript functions

`jsBridge.register(name, fn, { async })`. Lisp reaches FN with `js-call` and `js-call-async`:

| FN | `js-call` returns | `js-call-async` gets |
|---|---|---|
| returns a value | the value | the value, in a later message |
| returns a promise | fails: it answers later | the value it resolves to, or a failed result |
| throws | `js-call-error` with the error's name and message | the same, and nothing is pending |
| registered with `{ async: true }` | fails: it answers later | what it emits, or its promise's value |

For `js-call-async`, FN's second argument is the call:

| | |
|---|---|
| `call.emit(value, { more })` | a result; `more: true` keeps the call open |
| `call.fail(error)` | the last result, a failure |
| `call.signal` | an `AbortSignal`: aborted when Lisp cancels the call. `fetch(url, { signal: call.signal })` |

`jsBridge.openCalls()` lists the ids of the calls with results to come.

## A system with a JavaScript half

Ship one classic script that registers its functions on `jsBridge`, and register the file where the system is loaded:

```lisp
(js-bridge-protocol:register-js-module "my-storage"
  :pathname (asdf:system-relative-pathname "my-storage" "js/my-storage.js")
  :provides '("storage.read" "storage.write"))
```

A build copies the files of `(js-bridge-protocol:js-modules)` beside the worker and loads them after `js-bridge.js`. `(js-bridge-protocol:missing-js-functions)` in the running worker names what was forgotten.

## Failures

When `js-bridge.js` is not loaded, or the VM has no host, `bridge-call` signals `js-call-error` with the name `HOST-CALL-ERROR`. This one has no `retry` or `use-value` yet ([js-bridge-protocol#3](https://github.com/egao1980/js-bridge-protocol/issues/3)); a JavaScript function that throws or is missing has both.

## Tests

- `cl-repo test`: the Lisp side on any Lisp, with a Lisp function in the place of `host-call`.
- [`tests/wasm/run.sh`](tests/wasm/run.sh): both halves on Miser's VM for a web worker under Node.js, in a whole world and in one stripped to level 3. It needs a built Miser checkout; its head says how. Not in CI.
- In a browser: the demo.

License: MIT
