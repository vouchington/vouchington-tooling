import { describe, expect, it } from 'vitest'

import type { ContractSchema } from '../openapi-document/contract-schema-types.mts'
import { validateResponseContract } from './contract-schema-validator.mts'

describe('validateResponseContract', () => {
  it('requires own fields while accepting explicitly declared prototype-named fields', () => {
    const schema: ContractSchema = {
      root: {
        type: 'object',
        properties: { constructor: { required: true, schema: { type: 'number' as const } } },
        additionalProperties: false,
      },
      definitions: {},
    }
    expect(validateResponseContract(schema, {})).toEqual([
      expect.objectContaining({ kind: 'missing-required' }),
    ])
    expect(validateResponseContract(schema, { constructor: 1 })).toEqual([])
  })

  it('accepts primitives, literals, null, unknown, and refs', () => {
    const schema: ContractSchema = {
      root: {
        type: 'object',
        properties: {
          flag: { required: true, schema: { type: 'boolean' } },
          count: { required: true, schema: { type: 'number' } },
          label: { required: true, schema: { type: 'literal', value: 'ok' } },
          empty: { required: true, schema: { type: 'null' } },
          any: { required: true, schema: { type: 'unknown' } },
          nested: { required: true, schema: { type: 'ref', name: 'Nested' } },
        },
        additionalProperties: false,
      },
      definitions: {
        Nested: {
          type: 'object',
          properties: { id: { required: true, schema: { type: 'string' } } },
          additionalProperties: false,
        },
      },
    }

    expect(
      validateResponseContract(schema, {
        flag: true,
        count: 1,
        label: 'ok',
        empty: null,
        any: { free: true },
        nested: { id: 'one' },
      }),
    ).toEqual([])
    expect(validateResponseContract(schema, { flag: 'no' })).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: '$.flag',
          kind: 'type',
          message: expect.stringContaining('boolean'),
        }),
      ]),
    )
  })

  it('validates tuples, unions, and intersections', () => {
    const schema: ContractSchema = {
      root: {
        type: 'object',
        properties: {
          tuple: {
            required: true,
            schema: {
              type: 'tuple',
              items: [{ type: 'string' }, { type: 'number' }],
              optionalItems: 1,
              rest: { type: 'boolean' },
            },
          },
          choice: {
            required: true,
            schema: {
              type: 'union',
              variants: [
                { type: 'literal', value: 'a' },
                { type: 'literal', value: 'b' },
              ],
            },
          },
          details: {
            required: true,
            schema: {
              type: 'intersection',
              variants: [
                {
                  type: 'object',
                  properties: { enabled: { required: true, schema: { type: 'boolean' } } },
                  additionalProperties: false,
                },
                {
                  type: 'object',
                  properties: { label: { required: false, schema: { type: 'string' } } },
                  additionalProperties: { type: 'number' },
                },
              ],
            },
          },
        },
        additionalProperties: false,
      },
      definitions: {},
    }

    expect(
      validateResponseContract(schema, {
        tuple: ['one', 2, true],
        choice: 'a',
        details: { enabled: true, label: 'x', extra: 1 },
      }),
    ).toEqual([])
    expect(
      validateResponseContract(schema, {
        tuple: [1],
        choice: 'c',
        details: { enabled: true, surprise: 'no' },
      }),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: '$.tuple[0]', kind: 'type' }),
        expect.objectContaining({ path: '$.choice', kind: 'type' }),
        expect.objectContaining({ path: '$.details{*}', kind: 'type' }),
      ]),
    )
  })

  it('rejects short, overlong, and non-array tuples plus unknown refs', () => {
    const schema: ContractSchema = {
      root: {
        type: 'tuple',
        items: [{ type: 'string' }, { type: 'number' }],
        optionalItems: 0,
      },
      definitions: {},
    }
    expect(validateResponseContract(schema, ['a'])).toEqual([
      expect.objectContaining({
        path: '$',
        kind: 'type',
        message: expect.stringContaining('at least'),
      }),
    ])
    expect(validateResponseContract(schema, ['a', 1, true])).toEqual([
      expect.objectContaining({
        path: '$',
        kind: 'type',
        message: expect.stringContaining('at most'),
      }),
    ])
    expect(validateResponseContract(schema, 'nope')).toEqual([
      expect.objectContaining({
        path: '$',
        kind: 'type',
        message: expect.stringContaining('tuple'),
      }),
    ])
    expect(() =>
      validateResponseContract({ root: { type: 'ref', name: 'Missing' }, definitions: {} }, {}),
    ).toThrow('Unknown response contract schema reference')
  })

  it('follows refs while collecting intersection shapes', () => {
    const schema: ContractSchema = {
      root: {
        type: 'intersection',
        variants: [
          {
            type: 'intersection',
            variants: [
              { type: 'ref', name: 'Left' },
              { type: 'ref', name: 'Right' },
            ],
          },
        ],
      },
      definitions: {
        Left: {
          type: 'object',
          properties: { id: { required: true, schema: { type: 'string' } } },
          additionalProperties: false,
        },
        Right: {
          type: 'object',
          properties: { name: { required: true, schema: { type: 'string' } } },
          additionalProperties: false,
        },
      },
    }
    expect(validateResponseContract(schema, { id: '1', name: 'n' })).toEqual([])
    expect(validateResponseContract(schema, { id: '1', name: 'n', extra: 1 })).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: '$.extra', kind: 'unexpected' })]),
    )
  })

  it('reports unexpected fields for intersections without additional properties', () => {
    const schema: ContractSchema = {
      root: {
        type: 'intersection',
        variants: [
          {
            type: 'object',
            properties: { id: { required: true, schema: { type: 'string' } } },
            additionalProperties: false,
          },
          {
            type: 'object',
            properties: { name: { required: true, schema: { type: 'string' } } },
            additionalProperties: false,
          },
        ],
      },
      definitions: {},
    }
    expect(validateResponseContract(schema, { id: '1', name: 'n', extra: true })).toEqual([
      expect.objectContaining({ path: '$.extra', kind: 'unexpected' }),
    ])
    expect(validateResponseContract(schema, 'nope')).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: '$', kind: 'type' })]),
    )
  })

  it('rejects non-array values for array schemas and reports union mismatches', () => {
    const schema: ContractSchema = {
      root: {
        type: 'object',
        properties: {
          ids: { required: true, schema: { type: 'array', items: { type: 'string' } } },
        },
        additionalProperties: false,
      },
      definitions: {},
    }
    expect(validateResponseContract(schema, { ids: 'nope' })).toEqual([
      expect.objectContaining({
        path: '$.ids',
        kind: 'type',
        message: expect.stringContaining('array'),
      }),
    ])
    expect(validateResponseContract(schema, { ids: ['ok'], 'x-id': true })).toEqual([
      expect.objectContaining({ path: '$["x-id"]', kind: 'unexpected' }),
    ])
    expect(validateResponseContract({ root: { type: 'null' }, definitions: {} }, [])).toEqual([
      expect.objectContaining({
        path: '$',
        kind: 'type',
        message: expect.stringContaining('null'),
      }),
    ])
    expect(
      validateResponseContract(
        {
          root: {
            type: 'intersection',
            variants: [
              { type: 'string' },
              {
                type: 'object',
                properties: { id: { required: true, schema: { type: 'string' } } },
                additionalProperties: false,
              },
            ],
          },
          definitions: {},
        },
        { id: '1' },
      ),
    ).toEqual(expect.arrayContaining([expect.objectContaining({ path: '$', kind: 'type' })]))
  })
})

