import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { parse as yamlLoad } from 'yaml'
import { runAstGrepExamples } from '../ast-grep-examples/index.mts'
import { astGrepPackPaths, astGrepPackPathsFrom } from './index.mts'

const astGrepExecutable = fileURLToPath(
  new URL('../../node_modules/@ast-grep/cli/ast-grep', import.meta.url),
)

const PRODUCT = /voucha|filaments|jonathanong|account-data-requests|@local\/voucha/iu

describe('ast-grep pack', () => {
  it('resolves shipped rules and config', () => {
    const pack = astGrepPackPaths()
    expect(pack.rules).toMatch(/ast-grep\/rules$/)
    expect(pack.config).toMatch(/ast-grep\/sgconfig\.yml$/)
    expect(yamlLoad(readFileSync(pack.config, 'utf8'))).toMatchObject({
      languageGlobs: {
        Tsx: ['**/*.ts', '**/*.mts', '**/*.cts', '**/*.tsx'],
      },
    })
  })

  it('ships product-identifier-free unconditional Tsx rules with examples', () => {
    const { rules } = astGrepPackPaths()
    const files = readdirSync(rules)
      .filter((file) => file.endsWith('.yml'))
      .toSorted()
    expect(files.length).toBeGreaterThan(20)
    expect(files.filter((file) => file.endsWith('-tsx.yml'))).toEqual([])
    for (const file of files) {
      const text = readFileSync(join(rules, file), 'utf8')
      expect(text, file).not.toMatch(PRODUCT)
      const rule = yamlLoad(text) as { id?: string; language?: string; examples?: unknown[] }
      expect(rule.id, file).toBe(file.replace(/\.yml$/u, ''))
      expect(rule.language, file).toBe('Tsx')
      expect(rule.examples?.length, file).toBeGreaterThan(0)
    }
  })

  it('passes native ast-grep example replay for the shipped pack', () => {
    const pack = astGrepPackPaths()
    expect(runAstGrepExamples({ ...pack, executable: astGrepExecutable })).toBe(0)
  }, 30_000)

  it('fails closed when the pack is missing', () => {
    const root = mkdtempSync(join(tmpdir(), 'ast-grep-pack-missing-'))
    const rules = join(root, 'rules')
    mkdirSync(rules)
    writeFileSync(join(root, 'sgconfig.yml'), 'languageGlobs: {}\n')
    expect(() => astGrepPackPathsFrom('/missing/rules', join(root, 'sgconfig.yml'))).toThrow(
      'ast-grep pack is missing from the installed package',
    )
    expect(() => astGrepPackPathsFrom(rules, '/missing/sgconfig.yml')).toThrow(
      'ast-grep pack is missing from the installed package',
    )
  })
})
