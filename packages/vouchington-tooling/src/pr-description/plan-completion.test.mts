import { describe, expect, it } from 'vitest'

import { assessPlanCompletion } from './index.mts'

describe('assessPlanCompletion', () => {
  const prBody = (refLine: string): string => `## Related issues\n\n${refLine}\n`

  it('returns none when no sibling is merged, multiple are open, or an open PR closes the plan', () => {
    expect(
      assessPlanCompletion({
        number: 10,
        pullRequests: [{ body: prBody('- Refs #10'), number: 1, state: 'OPEN' }],
        repository: 'acme/repo',
      }),
    ).toEqual({ kind: 'none' })

    expect(
      assessPlanCompletion({
        number: 10,
        pullRequests: [
          { body: prBody('- Refs #10'), merged: true, number: 1, state: 'MERGED' },
          { body: prBody('- Closes acme/repo#10'), number: 2, state: 'OPEN' },
        ],
        repository: 'acme/repo',
      }),
    ).toEqual({ kind: 'none' })

    expect(
      assessPlanCompletion({
        number: 10,
        pullRequests: [
          { body: prBody('- Refs #10'), merged: true, number: 1, state: 'MERGED' },
          { body: prBody('- Refs #10'), number: 2, state: 'OPEN' },
          { body: prBody('- Refs #10'), number: 3, state: 'OPEN' },
        ],
        repository: 'acme/repo',
      }),
    ).toEqual({ kind: 'none' })
  })

  it('reports stranded-sibling and unopened-work while ignoring unrelated and unmerged closed PRs', () => {
    expect(
      assessPlanCompletion({
        number: 10,
        pullRequests: [
          { body: prBody('- Refs #99'), merged: true, number: 1, state: 'MERGED' },
          { body: prBody('- Refs #10'), merged: false, number: 2, state: 'CLOSED' },
          { body: prBody('- Refs Acme/Repo#10'), merged: true, number: 3, state: 'MERGED' },
          { body: prBody('- Refs #10'), number: 4, state: 'OPEN' },
        ],
        repository: 'acme/repo',
      }),
    ).toEqual({ kind: 'stranded-sibling', sibling: 4 })

    expect(
      assessPlanCompletion({
        number: 10,
        pullRequests: [
          { body: prBody('- Refs other/repo#10'), merged: true, number: 1, state: 'MERGED' },
          { body: prBody('- Refs #10'), merged: true, number: 2, state: 'MERGED' },
        ],
        repository: 'acme/repo',
      }),
    ).toEqual({ kind: 'unopened-work' })
  })
})
