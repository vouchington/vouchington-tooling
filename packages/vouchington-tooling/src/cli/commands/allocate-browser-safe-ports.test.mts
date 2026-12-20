import { execFile as execFileCallback } from 'node:child_process'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it, type TestContext } from 'vitest'

const execFile = promisify(execFileCallback)
const scriptPath = resolve('packages/vouchington-tooling/scripts/allocate-browser-safe-ports.py')
const pythonScriptPath = JSON.stringify(scriptPath)
const prelude = `import importlib.util, errno, socket
spec = importlib.util.spec_from_file_location('allocator', ${pythonScriptPath})
allocator = importlib.util.module_from_spec(spec)
spec.loader.exec_module(allocator)
real_read_ephemeral_range = allocator.read_ephemeral_range
allocator.read_ephemeral_range = lambda: (32768, 60999)
allocator.random.shuffle = lambda items: None
def install(bind=lambda family, address: None):
    class Sock:
        def __init__(self, family, kind): self.family = family
        def bind(self, address): bind(self.family, address)
        def close(self): pass
    allocator.socket.socket = Sock
def refuse(code):
    raise OSError(code, 'refused')
`

function runAllocator(body: string) {
  return execFile('python3', ['-B', '-c', `${prelude}${body}`])
}

async function readEphemeralRange(): Promise<[number, number]> {
  const raw =
    process.platform === 'linux'
      ? readFileSync('/proc/sys/net/ipv4/ip_local_port_range', 'utf8')
      : (
          await execFile('sysctl', [
            '-n',
            'net.inet.ip.portrange.first',
            'net.inet.ip.portrange.last',
          ])
        ).stdout
  const [first, last] = raw.trim().split(/\s+/).map(Number)
  return [first!, last!]
}

function listenOnce(host: string, port: number): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(port, host, () => server.close(() => resolvePromise()))
  })
}

function parsePorts(stdout: string): number[] {
  return stdout
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((port) => Number.parseInt(port, 10))
}

