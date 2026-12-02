// Resolves the highest stable pnpm release of one major whose publish time is at least
// MIN_AGE_HOURS old and writes it to $GITHUB_OUTPUT as `version`. A timed-out attempt, a dropped
// connection or a 408/429/5xx response is retried up to ATTEMPTS times, waiting 5s, then 10s.
import { appendFileSync } from 'node:fs'

import { transientReason } from '../setup-node-pnpm/bounded-download.mjs'

const ATTEMPTS = 3
const ATTEMPT_TIMEOUT_MS = 30_000
const major = process.env.PNPM_MAJOR ?? '12'
const minAgeHours = Number(process.env.MIN_AGE_HOURS ?? '168')
const registry = process.env.PNPM_REGISTRY_URL ?? 'https://registry.npmjs.org/pnpm'
// Only the tests shorten the wait; the action never sets it.
const backoffMs = Number(process.env.RESOLVE_PNPM_BACKOFF_MS ?? '5000')
const stable = new RegExp(`^${major}\\.(\\d+)\\.(\\d+)$`, 'u')

function fail(message) {
  console.error(`::error::${message}`)
  process.exit(1)
}

async function fetchPackument() {
  const response = await fetch(registry, { signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS) })
  if (!response.ok) {
    throw Object.assign(new Error(`${registry} responded ${response.status}`), {
      status: response.status,
    })
  }
  return response.json()
}

let packument
for (let attempt = 1; packument === undefined; attempt++) {
  try {
    packument = await fetchPackument()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const reason = transientReason(error)
    const note = `Could not fetch ${registry} (attempt ${attempt}/${ATTEMPTS}): ${message}`
    if (reason === undefined || attempt === ATTEMPTS) fail(note)
    const wait = backoffMs * attempt
    console.log(`::warning::${note}; ${reason}, retrying in ${wait / 1000}s`)
    await new Promise((done) => setTimeout(done, wait))
  }
}

const cutoff = Date.now() - minAgeHours * 3_600_000
const candidates = Object.keys(packument.versions ?? {})
  .map((version) => ({ version, match: stable.exec(version) }))
  .filter(({ version, match }) => {
    const published = Date.parse(packument.time?.[version] ?? '')
    return match !== null && Number.isFinite(published) && published <= cutoff
  })
  .toSorted(
    (a, b) => Number(b.match[1]) - Number(a.match[1]) || Number(b.match[2]) - Number(a.match[2]),
  )

if (candidates.length === 0) {
  fail(`No stable pnpm ${major}.x release is at least ${minAgeHours}h old.`)
}
const { version } = candidates[0]
console.log(`Resolved pnpm ${version} (published ${packument.time[version]})`)
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\n`)
