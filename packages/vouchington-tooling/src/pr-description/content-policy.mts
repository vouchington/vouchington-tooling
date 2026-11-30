import { markdownLiteralSpans, parseMarkdownSections } from '../markdown/index.mts'

const DEFAULT_RELATED_ISSUES_HEADING = /^Related\s+issues$/i

/**
 * Extracts the related-issues section with code and raw HTML spans replaced by `\0` (preserving
 * line breaks) so reference parsers ignore syntax inside code blocks, inline code, or HTML.
 */
export function extractRelatedIssuesReferenceText(
  body: string,
  relatedIssuesHeading: RegExp = DEFAULT_RELATED_ISSUES_HEADING,
): string {
  const section =
    parseMarkdownSections(body).sections.find((candidate) =>
      relatedIssuesHeading.test(candidate.heading),
    )?.content ?? ''
  const characters = section.split('')
  for (const span of markdownLiteralSpans(section)) {
    const start = span.position.start.offset
    const end = span.position.end.offset
    for (let offset = start; offset < end; offset += 1) {
      if (characters[offset] !== '\n' && characters[offset] !== '\r') characters[offset] = '\0'
    }
  }
  return characters.join('')
}
