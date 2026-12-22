export function socketBytes(stdout, pid) {
  const bytes = new Map()
  for (const line of stdout.split('\n')) {
    if (!line.includes(`pid=${pid},`)) continue
    const socket = /\bsk:([a-f0-9]+)/u.exec(line)?.[1]
    if (socket) bytes.set(socket, Number(/bytes_received:(\d+)/u.exec(line)?.[1] ?? 0))
  }
  return bytes
}

export function growthBytes(previous, current) {
  let total = 0
  for (const [key, bytes] of current) {
    total += Math.max(0, bytes - (previous.get(key) ?? 0))
  }
  return total
}

export function nettopBytes(stdout, pid) {
  const row = stdout.split('\n').find((line) => line.includes(`.${pid},`))
  const value = row?.split(',')[1]?.trim()
  if (!value || !Number.isFinite(Number(value))) return undefined
  return new Map([['nettop', Number(value)]])
}
