# Claim Markers

Issue を占有していることを示す marker の形。今は書くコマンドが無く、既存の Issue に残っていても読み飛ばしてよい。 `op:in-progress` ラベルが残っていれば手で外す。
同じ形の `ClaimRecord` を Windows 検証の lease (`op verify windows`) が使う。

## `<!-- op-claim: ... -->` block schema

```html
<!-- op-claim:
  task_id: fix-auth-20260516-143052-c1
  acquired_at: 2026-05-16T14:30:52+09:00
  ttl_seconds: 14400
  schema_version: 1
-->
```

`task_id` は worktree task-id (`worktree-ops.md`)、`ttl_seconds` の既定は `14400` (4h)。
