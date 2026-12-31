(in-package #:js-bridge-backend-miser)

;;; The files a worker loads, after the VM's: js-bridge first, then the others.

(defun js-file (name)
  (asdf:system-relative-pathname "js-bridge-backend-miser" (concatenate 'string "js/" name)))

(js-bridge-protocol:register-js-module "js-bridge"
                                       :pathname (js-file "js-bridge.js"))

;;; What cl-stack-web-worker calls.
(js-bridge-protocol:register-js-module "web-worker"
                                       :pathname (js-file "web-worker.js")
                                       :provides '("config.get" "console.log" "timer.set"))
