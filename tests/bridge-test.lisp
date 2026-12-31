(in-package #:js-bridge-backend-miser/tests)

;;; The Lisp side against a Lisp function in the place of MISER-SYS:HOST-CALL. The real
;;; one is tested in tests/wasm/.

(defun object (&rest plist)
  (let ((table (make-hash-table :test 'equal)))
    (loop for (name value) on plist by #'cddr
          do (setf (gethash name table) value))
    table))

(defun host-bridge (function)
  "A bridge whose host function calls FUNCTION with its name and the decoded request,
and returns the JSON text of what that returns."
  (miser:make-miser-bridge
   :host-call (lambda (name text)
                (json:encode (funcall function name (json:decode text))))))

(deftest what-it-is
  (let ((bridge (miser:make-miser-bridge)))
    (ok (typep bridge 'miser:miser-bridge))
    (ok (typep bridge 'bridge:js-bridge))
    (ok (equal "miser" (bridge:bridge-name bridge)))))

(deftest a-call-is-one-call-of-the-host-function-js-bridge
  (let* ((seen '())
         (bridge (host-bridge (lambda (name request)
                                (push (list name (gethash "fn" request) (gethash "args" request))
                                      seen)
                                (object "ok" t "value" 6)))))
    (ok (eql 6 (bridge:js-call "math.add" #(1 2 3) :bridge bridge)))
    (ok (equalp '(("js-bridge" "math.add" #(1 2 3))) seen))))

(deftest a-later-result-is-a-message
  (let* ((ids '())
         (results '())
         (bridge (host-bridge (lambda (name request)
                                (declare (ignore name))
                                (push (gethash "id" request) ids)
                                (object "ok" t)))))
    (bridge:js-call-async "timer.set" (object "ms" 1) (lambda (value) (push value results))
                          :bridge bridge)
    (ok (= 1 (length (bridge:pending-calls :bridge bridge))))
    (bridge:handle-message
     (json:encode (object "kind" "result" "id" (first ids) "ok" t "value" "rang"))
     :bridge bridge)
    (ok (equal '("rang") results))
    (ok (null (bridge:pending-calls :bridge bridge)))))

(deftest octets-without-the-memory-of-the-vm
  ;; On Miser they are copied from and to its memory: tests/wasm/. Elsewhere, and in a
  ;; worker that does not attach the VM, they are in the text.
  (let ((request nil))
    (let ((bridge (host-bridge (lambda (name text)
                                 (declare (ignore name))
                                 (setf request text)
                                 (object "ok" t "value" 1 "octets" #("AQI="))))))
      #-miser (ng (bridge:bridge-octets-p bridge))
      #-miser
      (multiple-value-bind (value octets)
          (bridge:js-call "f" :null :bridge bridge
                          :octets (list (coerce '(255) '(vector (unsigned-byte 8)))))
        (ok (= 1 value))
        (ok (equalp '(#(1 2)) octets))
        (ok (equalp #("/w==") (gethash "octets" request)))))))

(deftest a-host-call-that-fails-is-a-js-call-error
  (let ((bridge (miser:make-miser-bridge
                 :host-call (lambda (name text)
                              (declare (ignore text))
                              (error "The host function ~s failed: no such function" name)))))
    (handler-case (progn (bridge:js-call "config.get" :null :bridge bridge)
                         (fail "no condition"))
      (bridge:js-call-error (condition)
        (ok (equal "config.get" (bridge:js-call-error-function condition)))
        (ok (stringp (bridge:js-call-error-name condition)))
        (ok (search "\"js-bridge\" failed: no such function"
                    (bridge:js-call-error-message condition)))))))

(deftest a-function-the-host-lacks
  (let ((bridge (host-bridge (lambda (name request)
                               (declare (ignore name request))
                               (object "ok" nil
                                       "error" (object "name" "FunctionMissing"
                                                       "message" "no function x"))))))
    (ok (signals (bridge:js-call "x" :null :bridge bridge) 'bridge:js-function-missing))
    (let ((value (handler-bind ((bridge:js-function-missing
                                  (lambda (condition) (use-value 42 condition))))
                   (bridge:js-call "x" :null :bridge bridge))))
      (ok (eql 42 value)))))

(deftest no-host
  ;; Every Lisp but Miser in a web worker.
  (ok (signals (bridge:js-call "x" :null :bridge (miser:make-miser-bridge))
        'bridge:js-call-error)))
