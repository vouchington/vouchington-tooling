import { mkdir, readFile, stat, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import {
  cleanupTestHomes,
  execFileAsync,
  hostLockArgs,
  hostLockEnv,
  hostLockScript,
  completion,
  makeHome,
  spawnHostLock,
  waitForPath,
} from './with-host-lock.test-helpers.mts'

describe('with-host-lock.sh filesystem safety', () => {
  afterEach(cleanupTestHomes)

  it('rejects a symbolic-link lock root without running the command', async () => {
    const home = await makeHome()
    const realRoot = join(home, 'real-lock-root')
    const linkedRoot = join(home, 'linked-lock-root')
    const marker = join(home, 'must-not-run')
    await mkdir(realRoot)
    await symlink(realRoot, linkedRoot)

    await expect(
      execFileAsync('bash', hostLockArgs('build', 1, ['touch', marker]), {
        env: hostLockEnv(home, { HOST_LOCK_ROOT: linkedRoot }),
      }),
    ).rejects.toMatchObject({ stderr: expect.stringContaining('symbolic link') })
    await expect(stat(marker)).rejects.toMatchObject({ code: 'ENOENT' })
  }, 30_000)

  it.each(['owner.pid', 'owner.pgid'])(
    'preserves the grace period while %s contains a partial write',
    async (ownerFile) => {
      const home = await makeHome()
      const lock = join(home, '.cache/host-lock/build.lock.d')
      const marker = join(home, 'must-not-run')
      await mkdir(lock, { recursive: true })
      await writeFile(join(lock, ownerFile), '')

      await expect(
        execFileAsync('bash', hostLockArgs('build', 1, ['touch', marker]), {
          env: hostLockEnv(home),
        }),
      ).rejects.toMatchObject({ stderr: expect.stringContaining('not acquired') })
      await expect(stat(marker)).rejects.toMatchObject({ code: 'ENOENT' })
      await expect(stat(lock)).resolves.toBeDefined()
    },
  )

  // uutils coreutils (Ubuntu 25.10+) `mkdir` can exit 0 for a path another
  // process just created. This shim makes every lock-directory `mkdir` do that,
  // so a caller must not treat a successful `mkdir` as proof it owns the lock.
  it('does not acquire a held lock when mkdir also succeeds for the loser', async () => {
    const home = await makeHome()
    const shimBin = join(home, 'shim-bin')
    const ready = join(home, 'holder-ready')
    const release = join(home, 'holder-release')
    const marker = join(home, 'loser-ran')
    const { stdout: realMkdir } = await execFileAsync('which', ['mkdir'])
    await mkdir(shimBin)
    await writeFile(
      join(shimBin, 'mkdir'),
      `#!/usr/bin/env bash
case "$1" in
  *.lock.d | *.lock.reap.d) [ -d "$1" ] || ${realMkdir.trim()} "$1"; exit $? ;;
esac
exec ${realMkdir.trim()} "$@"
`,
      { mode: 0o755 },
    )

    const holder = spawnHostLock(home, 'expensive-build', 5, [
      'bash',
      '-c',
      'touch "$1"; while [ ! -e "$2" ]; do sleep 0.02; done',
      'host-lock-test',
      ready,
      release,
    ])
    const holderDone = completion(holder)
    try {
      await waitForPath(ready)

      const loser = await completion(
        spawnHostLock(home, 'expensive-build', 2, ['touch', marker], {
          PATH: `${shimBin}:${process.env.PATH ?? ''}`,
        }),
      )

      expect(loser.code).toBe(1)
      expect(loser.stderr).toContain('not acquired')
      await expect(stat(marker)).rejects.toMatchObject({ code: 'ENOENT' })
    } finally {
      await writeFile(release, '').catch(() => holder.kill('SIGTERM'))
      await holderDone
    }
    expect(holder.exitCode).toBe(0)
  }, 30_000)

  it('treats permission denial as live and uses ps for ambiguous probes', async () => {
    const source = await readFile(hostLockScript, 'utf8')

    expect(source).toContain('*[Oo]peration*not*permitted* | *[Pp]ermission*denied*) return 0')
    expect(source).toContain('ps -p "$candidate_pid" -o pid=')
    expect(source).toContain('ps -e -o pgid=')
    expect(source).toContain('while process_group_is_live "$child_pid"; do')
  }, 30_000)
})
