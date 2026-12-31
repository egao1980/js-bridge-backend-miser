(in-package #:js-bridge-backend-miser/tests)

(deftest-parametrize a-module
    ((name provides) :ids ("js-bridge" "web-worker")
     ("js-bridge" '())
     ("web-worker" '("config.get" "console.log" "timer.set")))
  (let ((module (bridge:find-js-module name)))
    (ok (equal provides (sort (copy-list (bridge:js-module-provides module)) #'string<)))
    (ok (probe-file (bridge:js-module-pathname module)))
    (ok (equal (list name "js")
               (list (pathname-name (bridge:js-module-pathname module))
                     (pathname-type (bridge:js-module-pathname module)))))))
