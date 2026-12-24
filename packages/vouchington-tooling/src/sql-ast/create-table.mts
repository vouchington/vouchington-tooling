import { parseSql } from './parser.mts'

export type SqlCreateTableColumnConstraint = {
  contype: string | null
}

export type SqlCreateTableColumn = {
  name: string
  location: number | null
  constraints: SqlCreateTableColumnConstraint[]
}

export type SqlCreateTableMetadata = {
  tableName: string
  columns: SqlCreateTableColumn[]
}

export function extractCreateTableMetadata(content: string): SqlCreateTableMetadata[] {
  const tables: SqlCreateTableMetadata[] = []
  const parseResult = parseSql(content)

  for (const rawStmt of parseResult.stmts ?? []) {
    const node = rawStmt.stmt
    if (!node || !('CreateStmt' in node)) continue

    const createStmt = node.CreateStmt
    const tableName = createStmt.relation?.relname
    if (!tableName) continue

    tables.push({
      tableName,
      columns: (createStmt.tableElts ?? []).flatMap((elt) => {
        if (!elt || typeof elt !== 'object' || !('ColumnDef' in elt)) return []

        const column = elt.ColumnDef
        if (!column || typeof column !== 'object' || !column.colname) return []

        const rawConstraints = (column.constraints ?? []).flatMap((constraint) => {
          /* v8 ignore next 4 */
          if (!constraint || typeof constraint !== 'object' || !('Constraint' in constraint)) {
            return []
          }
          return constraint.Constraint ? [constraint.Constraint] : []
        })
        return [
          {
            name: column.colname,
            location: column.location ?? null,
            constraints: rawConstraints.map((constraint) => ({
              /* v8 ignore next */
              contype: constraint.contype ?? null,
            })),
          },
        ]
      }),
    })
  }

  return tables
}
