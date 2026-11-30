---
'vouchington-tooling': major
---

**Breaking:** the reusable `.github/actions/dependabot-automerge` composite action, its tests, and its README section are removed. This supersedes the earlier note that "the reusable action stays". Consumers must delete the `vouchington/vouchington-tooling/.github/actions/dependabot-automerge@<sha>` step from their workflows, along with the `DEPENDABOT_AUTOMERGE_TOKEN` secret they passed to it; a workflow that still uses the action fails to resolve it. Dependency-bot pull requests are merged by the supervisor after a code-reviewer review and a passing policy check, not by an Actions workflow.
