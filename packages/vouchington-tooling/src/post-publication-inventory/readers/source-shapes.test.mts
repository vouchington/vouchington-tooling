import { describe, expect, it } from 'vitest'
import { sourceImportsAndComposesAny } from './composes.mts'
import type { ReaderSourceAnalysisOptions } from './source-options.mts'
const options: ReaderSourceAnalysisOptions = {
  canonicalImports: new Map([
    ['buildFilter', new Set(['@fixture/builders'])],
    ['buildAccess', new Set(['./access.mts'])],
    ['buildPublicFilter', new Set(['@fixture/builders'])],
  ]),
  sql: {
    templateTag: 'sql',
    appendMethod: 'append',
    placeholderPrefix: 'fixture_',
    executorImports: new Map([
      ['@fixture/database', new Set(['read', 'write', 'query', 'readStream', 'explainAnalyze'])],
    ]),
  },
}

const builder = "import {buildFilter as build} from '@fixture/builders';"
describe('existing reader source shapes', () => {
  it.each([
    ['const values=[];values.push(build());for(const value of values)consume(value)', true],
    ['const value=build(); value.consume()', false],
    ['consume(build())', false],
    ['const value=build();const values=[];values.push(value);return values', true],
    [
      "import {read as execute} from '@fixture/database';const q=sql`SELECT 1`;q.append(build());execute(q)",
      true,
    ],
    [
      "import {read,write} from '@fixture/database';const run=flag?read:write;const q=sql`SELECT 1`;q.append(build());run(q)",
      true,
    ],
    [
      "import * as db from '@fixture/database';const q=sql`SELECT 1`;q.append(build());db.read(q)",
      false,
    ],
    ['const values=[];values.push(build());ignore(values)', true],
    ['external.push(build())', false],
    ['for(const value of [build()])consume(value)', false],
    ['let value=build(); ({value}=other);return value', true],
    ['const q=sql`SELECT 1`;q.append(q);return build()', true],
    ['build();make().consume();return null', false],
    ['const q=sql`SELECT 1`;q.append(value);const value=build();return q', false],
    ['const holes=[,,];return build()', true],

    ['const value=build();external.push(value)', false],
  ])('builder composition %s', (source, expected) =>
    expect(sourceImportsAndComposesAny(builder + source, ['buildFilter'], options)).toBe(expected),
  )
  it('strict parser and missing import policy', () => {
    expect(() => sourceImportsAndComposesAny('const =', ['buildFilter'], options)).toThrow()
    expect(
      sourceImportsAndComposesAny(
        "import {buildFilter} from '@fixture/wrong'; return buildFilter()",
        ['buildFilter'],
        options,
      ),
    ).toBe(false)
  })
})
