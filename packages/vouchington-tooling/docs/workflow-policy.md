# Workflow policy helpers

`workflow-policy` checks parsed GitHub Actions topology against data supplied by the consumer. It
has no workflow inventory or secret names of its own. Supply a topology shaped like
`WorkflowTopology`; a parser may expose additional fields. Topology, job-graph and concurrency
policy lives in the `no-mistakes` `workflow-topology-policy` rule, not here. This breaking minor removed `evaluateGraphPolicy`, `evaluateLockPolicy`,
`ConcurrencyPolicy` and `WorkflowTopologyPolicy`; migrate to that rule.

```ts
import {
  callerCalleePermissionMismatches,
  parseWorkflow,
} from 'vouchington-tooling/workflow-policy'

const documents = Object.fromEntries(
  Object.entries(workflowSources).map(([path, yaml]) => [path, parseWorkflow(yaml)]),
)
const diagnostics = callerCalleePermissionMismatches(topology, documents)
```

The permission comparison expects documents for every local caller and callable callee in the
topology. The two-argument permission comparison requires exact
caller/callee grants for compatibility. Consumers that intentionally let a reusable workflow job
inherit the caller's token can opt into the fail-closed inheritance policy:

```ts
callerCalleePermissionMismatches(topology, documents, {
  comparison: 'inheritance-aware',
})
```

This mode requires an explicit caller permission map, rejects malformed declarations and
`write-all`, and permits extra caller grants only when the callee omits top-level permissions and
at least one callee job omits its own permissions. Explicit grants from every callee job still form
required minima that must fit within the caller grants, including jobs guarded by `if`. The strict
scope model follows GitHub's
[workflow permission syntax](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#permissions).
