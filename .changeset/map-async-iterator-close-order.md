---
'@pothos/core': patch
---

Run the `onClose` callback of `mapAsyncIterator` as soon as `return()` is called, so it can abort an async generator that is waiting for an event
