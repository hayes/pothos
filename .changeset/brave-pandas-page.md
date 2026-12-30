---
'@pothos/plugin-relay': patch
---

Offset cursors whose payload is not a valid offset are now rejected with a validation error. Previously `parseInt` read a payload like `12abc` as 12 and `abc` as `NaN`, and a negative offset made `resolveArrayConnection` slice from the end of the array instead of failing. The `-1` end cursor of an empty page is still accepted.
