(in-package #:js-bridge-backend-miser)

;;; Miser calls its host with MISER-SYS:HOST-CALL: the name of a host function and a
;;; string in, a string out. One host function, js-bridge, serves every call; the request
;;; names the JavaScript function (js/js-bridge.js).

(defun default-host-call ()
  #+miser #'miser-sys:host-call
  #-miser (lambda (name text)
            (declare (ignore text))
            (error "There is no host function ~s: this Lisp is not Miser." name)))

(defclass miser-bridge (js-bridge-protocol:js-bridge)
  ((host-call :initarg :host-call :reader host-call-of))
  (:documentation "A bridge to the JavaScript host of a Miser VM in a web worker."))

(defun make-miser-bridge (&key (host-call (default-host-call)))
  "A bridge that calls the JavaScript host of the Miser VM. HOST-CALL is a function of
two strings, the name of a host function and its argument, that returns a string; by
default MISER-SYS:HOST-CALL. Another one is for tests."
  (make-instance 'miser-bridge :host-call host-call))

(defmethod js-bridge-protocol:bridge-name ((bridge miser-bridge))
  "miser")

(defmethod js-bridge-protocol:bridge-call ((bridge miser-bridge) name payload)
  ;; What a JavaScript function throws is an answer. HOST-CALL fails when js-bridge.js
  ;; is not there, or when the VM has no host.
  (handler-case (funcall (host-call-of bridge) "js-bridge" payload)
    (#+miser miser-sys:host-call-error #-miser error (condition)
      (error 'js-bridge-protocol:js-call-error
             :function name
             :name (symbol-name (type-of condition))
             :message (princ-to-string condition)))))
