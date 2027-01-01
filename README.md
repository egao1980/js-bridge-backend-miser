# js-bridge-backend-miser

[`js-bridge-protocol`](https://github.com/egao1980/js-bridge-protocol) on [Miser](https://github.com/egao1980/miser) in a web worker: the bridge between a Common Lisp image in WebAssembly and the JavaScript around it. It has two halves:

- **Lisp**: `miser-bridge`, whose `bridge-call` is `(miser-sys:host-call "js-bridge" text)`, and which moves octets straight between Lisp vectors and JavaScript through the VM's memory.
- **JavaScript**: [`js/js-bridge.js`](js/js-bridge.js), the one host function that calls every registered function by name, and [`js/web-worker.js`](js/web-worker.js), the functions that [`cl-stack-web-worker`](https://github.com/egao1980/cl-stack-web-worker) calls (`timer.set`, `console.log`, `config.get`).

An application depends on `cl-stack-web-worker`, which takes this backend on Miser. A demo that runs in a browser: [cl-stack-demos `harness/web-worker-app/`](https://github.com/egao1980/cl-stack-demos/tree/main/harness/web-worker-app). The contract: [js-bridge.md](https://github.com/egao1980/cl-stack/blob/main/docs/capabilities/js-bridge.md).

## In the worker

```js
importScripts('miser-worker.js', 'js/js-bridge.js', 'js/web-worker.js');

webWorkerHost.config = { greeting: 'Hello' };                     // what config.get returns
jsBridge.register('page.origin', () => self.location.origin);     // your own functions

const miser = await createMiser(jsBridge.vmOptions({ print: (line) => console.log(line) }));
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

FN's second argument is the call. `call.octets` is always there; the rest is for `js-call-async`:

| | |
|---|---|
| `call.octets` | the octet vectors Lisp sent along, an array of `Uint8Array` |
| `call.emit(value, { more, octets })` | a result; `more: true` keeps the call open |
| `call.fail(error)` | the last result, a failure |
| `call.signal` | an `AbortSignal`: aborted when Lisp cancels the call. `fetch(url, { signal: call.signal })` |

`jsBridge.openCalls()` lists the ids of the calls with results to come.

## Octets

```js
jsBridge.register('image.invert', (args, { octets: [pixels] }) =>
  jsBridge.withOctets({ width: args.width }, [pixels.map((octet) => 255 - octet)]));
```

```lisp
(js-call "image.invert" args :octets (list pixels))    ; => the value, (inverted)
```

- Octets skip the JSON when the bridge knows the VM. `createMiser(jsBridge.vmOptions(options))` is the one form that needs nothing more: `vmOptions` returns a copy of the options for `createMiser` (`print`, `printErr`, your own `hostFunctions`, or none) with the bridge's host functions in it, and `createMiser` makes that object the VM. For a VM that exists already there is `jsBridge.attach(miser)`.
- Without either, octets still arrive, as base64, which costs one to two seconds per MiB instead of milliseconds. The first time that happens the bridge says so with one `console.warn`. An application that moves no octets sees no warning.
- `call.octets` are copies and belong to the function. What a function sends is not copied until Lisp takes it: do not change it before then. A function that reuses a buffer sends `buffer.slice()`.
- Lisp allocates the vectors it receives, and the garbage collector frees them; there is no `malloc`. Lisp keeps a vector in place and alive while JavaScript copies.
- The VM's memory may grow at any allocation, and `HEAPU8` is then another array. The bridge reads it anew for each copy; do the same in your own code, and never keep a view of it.
- One vector of 768 MiB works both ways (the largest tried). The VM has 2 GiB in all: an answer that does not fit is a `storage-condition` in Lisp, the octets are forgotten on both sides, and the world goes on.
- `jsBridge.keptOctets()` counts the octets that still wait here for Lisp: 0 when nothing is on its way.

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

## Changes

### 0.3.0

- `jsBridge.vmOptions(options)` makes the options for `createMiser`, and octets go straight to and from the VM's memory without `attach`.
- One warning on the console when octets cross as base64.

License: MIT
