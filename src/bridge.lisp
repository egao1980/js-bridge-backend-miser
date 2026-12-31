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
  ((host-call :initarg :host-call :reader host-call-of)
   (octets-p :initform nil :accessor octets-p
             :documentation "True once js-bridge.js said that it has the VM's memory."))
  (:documentation "A bridge to the JavaScript host of a Miser VM in a web worker."))

(defun make-miser-bridge (&key (host-call (default-host-call)))
  "A bridge that calls the JavaScript host of the Miser VM. HOST-CALL is a function of
two strings, the name of a host function and its argument, that returns a string; by
default MISER-SYS:HOST-CALL. Another one is for tests."
  (make-instance 'miser-bridge :host-call host-call))

(defmethod js-bridge-protocol:bridge-name ((bridge miser-bridge))
  "miser")

(defun call-host (bridge host-function name text)
  "Call HOST-FUNCTION of js-bridge.js for the JavaScript function NAME."
  ;; What a JavaScript function throws is an answer. HOST-CALL fails when js-bridge.js
  ;; is not there, or when the VM has no host.
  (handler-case (funcall (host-call-of bridge) host-function text)
    (#+miser miser-sys:host-call-error #-miser error (condition)
      (error 'js-bridge-protocol:js-call-error
             :function name
             :name (symbol-name (type-of condition))
             :message (princ-to-string condition)))))

(defmethod js-bridge-protocol:bridge-call ((bridge miser-bridge) name payload)
  (call-host bridge "js-bridge" name payload))

;;; Octets go straight between Lisp's vectors and JavaScript's arrays: JavaScript gets the
;;; address and the length of each vector and copies, before the host function returns. A
;;; vector does not move, and WITH-VECTOR-DATA-POINTER keeps it alive meanwhile.

#+miser
(defun call-with-places (function vectors)
  "Call FUNCTION with \"ADDRESS LENGTH ...\", the places of VECTORS, good during the call."
  (labels ((next (left places)
             (if (null left)
                 (funcall function (format nil "~{~d~^ ~}" (reverse places)))
                 (miser-ffi:with-vector-data-pointer (pointer (first left))
                   (next (rest left)
                         (list* (length (first left))
                                (miser-ffi:foreign-pointer-address pointer)
                                places))))))
    (next vectors '())))

#+miser
(defmethod js-bridge-protocol:bridge-octets-p ((bridge miser-bridge))
  ;; Asked again until it is true: the worker's script may attach the VM later.
  (or (octets-p bridge)
      (setf (octets-p bridge)
            (js-bridge-protocol:js-call "bridge.octets" :null :bridge bridge))))

#+miser
(defmethod js-bridge-protocol:bridge-call-octets ((bridge miser-bridge) name payload octets)
  (call-with-places (lambda (places)
                      (call-host bridge "js-bridge-octets" name
                                 (concatenate 'string places (string #\Newline) payload)))
                    octets))

#+miser
(defmethod js-bridge-protocol:bridge-take-octets ((bridge miser-bridge) parcel vectors)
  (call-with-places (lambda (places)
                      (call-host bridge "js-bridge-take" "bridge.take"
                                 (format nil "~d~:[ ~;~]~a" parcel (null vectors) places)))
                    vectors)
  (values))
