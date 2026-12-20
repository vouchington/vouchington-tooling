import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

import { afterEach, describe, expect, it, vi } from 'vitest'

const dir = join(
  resolve(dirname(fileURLToPath(import.meta.url)), '../../..'),
  '.github/actions/setup-node-pnpm',
)
type Env = Record<string, string | undefined>
const download = (await import(join(dir, 'download-bun.mjs'))) as {
  bunVersion: (source: string) => string | undefined
  platformPackage: (platform: string, arch: string, musl: boolean) => string
  downloadBun: (
    version: string,
    env: Env,
    signal: AbortSignal,
    fetchImpl: unknown,
    platform?: string,
  ) => Promise<string>
  main: (
    env: Env,
    now: number,
    fetchImpl: unknown,
    sleep?: () => Promise<void>,
    backoffMs?: number,
  ) => Promise<number>
}

afterEach(() => vi.restoreAllMocks())

function tarEntry(name: string, body: Buffer) {
  const header = Buffer.alloc(512)
  header.write(name, 0)
  header.write(body.length.toString(8).padStart(11, '0'), 124)
  const padding = Buffer.alloc(Math.ceil(body.length / 512) * 512 - body.length)
  return Buffer.concat([header, body, padding])
}

function archive(files: Record<string, string>) {
  const entries = Object.entries(files).map(([n, b]) => tarEntry(n, Buffer.from(b)))
  return gzipSync(Buffer.concat([...entries, Buffer.alloc(1024)]))
}

const integrity = (bytes: Buffer) => `sha512-${createHash('sha512').update(bytes).digest('base64')}`

function registry(tgz: Buffer, sri = integrity(tgz)) {
  const urls: string[] = []
  const fetchImpl = (url: string) => {
    urls.push(url)
    const body = url.endsWith('.tgz')
      ? tgz
      : Buffer.from(JSON.stringify({ dist: { tarball: 'https://x/bun.tgz', integrity: sri } }))
    return Promise.resolve({ ok: true, arrayBuffer: () => Promise.resolve(body) })
  }
  return { urls, fetchImpl }
}

function project(config: string | undefined) {
  const root = mkdtempSync(join(tmpdir(), 'bun-dl-'))
  if (config !== undefined) writeFileSync(join(root, '.mise.toml'), config)
  return { root, file: join(root, '.mise.toml') }
}

describe('Bun download', () => {
  it('reads the bun pin from the [tools] table only', () => {
    expect(download.bunVersion('[tools]\nnode = "24"\nbun = "1.5.0"\n')).toBe('1.5.0')
    expect(download.bunVersion('[tools]\r\n  bun = "1.5.0" # pinned\r\n')).toBe('1.5.0')
    expect(download.bunVersion('[env]\nbun = "1.5.0"\n[tools]\nnode = "24"\n')).toBeUndefined()
    expect(download.bunVersion('[tools]\nbunx = "1"\n')).toBeUndefined()
    expect(download.bunVersion('')).toBeUndefined()
  })

  it('maps Node platform and arch names to the @oven/bun package names', () => {
    expect(download.platformPackage('linux', 'x64', false)).toBe('@oven/bun-linux-x64')
    expect(download.platformPackage('linux', 'arm64', true)).toBe('@oven/bun-linux-aarch64-musl')
    expect(download.platformPackage('darwin', 'arm64', true)).toBe('@oven/bun-darwin-aarch64')
    expect(download.platformPackage('win32', 'x64', false)).toBe('@oven/bun-windows-x64')
  })

  it('installs the pinned binary on GITHUB_PATH', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const { root, file } = project('[tools]\nbun = "1.5.0"\n')
    const pathFile = join(root, 'github-path')
    writeFileSync(pathFile, '')
    const { urls, fetchImpl } = registry(archive({ 'package/bin/bun': 'BUN' }))
    const env = { BUN_VERSION_FILE: file, RUNNER_TEMP: root, GITHUB_PATH: pathFile }
    expect(await download.main(env, Date.now(), fetchImpl)).toBe(0)
    const out = join(root, 'bun-1.5.0')
    expect(readFileSync(join(out, 'bun'), 'utf8')).toBe('BUN')
    expect(statSync(join(out, 'bun')).mode & 0o111).not.toBe(0)
    expect(readFileSync(pathFile, 'utf8')).toBe(`${out}\n`)
    expect(urls[0]).toMatch(/^https:\/\/registry\.npmjs\.org\/@oven%2fbun-[a-z0-9-]+\/1\.5\.0$/u)
    expect(log).toHaveBeenCalledWith(`Installed Bun 1.5.0 to ${out}`)
  })

  it('uses bun.exe on win32', async () => {
    const { root } = project(undefined)
    const { fetchImpl } = registry(archive({ 'package/bin/bun.exe': 'win' }))
    const out = await download.downloadBun(
      '1.5.0',
      { RUNNER_TEMP: root },
      AbortSignal.timeout(5000),
      fetchImpl,
      'win32',
    )
    expect(existsSync(join(out, 'bun.exe'))).toBe(true)
  })

  it.each([
    ['a config without a bun pin', '[tools]\nnode = "24"\n'],
    ['a missing config', undefined],
  ])('skips the download for %s', async (_name, config) => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const fetchImpl = vi.fn()
    const { file } = project(config)
    expect(await download.main({ BUN_VERSION_FILE: file }, Date.now(), fetchImpl)).toBe(0)
    expect(await download.main({}, Date.now(), fetchImpl)).toBe(0)
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledWith(expect.stringContaining('skipping the Bun download'))
  })

  it('fails on a bad integrity', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { root, file } = project('[tools]\nbun = "1.5.0"\n')
    const { fetchImpl } = registry(archive({ 'package/bin/bun': 'BUN' }), 'sha512-AAAA')
    const env = { BUN_VERSION_FILE: file, RUNNER_TEMP: root }
    expect(await download.main(env, Date.now(), fetchImpl)).toBe(1)
    expect(err).toHaveBeenCalledWith(
      expect.stringContaining('Bun download attempt 1/3 failed (registry.npmjs.org)'),
    )
  })
})