describe('allocate-browser-safe-ports.py', () => {
  it('accepts explicit a custom forbidden-port list', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'allocate-policy-'))
    const forbidden = join(directory, 'forbidden.json')
    writeFileSync(forbidden, '[1,22]')
    try {
      const { stdout } = await execFile(
        'python3',
        [scriptPath, '1', '--forbidden-ports', forbidden],
        { env: { ...process.env, GITHUB_ACTIONS: '' } },
      )
      expect(parsePorts(stdout)).toHaveLength(1)
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('allocates the requested number of unique ports', async () => {
    const { stdout } = await execFile('python3', [scriptPath, '6'], {
      cwd: process.cwd(),
      env: { ...process.env, GITHUB_ACTIONS: '' },
    })
    const ports = parsePorts(stdout)

    expect(ports).toHaveLength(6)
    expect(new Set(ports).size).toBe(6)
    for (const port of ports) {
      expect(Number.isInteger(port)).toBe(true)
      expect(port).toBeGreaterThan(0)
    }
  })
  it('skips Fetch-forbidden, and ephemeral-range candidates', async () => {
    const { stdout } = await runAllocator(
      'allocator.read_ephemeral_range = lambda: (4047, 65535)\ninstall()\nprint(*allocator.allocate_ports(2000, 5000))',
    )
    const ports = parsePorts(stdout)
    const forbidden = JSON.parse(
      readFileSync(
        resolve('packages/vouchington-tooling/scripts/fetch-forbidden-ports.json'),
        'utf8',
      ),
    ) as number[]

    expect(new Set(ports).size).toBe(2000)
    expect(ports).toContain(2200)
    expect(ports.filter((port) => forbidden.includes(port))).toEqual([])
    expect(Math.max(...ports)).toBeLessThan(4047)
  })
  it('keeps Fetch-forbidden ports in one shared list', () => {
    const source = readFileSync(scriptPath, 'utf8')

    const forbidden = JSON.parse(
      readFileSync(
        resolve('packages/vouchington-tooling/scripts/fetch-forbidden-ports.json'),
        'utf8',
      ),
    )
    expect(source).toContain('from __future__ import annotations')
    expect(source).toContain('--forbidden-ports')
    expect(source).toContain('SCRIPT_DIR / "fetch-forbidden-ports.json"')
    expect(source).not.toContain('ip_local_reserved_ports')
    expect(source).not.toContain('docker version')
    expect(forbidden).toEqual(expect.arrayContaining([1, 22, 4045, 4190, 6667, 6679, 10_080]))
  })

  it('reports the actual number of exhausted allocation candidates', async () => {
    const { stdout } = await runAllocator(
      `install(lambda family, address: refuse(errno.EADDRINUSE))
try:
    allocator.allocate_ports(1, 7)
except RuntimeError as error:
    print(error)`,
    )
    expect(stdout.trim()).toBe(
      'failed to allocate 1 ports after 7 bind attempts from non-ephemeral ports',
    )
  })

  it('skips a port that is only in use on ::1', async () => {
    const { stdout } = await runAllocator(
      'install(lambda family, address: refuse(errno.EADDRINUSE) if family == socket.AF_INET6 and address[1] == 1024 else None)\nprint(*allocator.allocate_ports(2, 1000))',
    )

    expect(parsePorts(stdout)).toEqual([1025, 1026])
  })

  it('degrades to an IPv4-only check with one warning when ::1 is unavailable', async () => {
    const { stdout, stderr } = await runAllocator(
      'install(lambda family, address: refuse(errno.EAFNOSUPPORT) if family == socket.AF_INET6 else None)\nprint(*allocator.allocate_ports(2, 1000))',
    )

    expect(parsePorts(stdout)).toEqual([1024, 1025])
    expect(stderr.match(/IPv6 loopback \(::1\) is unavailable/g)).toHaveLength(1)
  })

  it('reads the ephemeral range from the platform and reports when it is unreadable', async () => {
    const { stdout, stderr } = await runAllocator(
      `allocator.read_ephemeral_range = real_read_ephemeral_range
class FakePath:
    def __init__(self, path): pass
    def read_text(self): return '32768\\t60999\\n'
allocator.Path = FakePath
allocator.sys.platform = 'linux'
print(allocator.read_ephemeral_range())
allocator.subprocess.run = lambda *a, **k: type('R', (), {'stdout': '49152\\n65535\\n'})()
allocator.sys.platform = 'darwin'
print(allocator.read_ephemeral_range())
allocator.subprocess.run = lambda *a, **k: type('R', (), {'stdout': '65535\\n49152\\n'})()
print(allocator.read_ephemeral_range())
allocator.sys.platform = 'win32'
print(allocator.read_ephemeral_range())
allocator.sys.platform = 'linux'
FakePath.read_text = lambda self: 'garbage'
print(allocator.read_ephemeral_range())
print(len(allocator.candidate_pool()) > 60000)`,
    )

    expect(stdout.trim().split('\n')).toEqual([
      '(32768, 60999)',
      '(49152, 65535)',
      '(49152, 65535)',
      'None',
      'None',
      'True',
    ])
    expect(stderr).toContain('could not read the OS ephemeral port range')
  })

  it('returns ports outside the real ephemeral range that are free on 127.0.0.1 and ::1', async (context: TestContext) => {
    const [first, last] = await readEphemeralRange()
    const { stdout } = await execFile('python3', [scriptPath, '8'], {
      env: { ...process.env, GITHUB_ACTIONS: '' },
    })
    const ports = parsePorts(stdout)

    expect(ports).toHaveLength(8)
    for (const port of ports) {
      expect(port < first || port > last).toBe(true)
      await listenOnce('127.0.0.1', port)
      await listenOnce('::1', port).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'EADDRNOTAVAIL' || error.code === 'EAFNOSUPPORT') return context.skip()
        throw error
      })
    }
  })

  it('does not advertise hold, release, stop, or check modes', async () => {
    const { stdout } = await execFile('python3', [scriptPath, '--help'])
    expect(stdout).not.toContain('--hold')
    expect(stdout).not.toContain('--release')
    expect(stdout).not.toContain('--stop')
    expect(stdout).not.toContain('--check')
  })
})
