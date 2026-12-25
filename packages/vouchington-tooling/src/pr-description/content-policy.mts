import type { RootContent } from 'mdast'
import { remark } from 'remark'
import remarkGfm from 'remark-gfm'

const processor = remark().use(remarkGfm)
const DEFAULT_RELATED_ISSUES_HEADING = /^Related\s+issues$/i

// Count disclosure tags in HTML nodes only, skipping comments and quoted attributes.
function disclosureDepth(html: string, depth: number): number {
  const tokens = /<!--[\s\S]*?(?:-->|$)|<\/?[a-z][a-z\d:-]*(?:[^"'<>]|"[^"]*"|'[^']*')*>/giu
  for (const [token] of html.matchAll(tokens)) {
    if (!/^<\/?details(?=[\s/>])/u.test(token.toLowerCase()) || /\/\s*>$/u.test(token)) continue
    depth = token.startsWith('</') ? Math.max(0, depth - 1) : depth + 1
  }
  return depth
}

/** Find the first matching visible root H2 and stop at the next visible root H2. */
function relatedIssuesSection(body: string, heading: RegExp): string {
  let depth = 0
  let start: number | undefined
  const matcher = new RegExp(heading)

  function visit(node: RootContent, collect: boolean): string {
    if (node.type === 'html') depth = disclosureDepth(node.value, depth)
    if (collect && depth === 0 && (node.type === 'text' || node.type === 'inlineCode'))
      return node.value
    if (!('children' in node)) return ''
    return node.children.map((child) => visit(child, collect)).join('')
  }

  for (const node of processor.parse(body).children) {
    const visible = depth === 0 && node.type === 'heading' && node.depth === 2
    const text = visit(node, visible).replace(/\s+/gu, ' ').trim()
    if (!text) continue
    if (start !== undefined) return body.slice(start, node.position!.start.offset!)
    if (matcher.test(text)) start = node.position!.end.offset!
  }
  return start === undefined ? '' : body.slice(start)
}

/** Blank literal spans without shifting issue references or line breaks. */
export function extractRelatedIssuesReferenceText(
  body: string,
  relatedIssuesHeading: RegExp = DEFAULT_RELATED_ISSUES_HEADING,
): string {
  const section = relatedIssuesSection(body, relatedIssuesHeading)
  const characters = section.split('')
  function mask(node: RootContent): void {
    if (node.type === 'code' || node.type === 'inlineCode' || node.type === 'html') {
      for (
        let offset = node.position!.start.offset!;
        offset < node.position!.end.offset!;
        offset += 1
      ) {
        if (characters[offset] !== '\n' && characters[offset] !== '\r') characters[offset] = '\0'
      }
    } else if ('children' in node) {
      for (const child of node.children) mask(child)
    }
  }
  for (const node of processor.parse(section).children) mask(node)
  return characters.join('')
}
