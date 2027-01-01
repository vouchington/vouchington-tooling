import http from 'node:http'
import { connect } from 'node:net'
import { listenOnFetchSafeLoopback } from '@vouchington/utils/fetch-ports'
import { expect, it, vi } from 'vitest'
import { createTraceProxy } from './trace-proxy.mts'

it.each([
  ['no framing', '\r\n', ''],
  ['zero length', 'Content-Length: 0\r\n\r\n', ''],
  ['fixed length', 'Content-Length: 5\r\n\r\nhello', 'hello'],
  ['chunked', 'Transfer-Encoding: chunked\r\n\r\n2\r\nhe\r\n3\r\nllo\r\n0\r\n\r\n', 'hello'],
])('preserves POST body semantics with %s', async (_, framing, expected) => {
  let received: string | undefined
  let encoding: string | undefined
  const upstream = http.createServer(async (req, res) => {
    encoding = req.headers['transfer-encoding']
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(Buffer.from(chunk as Uint8Array))
    received = Buffer.concat(chunks).toString()
    res.end()
  })
  const origin = await listenOnFetchSafeLoopback(upstream)
  const forwarded = vi.spyOn(globalThis, 'fetch')
  try {
    const proxy = await createTraceProxy(0, origin)
    try {
      // Send exact HTTP/1 framing without letting the client infer a body.
      const { host, hostname, port } = new URL(proxy.origin)
      const socket = connect(Number(port), hostname)
      const headers = `POST / HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n`
      socket.write(headers + framing)
      let response = ''
      for await (const chunk of socket) response += String(chunk)
      expect(response).toContain('200 OK')
      expect(received).toBe(expected)
      const body = forwarded.mock.calls.at(-1)?.[1]?.body
      expect(body).toEqual(expected ? expect.any(ReadableStream) : null)
      if (!expected) expect(encoding).toBeUndefined()
    } finally {
      await proxy.close()
    }
  } finally {
    forwarded.mockRestore()
    upstream.close()
  }
})
