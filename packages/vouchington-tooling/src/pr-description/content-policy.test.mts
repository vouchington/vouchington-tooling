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

  it('ignores a lookalike tag and reuses a stateful heading across calls', () => {
    const heading = /^Links$/g
    const body = '<div>\n<detailſ>\n</div>\n\n## Links\n\nRefs #10'
    expect(extractRelatedIssuesReferenceText(body, heading)).toContain('Refs #10')
    expect(extractRelatedIssuesReferenceText(body, heading)).toContain('Refs #10')
  })

  it('reads a caller-supplied related-issues heading', () => {
    expect(extractRelatedIssuesReferenceText('## Links\n\n- Refs #5\n', /^Links$/)).toContain(
      'Refs #5',
    )
  })

  it('keeps visible root headings separate from collapsed examples and nested headings', () => {
    const body = [
      '<details>',
      '',
      '## Related issues',
      'Refs #1',
      '',
      '<span title="</details>">still hidden</span>',
      '',
      '## Related issues',
      'Refs #2',
      '',
      '</details>',
      '',
      '## [Related issues](https://example.test)<details>example</details>',
      '',
      '## <details>Hidden heading</details>',
      '',
      '### Details',
      'Refs #3',
      '',
      '## Next section',
      'Refs #4',
    ].join('\n')
    const text = extractRelatedIssuesReferenceText(body)
    expect(text).toContain('Refs #3')
    expect(text).not.toMatch(/Refs #[124]/u)
  })

  it('preserves UTF-16 offsets and CRLF line breaks while masking literal spans', () => {
    const section = '\r\n\r\n😀 `Refs #1`\r\n\r\nRefs #2'
    expect(extractRelatedIssuesReferenceText('## Related issues' + section)).toBe(
      section.replace('`Refs #1`', '\0'.repeat(9)),
    )
  })
})