describe('response validation against explicit schemas', () => {
  it.each(['constructor', 'toString', '__proto__'])('handles the own JSON key %s', (key) => {
    const body: unknown = JSON.parse(`{"${key}":1}`)
    const schema: ContractSchema = {
      root: { type: 'object', properties: {}, additionalProperties: false },
      definitions: {},
    }
    expect(validateResponseContract(schema, body)).toEqual([
      expect.objectContaining({ kind: 'unexpected' }),
    ])
    const declared: ContractSchema = {
      root: {
        type: 'object',
        properties: { [key]: { required: true, schema: { type: 'number' } } },
        additionalProperties: false,
      },
      definitions: {},
    }
    expect(validateResponseContract(declared, body)).toEqual([])
    expect(validateResponseContract(declared, {})).toEqual([
      expect.objectContaining({ kind: 'missing-required' }),
    ])
    expect(validateResponseContract(declared, { [key]: false })).toEqual([
      expect.objectContaining({ kind: 'type' }),
    ])
  })

  it('rejects items in an empty tuple', () => {
    const schema: ContractSchema = {
      root: { type: 'tuple', items: [], optionalItems: 0 },
      definitions: {},
    }
    expect(validateResponseContract(schema, [])).toEqual([])
    expect(validateResponseContract(schema, [null])).not.toEqual([])
  })

  it('normalizes paths in optional arrays and dictionaries', () => {
    const item = {
      type: 'object',
      properties: { id: { required: true, schema: { type: 'string' } } },
      additionalProperties: false,
    } as const
    const schema: ContractSchema = {
      root: {
        type: 'object',
        properties: {
          rows: { required: false, schema: { type: 'array', items: item } },
          byId: {
            required: false,
            schema: { type: 'object', properties: {}, additionalProperties: item },
          },
        },
        additionalProperties: false,
      },
      definitions: {},
    }
    expect(validateResponseContract(schema, {})).toEqual([])
    expect(
      validateResponseContract(schema, {
        rows: [{ extra: true }],
        byId: { dynamic: { extra: 1 } },
      }),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: '$.rows[*].id', kind: 'missing-required' }),
        expect.objectContaining({ path: '$.rows[*].extra', kind: 'unexpected' }),
        expect.objectContaining({ path: '$.byId{*}.id', kind: 'missing-required' }),
        expect.objectContaining({ path: '$.byId{*}.extra', kind: 'unexpected' }),
      ]),
    )
  })
})
