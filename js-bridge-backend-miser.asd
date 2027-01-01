(defsystem "js-bridge-backend-miser"
  :version "0.3.0"
  :description "js-bridge-protocol on Miser in a web worker: the bridge over MISER-SYS:HOST-CALL and its JavaScript half (function registry, later results, timers, console, page configuration)"
  :author "Nikolai Matiushev"
  :license "MIT"
  :depends-on ((:version "js-bridge-protocol" "0.2.0")
               ;; the address of an octet vector
               (:feature :miser (:require "miser-ffi")))
  :serial t
  :components ((:module "src"
                :serial t
                :components ((:file "package")
                             (:file "bridge")
                             (:file "modules")))
               ;; The files of the registered JavaScript modules.
               (:module "js"
                :components ((:static-file "js-bridge.js")
                             (:static-file "web-worker.js"))))
  :in-order-to ((test-op (test-op "js-bridge-backend-miser/tests"))))

(defsystem "js-bridge-backend-miser/tests"
  :depends-on ("js-bridge-backend-miser"
               (:version "json-protocol" "0.22.0")
               (:version "rove" "0.16.4"))
  :pathname "tests"
  :serial t
  :components ((:file "package")
               (:file "bridge-test")
               (:file "modules-test"))
  :perform (test-op (o c)
                    (unless (symbol-call :rove :run c)
                      (error "tests failed for ~A" (component-name c)))))
