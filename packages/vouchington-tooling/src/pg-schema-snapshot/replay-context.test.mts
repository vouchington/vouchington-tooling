import type { PostgresCompleteCatalog } from 'no-mistakes'
import { describe, expect, it } from 'vitest'
import {
  createPostgresReplayContext,
  createPostgresReplayContextFromSchema,
} from './replay-context.mts'
import type { SchemaSnapshot, SchemaTableSnapshot } from './types.mts'

function table(columns: SchemaTableSnapshot['columns']): SchemaTableSnapshot {
  return {
    relationKind: 'table',
    columns,
    primaryKey: null,
    uniqueConstraints: {},
    checkConstraints: {},
    foreignKeys: {},
    indexes: {},
    triggers: { before_update: 'CREATE TRIGGER before_update' },
    comment: null,
    physicalPartition: null,
    partition: null,
    growth: 'bounded',
  }
}

function column(generated: 'stored' | 'virtual' | null, expression: string | null) {
  return {
    type: 'text',
    nullable: true,
    defaultExpression: null,
    generatedExpression: expression,
    identity: null,
    generated,
    collation: null,
    comment: null,
    ordinalPosition: 1,
  }
}

function schema(columns: SchemaTableSnapshot['columns']): SchemaSnapshot {
  return {
    formatVersion: 2,
    tables: { topics: table(columns) },
    views: {},
    enums: {},
    extensions: {},
    functions: {},
    policies: {},
  }
}

describe('createPostgresReplayContext', () => {
  it('uses parser identities for catalog relations and raw names for columns', async () => {
    const catalog: PostgresCompleteCatalog = {
      formatVersion: 2,
      coverage: 'complete',
      schema: 'public',
      functions: {},
      enums: {},
      views: {},
      tables: {
        '"Order""Items"': {
          relationKind: 'table',
          comment: null,
          physicalPartition: null,
          primaryKey: null,
          uniqueConstraints: {},
          indexes: {},
          foreignKeys: {},
          checkConstraints: {},
          triggers: { before_update: { definition: 'CREATE TRIGGER before_update' } },
          columns: {
            Total: { ...column('stored', '"Price" * quantity'), dataType: 'integer' },
          },
        },
      },
    }
    const context = await createPostgresReplayContextFromSchema(catalog)
    expect(context.tableNames()).toEqual(['Order"Items'])
    expect(context.triggerTextsForTable('Order"Items')).toEqual(['CREATE TRIGGER before_update'])
    expect(context.generatedDependenciesForTable('Order"Items')).toEqual(
      new Map([['Total', new Set(['Price', 'quantity'])]]),
    )
    expect(context.triggerTextsForTable('constructor')).toBeUndefined()
  })

  it('rejects duplicate normalized catalog identities', async () => {
    await expect(
      createPostgresReplayContextFromSchema({
        formatVersion: 2,
        coverage: 'complete',
        tables: { topics: table({}), '"topics"': table({}) },
      }),
    ).rejects.toThrow('Duplicate replay table: topics')
  })

  it('collects nested generated dependencies from the released parser facts', async () => {
    const context = await createPostgresReplayContextFromSchema(
      schema({
        score: column('stored', 'coalesce(UP, 0) + down'),
        label: column('stored', 'CASE WHEN "MixedCase" IS NULL THEN alias ELSE "MixedCase" END'),
        constant: column('stored', "'fixed'"),
        virtual: column('virtual', 'ignored'),
      }),
    )
    expect(context.generatedDependenciesForTable('topics')).toEqual(
      new Map([
        ['score', new Set(['up', 'down'])],
        ['label', new Set(['MixedCase', 'alias'])],
      ]),
    )
    expect(context.triggerTextsForTable('topics')).toEqual(['CREATE TRIGGER before_update'])
    expect(context.generatedDependenciesForTable('unknown')).toBeUndefined()
  })

  it('keeps snapshots without stored expressions independent of the parser', async () => {
    const context = await createPostgresReplayContextFromSchema(
      schema({ value: column(null, null) }),
    )
    expect(context.generatedDependenciesForTable('topics')).toEqual(new Map())
  })

  it.each(['(', '1); SELECT 2'])(
    'rejects malformed or additional expression %s',
    async (expression) => {
      await expect(
        createPostgresReplayContextFromSchema(schema({ value: column('stored', expression) })),
      ).rejects.toThrow('Unable to collect generated-column references for topics.value')
    },
  )
  it('projects trigger text and nested STORED generated dependencies from injected facts', () => {
    const context = createPostgresReplayContext({
      schema: schema({
        search_vector: column('stored', "to_tsvector('simple', coalesce(alias, ''))"),
        score: column(
          'stored',
          'fn_wilson_score_lower_bound(votes_score_up, ((votes_score_up + votes_score_none) + votes_score_down))',
        ),
        json_date: column('stored', "((data ->> 'isoDate')::date)"),
        lifecycle_time: column(
          'stored',
          'CASE WHEN expired_at IS NOT NULL THEN expired_at ELSE revoked_at END',
        ),
        virtual_value: column('virtual', 'alias'),
        plain_value: column(null, null),
      }),
      generatedColumnReferences: [
        { table: 'topics', column: 'search_vector', sourceColumns: ['alias'] },
        {
          table: 'topics',
          column: 'score',
          sourceColumns: ['votes_score_up', 'votes_score_none', 'votes_score_down'],
        },
        { table: 'topics', column: 'json_date', sourceColumns: ['data'] },
        { table: 'topics', column: 'lifecycle_time', sourceColumns: ['expired_at', 'revoked_at'] },
      ],
    })

    expect(context.triggerTextsForTable('topics')).toEqual(['CREATE TRIGGER before_update'])
    const dependencies = context.generatedDependenciesForTable('topics')
    expect(dependencies).toEqual(
      new Map([
        ['search_vector', new Set(['alias'])],
        ['score', new Set(['votes_score_up', 'votes_score_none', 'votes_score_down'])],
        ['json_date', new Set(['data'])],
        ['lifecycle_time', new Set(['expired_at', 'revoked_at'])],
      ]),
    )
    expect(context.generatedDependenciesForTable('topics')).toBe(dependencies)
    expect(context.triggerTextsForTable('unknown')).toBeUndefined()
    expect(context.generatedDependenciesForTable('unknown')).toBeUndefined()
  })

  it('keeps known tables with virtual or no-reference stored columns as empty maps', () => {
    const context = createPostgresReplayContext({
      schema: schema({
        virtual_value: column('virtual', 'alias'),
        constant_value: column('stored', "'fixed'"),
      }),
      generatedColumnReferences: [{ table: 'topics', column: 'constant_value', sourceColumns: [] }],
    })

    expect(context.generatedDependenciesForTable('topics')).toEqual(new Map())
  })

  it('requires a fact for every STORED generated expression, including no-reference expressions', () => {
    const context = createPostgresReplayContext({
      schema: schema({ constant_value: column('stored', "'fixed'") }),
      generatedColumnReferences: [],
    })

    expect(() => context.generatedDependenciesForTable('topics')).toThrow(
      'Missing generated-column reference facts for topics.constant_value',
    )
  })
})
