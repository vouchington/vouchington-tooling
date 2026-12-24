import { beforeAll, describe, expect, it } from 'vitest'
import { extractCreateTableMetadata, initSqlAst } from './index.mts'

describe('sql-ast helpers', () => {
  beforeAll(async () => {
    await initSqlAst()
  })

  it('keeps column constraints separate from table-level constraints', () => {
    const [table] = extractCreateTableMetadata(`
      CREATE TABLE public.table_level_pk (
        id uuid NOT NULL DEFAULT uuidv7(),
        name text,
        PRIMARY KEY (id)
      );
    `)
    expect(table?.tableName).toBe('table_level_pk')
    expect(table?.columns.map((column) => column.name)).toEqual(['id', 'name'])
    expect(table?.columns[0]?.constraints).toEqual([
      { contype: 'CONSTR_NOTNULL' },
      { contype: 'CONSTR_DEFAULT' },
    ])
  })

  it('locates generated columns for migration policy checks', () => {
    const sql = `
      CREATE TABLE public.generated (
        id uuid PRIMARY KEY DEFAULT uuidv7(),
        created_at timestamptz GENERATED ALWAYS AS (uuid_extract_timestamp(id)) STORED
      );
    `
    const [table] = extractCreateTableMetadata(sql)
    expect(table?.columns[1]).toEqual({
      name: 'created_at',
      location: sql.indexOf('created_at'),
      constraints: [{ contype: 'CONSTR_GENERATED' }],
    })
  })
})
