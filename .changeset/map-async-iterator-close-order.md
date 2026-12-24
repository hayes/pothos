---
'@pothos/core': patch
---

Run the `onClose` callback of `mapAsyncIterator` as soon as `return()` is called, instead of after the source has closed, so it can abort an async generator that is waiting for an event
