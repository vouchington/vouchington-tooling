import { decodeSqlStringBody, singleQuoteEnd } from './quote-decode.mts'

type SqlStringLiteralStart = {
  quoteStart: number
  escapeString: boolean
}

function isEscapeStringStart(content: string, index: number): boolean {
  /* v8 ignore next */
  return /[Ee]/.test(content[index] ?? '') && content[index + 1] === "'"
}

function stringLiteralQuoteStart(content: string, index: number): SqlStringLiteralStart | null {
  if (isEscapeStringStart(content, index)) return { quoteStart: index + 1, escapeString: true }
  if (
    /[Uu]/.test(content[index] ?? '') &&
    content[index + 1] === '&' &&
    content[index + 2] === "'"
  ) {
    return { quoteStart: index + 2, escapeString: false }
  }
  if (content[index] === "'") return { quoteStart: index, escapeString: false }
  return null
}

export function readStringLiteral(
  content: string,
  index: number,
): { text: string; index: number; end: number } | null {
  const start = stringLiteralQuoteStart(content, index)
  if (!start) return null
  const bodyEnd = singleQuoteEnd(content, start.quoteStart, start.escapeString)
  return {
    text: decodeSqlStringBody(content.slice(start.quoteStart + 1, bodyEnd), start.escapeString),
    index: start.quoteStart + 1,
    end: bodyEnd + 1,
  }
}
