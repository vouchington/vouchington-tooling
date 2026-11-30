import { describe, expect, it } from 'vitest'

import { extractRelatedIssuesReferenceText } from './content-policy.mts'

describe('extractRelatedIssuesReferenceText', () => {
  it('blanks literal spans in Related issues while keeping newlines and visible text', () => {
    const body = [
      '## Summary',
      '',
      'Fix validation.',
      '',
      '## Impact',
      '',
      'None.',
      '',
      '## Related issues',
      '',
      '- Refs #42 — active',
      '- `Refs #99` and <!-- Refs #100 -->',
      '```',
      'Refs #101',
      '```',
    ].join('\n')

    const refText = extractRelatedIssuesReferenceText(body)
    expect(refText).toContain('Refs #42')
    expect(refText).not.toContain('#99')
    expect(refText).not.toContain('#100')
    expect(refText).not.toContain('#101')
    expect(extractRelatedIssuesReferenceText('No heading here')).toBe('')
  })

  it('reads a caller-supplied related-issues heading', () => {
    expect(extractRelatedIssuesReferenceText('## Links\n\n- Refs #5\n', /^Links$/)).toContain(
      'Refs #5',
    )
  })
})
