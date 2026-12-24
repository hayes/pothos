---
'@pothos/tracing-opentelemetry': minor
'@pothos/tracing-sentry': minor
---

`ignoreError` can now be a function that receives the error and returns `true` to skip it, like `ignoreError: (error) => error instanceof NotFoundError`
