---
'vouchington-tooling': patch
---

Bump `agent-blackboard` to `^0.9.1`. `snapshot_partition` no longer fails on a session too large for one partition: it leaves that session out of every partition and returns it in a new `oversized` array (`sessionId`, `entries`, `bytes`), for both the client's partitioner and the in-tree one used for exports without a client capability.
