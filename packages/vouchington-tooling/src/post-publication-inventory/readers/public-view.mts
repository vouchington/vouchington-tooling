import type {
  PostgresSqlQuery,
  PostgresSqlQueryColumn,
  PostgresSqlQueryRelation,
} from 'no-mistakes'
import type { ReaderPublicViewOptions } from './public-view-options.mts'
import { extractStaticSqlTemplateQuasis } from './sql-source.mts'

export async function composesPublicEligibilityView(
  content: string,
  options: ReaderPublicViewOptions,
): Promise<boolean> {
  let inputs
  try {
    inputs = extractStaticSqlTemplateQuasis(content, options.sql).map((sql) => ({ sql }))
  } catch {
    return false
  }
  if (!inputs.length) return false

  const { parsePostgresSql } = await import('no-mistakes')
  const reports = await parsePostgresSql(inputs)
  let found = false
  for (const [index, report] of reports.entries()) {
    const sql = Buffer.from(inputs[index]!.sql)
    if (report.diagnostics.length) return false
    for (const statement of report.statements) {
      if (statement.kind !== 'select') return false
      const query = statement.query
      if (!query.complete || query.ctes.some((cte) => cte.cyclic)) return false
      for (const relation of query.relations) {
        if (relation.kind !== 'table') continue
        if (!isReader(query, relation)) continue
        const name = relation.name?.parts.at(-1)?.identity
        if (name === options.eligibilityRelation) found = true
        if (name !== options.sourceRelation) continue
        if (!protectedReader(query, relation, options, sql)) return false
        found = true
      }
    }
  }
  return found
}

function isReader(query: PostgresSqlQuery, relation: PostgresSqlQueryRelation): boolean {
  // Modifying CTEs run even if unreferenced. Exclude only the write target.
  const write = query.nestedStatements.find((item) => item.queryScopeId === relation.scopeId)
  // INSERT inputs have their own query scopes. Only the target shares the write scope.
  if (write?.kind === 'insert') return false
  if (write?.kind === 'delete') return !write.delete.targetRelationIds.includes(relation.id)
  if (write?.kind === 'update') return !write.update.targetRelationIds.includes(relation.id)
  if (write?.kind === 'merge') return !write.merge.targetRelationIds.includes(relation.id)

  let scope = query.scopes.find((item) => item.id === relation.scopeId)
  while (scope) {
    const id = scope.cteDefinitionId
    if (id !== null) {
      if (query.nestedStatements.some((item) => item.cteId === id)) return true
      if (!query.ctes.some((cte) => cte.id === id && cte.used)) return false
    }
    const parent = scope.parentScopeId
    scope = query.scopes.find((item) => item.id === parent)
  }
  return true
}

function protectedReader(
  query: PostgresSqlQuery,
  source: PostgresSqlQueryRelation,
  options: ReaderPublicViewOptions,
  sql: Buffer,
): boolean {
  return query.equalities.some((eq) => {
    if (!eq.context.mandatory || eq.context.underNot) return false
    const [row, eligible] =
      eq.left?.relationId === source.id ? [eq.left, eq.right] : [eq.right, eq.left]
    if (row?.relationId !== source.id || !qualifiedColumn(row, options.sourceIdColumn)) return false
    if (!eligible || !qualifiedColumn(eligible, options.eligibilityIdColumn)) return false
    const view = query.relations.find((r) => r.id === eligible.relationId)
    if (
      view?.kind !== 'table' ||
      view.scopeId !== eq.scopeId ||
      view.name?.parts.at(-1)?.identity !== options.eligibilityRelation
    )
      return false

    const filteringJoin =
      eq.clause === 'joinOn' &&
      query.joins.some((join) => join.id === eq.joinId && join.kind === 'inner')
    const filtersRows = eq.clause === 'where' || filteringJoin
    if (source.scopeId === eq.scopeId) return filtersRows

    // An EXISTS in a projection or a disjunction cannot filter the outer reader.
    return (
      filtersRows &&
      query.scopes.some((scope) => {
        if (scope.id !== eq.scopeId || scope.clause !== 'where' || !scope.span) return false
        // Aggregate EXISTS can emit a row for empty input. Until upstream exposes
        // aggregation, accept only the simple SELECT 1 form in this byte span.
        const text = sql.subarray(scope.span.start.offset, scope.span.end.offset).toString()
        return /^select\s+1\s+from\s/i.test(text) && !/\b(?:having|order|group)\b/i.test(text)
      }) &&
      query.exists.some(
        (predicate) =>
          predicate.scopeId === source.scopeId &&
          predicate.subqueryScopeId === eq.scopeId &&
          predicate.context.mandatory &&
          predicate.effectiveNegated === false,
      )
    )
  })
}

function qualifiedColumn(column: PostgresSqlQueryColumn, name: string): boolean {
  return column.name.parts.length === 2 && column.name.parts[1]?.identity === name
}
