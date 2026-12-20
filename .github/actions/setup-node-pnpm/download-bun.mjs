// Downloads the Bun release pinned in the caller's mise config from the npm registry under the
// shared deadline and puts it on GITHUB_PATH. Does nothing when the file has no `bun` pin.
// Node >= 24, no dependencies.
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'

import { getBuffer, retryDownload } from './bounded-download.mjs'
import { registryUrl } from './deadline.mjs'
import { extractFile, isMusl, verifyIntegrity } from './download-pnpm.mjs'

// Reads `bun = "<version>"` from the [tools] table of a mise config, or undefined.
export function bunVersion(source) {
  let inTools = false
  for (const line of source.split(/\r?\n/u)) {
    const table = /^\s*\[([^\]]+)\]/u.exec(line)
    if (table) inTools = table[1].trim() === 'tools'
    const pin = inTools ? /^\s*bun\s*=\s*"([^"]+)"/u.exec(line) : null
    if (pin) return pin[1]
  }
  return undefined
}

export function platformPackage(platform, arch, musl) {
  const os = platform === 'win32' ? 'windows' : platform
  const cpu = arch === 'arm64' ? 'aarch64' : arch
  return `@oven/bun-${os}-${cpu}${platform === 'linux' && musl ? '-musl' : ''}`
}

export async function downloadBun(
  version,
  env,
  signal,
  fetchImpl,
  platform = process.platform,
  touch = () => {},
) {
  const base = registryUrl(env).replace(/\/?$/u, '/')
  const name = platformPackage(platform, process.arch, platform === 'linux' && isMusl())
  const url = `${base}${name.replace('/', '%2f')}/${version}`
  const meta = JSON.parse((await getBuffer(url, signal, fetchImpl, touch)).toString('utf8'))
  const archive = await getBuffer(meta.dist.tarball, signal, fetchImpl, touch)
  verifyIntegrity(archive, meta.dist.integrity)
  const binary = platform === 'win32' ? 'bun.exe' : 'bun'
  const dir = join(env.RUNNER_TEMP || tmpdir(), `bun-${version}`)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, binary), extractFile(gunzipSync(archive), `package/bin/${binary}`))
  chmodSync(join(dir, binary), 0o755)
  return dir
}

export async function main(
  env = process.env,
  now = Date.now(),
  fetchImpl = fetch,
  sleep,
  backoffMs,
) {
  const file = (env.BUN_VERSION_FILE ?? '').trim()
  const version = file && existsSync(file) ? bunVersion(readFileSync(file, 'utf8')) : undefined
  if (version === undefined) {
    console.log(`No bun pin in ${file || 'bun-version-file'}; skipping the Bun download`)
    return 0
  }
  return retryDownload(
    'Bun download',
    async (signal, touch) => {
      const dir = await downloadBun(version, env, signal, fetchImpl, undefined, touch)
      if (env.GITHUB_PATH) appendFileSync(env.GITHUB_PATH, `${dir}\n`)
      console.log(`Installed Bun ${version} to ${dir}`)
    },
    env,
    now,
    sleep,
    backoffMs,
  )
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = await main()
