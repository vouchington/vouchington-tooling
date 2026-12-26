import { beforeAll, describe, expect, it, vi } from 'vitest'
import { initSqlAst } from './index.mts'

describe('sql-ast', () => {
  beforeAll(async () => {
    await initSqlAst()
  })

  it('is idempotent when initSqlAst is called twice', async () => {
    await expect(initSqlAst()).resolves.toBeUndefined()
  })
})

describe('sql-ast loader errors', () => {
  it('requires initSqlAst before parse helpers', async () => {
    vi.resetModules()
    const fresh = await import('./index.mts')
    expect(() => fresh.parseSql('SELECT 1;')).toThrow(
      'initSqlAst() must be awaited before calling parse helpers',
    )
  })

  it('wraps a missing parser package', async () => {
    vi.resetModules()
    const fresh = await import('./index.mts')
    await expect(
      fresh.initSqlAst(() =>
        Promise.reject(
          Object.assign(new Error('Cannot find package'), { code: 'ERR_MODULE_NOT_FOUND' }),
        ),
      ),
    ).rejects.toBeInstanceOf(fresh.MissingSqlAstParserError)
  })

  it('rethrows unexpected parser import failures', async () => {
    vi.resetModules()
    const fresh = await import('./index.mts')
    await expect(fresh.initSqlAst(() => Promise.reject(new Error('boom')))).rejects.toThrow('boom')
  })

  it('maps module-not-found only when the import error has that code', async () => {
    vi.resetModules()
    const fresh = await import('./index.mts')
    await expect(fresh.initSqlAst(() => Promise.reject('nope'))).rejects.toBe('nope')
    await expect(fresh.initSqlAst(() => Promise.reject(null))).rejects.toBeNull()
    await expect(
      fresh.initSqlAst(() => Promise.reject(Object.assign(new Error('x'), { code: 'OTHER' }))),
    ).rejects.toThrow('x')
  })

  it('clears loader state when initSqlAst fails', async () => {
    vi.resetModules()
    const fresh = await import('./index.mts')
    await expect(fresh.initSqlAst(() => Promise.reject(new Error('load failed')))).rejects.toThrow(
      'load failed',
    )
    await expect(fresh.initSqlAst()).resolves.toBeUndefined()
  })
})
