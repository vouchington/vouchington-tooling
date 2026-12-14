import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it, onTestFinished } from 'vitest'
import {
  cleanupTestHomes,
  completion,
  execFileAsync,
  hostLockArgs,
  hostLockEnv,
  makeHome,
} from './with-host-lock.test-helpers.mts'

// The wrapper releases the command only after publishing owner.pid and owner.pgid.
// Keep the slot occupied until the test closes stdin, even if the other caller starts late.
function holdSlot(home: string, extraArgs: string[]) {
  const command = ['bash', '-c', 'echo ready; read -r _ || exit 0']
  const child = spawn('bash', hostLockArgs('memory-heavy', 5, command, extraArgs), {
    env: hostLockEnv(home),
  })
  const done = completion(child)
  async function release() {
    child.stdin.end()
    await done
  }
  onTestFinished(release)
  const ready = Promise.race([
    once(child.stdout, 'data'),
    done.then(({ code, stderr }) => {
      throw new Error(`Slot holder exited before readiness (${code}): ${stderr}`)
    }),
  ])
  return { ready, release }
}

describe('with-host-lock.sh slot pools', () => {
  afterEach(cleanupTestHomes)

  it('allows only the configured number of callers into a slot pool', async () => {
    const home = await makeHome()
    const extraArgs = ['--slots', '2']
    const first = holdSlot(home, extraArgs)
    await first.ready
    const second = holdSlot(home, extraArgs)
    await second.ready
    const slot1 = join(home, '.cache/host-lock/memory-heavy-slot-1.lock.d')
    const slot2 = join(home, '.cache/host-lock/memory-heavy-slot-2.lock.d')
    const [firstPid, secondPid] = await Promise.all([
      readFile(join(slot1, 'owner.pid'), 'utf8').then((text) => text.trim()),
      readFile(join(slot2, 'owner.pid'), 'utf8').then((text) => text.trim()),
    ])

    const marker = join(home, 'must-not-run')
    const rejection = await execFileAsync(
      'bash',
      hostLockArgs('memory-heavy', 1, ['touch', marker], extraArgs),
      { env: hostLockEnv(home) },
    ).then(
      () => {
        throw new Error('expected acquire timeout')
      },
      (error: unknown) => error as { stderr: string },
    )
    expect(rejection.stderr).toContain('not acquired')
    expect(rejection.stderr).toMatch(
      new RegExp(
        String.raw`with-host-lock: memory-heavy waited \d+s; memory-heavy-slot-1 owner pid=${firstPid} pgid=`,
      ),
    )
    expect(rejection.stderr).toMatch(
      new RegExp(
        String.raw`with-host-lock: memory-heavy waited \d+s; memory-heavy-slot-2 owner pid=${secondPid} pgid=`,
      ),
    )
    await expect(stat(marker)).rejects.toMatchObject({ code: 'ENOENT' })

    await first.release()
    await expect(
      execFileAsync('bash', hostLockArgs('memory-heavy', 3, ['touch', marker], extraArgs), {
        env: hostLockEnv(home),
      }),
    ).resolves.toMatchObject({
      stderr: expect.stringMatching(/^with-host-lock: memory-heavy acquired after \d+s\n$/),
    })
    await expect(readFile(marker, 'utf8')).resolves.toBe('')

    await second.release()
  }, 30_000)

  it('keeps slot one stable when callers use different pool capacities', async () => {
    const home = await makeHome()
    const holder = holdSlot(home, ['--slots', '2'])
    await holder.ready

    const marker = join(home, 'must-not-run')
    await expect(
      execFileAsync('bash', hostLockArgs('memory-heavy', 1, ['touch', marker], ['--slots', '1']), {
        env: hostLockEnv(home),
      }),
    ).rejects.toMatchObject({
      stderr: expect.stringContaining('not acquired'),
    })
    await expect(stat(marker)).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(stat(join(home, '.cache/host-lock/memory-heavy.lock.d'))).rejects.toMatchObject({
      code: 'ENOENT',
    })

    await holder.release()
  }, 30_000)
})
