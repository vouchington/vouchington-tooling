---
'vouchington-tooling': major
---

**Breaking:** delete the old agent workflow. `agent-blackboard` and the agent-journaling skills now
cover journaling and coordination. Consumers must stop using every surface below; there is no
replacement in this package.

- The `vouchington-workflow` plugin (`plugins/vouchington-workflow`, with its blackboard,
  retrospective, retrospective-distill, pr-description, organize-github-issues,
  review-github-issue-taxonomy, triage-loop, triage-prs and triage-sweep skills and the triage-loop
  scripts), its `.claude-plugin/marketplace.json` and `.agents/plugins/marketplace.json` entries,
  and the packaged `skills/` tree with `skill-manifest.json` and `skills/manifest.json`.
- The MCP server: the `vouchington mcp` command, the `vouchington-mcp` bin, the
  `vouchington-tooling/mcp-server/bin` export and the `policy-runner` helper, with the tools
  `pr_create`, `pr_update`, `pr_validate`, `journal_append`, `journal_entries`,
  `retrospective_check`, `retrospective_save`, `session_ensure`, `session_archive`,
  `snapshot_export`, `snapshot_partition`, `snapshot_archive`, `snapshot_cleanup`, `outbox_status`,
  `outbox_flush` and `outbox_prune_rejected`. The `"vouchington-tooling": { "policy": ... }`
  package.json key is no longer read.
- The `vouchington-tooling/agent-blackboard`, `vouchington-tooling/retrospective-facts` and
  `vouchington-tooling/retrospective-distill` subpaths, and the audit-journal module. The package
  root no longer exports `runRetrospectiveFacts`, `appendJournal`, `readJournal`, `assertSessionId`,
  `probeBlackboard`, `resolveBlackboardConnection`, `partitionSnapshot`,
  `cleanupSnapshotPartitions`, `isConformingCiFailureBlock`, or their types.
- The CLI commands `vouchington agent-blackboard` (`probe`, `session-start`, `distill classify`,
  `snapshot partition`, `snapshot cleanup`), `vouchington retrospective-facts` and
  `vouchington mcp`.
- The optional `@modelcontextprotocol/sdk` peer dependency.
- The `HarnessId` type export of `vouchington-tooling/agent-harness-identity`; import it from
  `agent-blackboard` instead.

Kept because kept code imports them: `vouchington-tooling/retrospective-transcript` and
`vouchington-tooling/agent-harness-identity` (used by `sandbox-command-audit`), the
`retrospective-transcript` command, and the `agent-blackboard` dependency they need.
