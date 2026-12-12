import { describe, expect, it } from 'vitest'

import { readStringLiteral } from './index.mts'

describe('sql-scanner', () => {
  it('reads escaped string literals', () => {
    expect(readStringLiteral(String.raw`E'line\n'`, 0)).toMatchObject({
      text: 'line\n',
      index: 2,
      end: 9,
    })
    expect(readStringLiteral(String.raw`E'cr\rlf'`, 0)?.text).toBe('cr\rlf')
    expect(readStringLiteral(String.raw`E'q\"'`, 0)?.text).toBe('q"')
    expect(readStringLiteral("E'a\\t'", 0)?.text).toBe('a\t')
  })

  it('decodes doubled quotes at a supplied offset and handles Unicode prefixes', () => {
    expect(readStringLiteral("SELECT 'it''s'", 7)).toEqual({ text: "it's", index: 8, end: 14 })
    expect(readStringLiteral("U&'text'", 0)?.text).toBe('text')
    expect(readStringLiteral("'abc", 0)?.end).toBe(5)
    expect(readStringLiteral('SELECT', 0)).toBeNull()
    expect(readStringLiteral('', 0)).toBeNull()
    expect(readStringLiteral('U', 0)).toBeNull()
    expect(readStringLiteral('U&', 0)).toBeNull()
  })
})
