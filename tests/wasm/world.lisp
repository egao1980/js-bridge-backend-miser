;;;; world.lisp -- The world of tests/wasm/run.js: js-bridge-backend-miser and operations
;;;; that drive it. run.sh loads this on Miser's WebAssembly VM and saves the worlds.

(in-package #:cl-user)

;;; run.sh gives the paths: the VM under Node.js does not see the environment.
(defvar *systems*)
(defvar *backend*)
(defvar *fasls*)

(asdf:initialize-source-registry
 (list :source-registry (list :tree *systems*) (list :directory *backend*)
       :ignore-inherited-configuration))
(asdf:initialize-output-translations
 (list :output-translations (list t *fasls*) :ignore-inherited-configuration))
(asdf:load-system "js-bridge-backend-miser")

(defpackage #:bridge-world
  (:use #:cl)
  (:local-nicknames (#:bridge #:js-bridge-protocol))
  (:export #:start #:entry))
(in-package #:bridge-world)

(defvar *results* '()
  "What the later results brought, newest first: [key, value] or [key, error name, message].")

(defun object (&rest plist)
  (let ((table (make-hash-table :test 'equal)))
    (loop for (name value) on plist by #'cddr
          do (setf (gethash name table) value))
    table))

(defun failure (condition)
  (object "condition" (symbol-name (type-of condition))
          "function" (bridge:js-call-error-function condition)
          "name" (bridge:js-call-error-name condition)
          "message" (bridge:js-call-error-message condition)))

(bridge:define-operation "call" (args)
  (handler-case (bridge:js-call (gethash "fn" args) (gethash "args" args :null))
    (bridge:js-call-error (condition) (failure condition))))

(bridge:define-operation "call-or-else" (args)
  (handler-bind ((bridge:js-call-error
                   (lambda (condition) (use-value (gethash "else" args) condition))))
    (bridge:js-call (gethash "fn" args) (gethash "args" args :null))))

(bridge:define-operation "call-later" (args)
  (let ((key (gethash "key" args)))
    (handler-case
        (bridge:pending-call-id
         (bridge:js-call-async (gethash "fn" args) (gethash "args" args :null)
                               (lambda (value) (push (vector key value) *results*))
                               :error-callback
                               (lambda (condition)
                                 (push (vector key (bridge:js-call-error-name condition)
                                               (bridge:js-call-error-message condition))
                                       *results*))))
      (bridge:js-call-error (condition) (failure condition)))))

(bridge:define-operation "cancel" (id)
  (bridge:cancel-js-call (find id (bridge:pending-calls) :key #'bridge:pending-call-id)))

(bridge:define-operation "results" (args)
  (declare (ignore args))
  (prog1 (coerce (reverse *results*) 'vector)
    (setf *results* '())))

(bridge:define-operation "pending" (args)
  (declare (ignore args))
  (map 'vector #'bridge:pending-call-id (bridge:pending-calls)))

(bridge:define-operation "functions" (args)
  (declare (ignore args))
  (object "present" (coerce (bridge:js-functions) 'vector)
          "missing" (coerce (bridge:missing-js-functions) 'vector)))

(defun start (text)
  "Called by JavaScript once: set the bridge."
  (declare (ignore text))
  (setf bridge:*js-bridge* (js-bridge-backend-miser:make-miser-bridge))
  (bridge:bridge-name bridge:*js-bridge*))

(defun entry (text)
  "Called by JavaScript with each message."
  (bridge:handle-message text))
