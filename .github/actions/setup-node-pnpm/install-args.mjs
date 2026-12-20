// pnpm 12 accepts only --fetch-timeout as a flag; the retry settings go through --config.*.
const FETCH_FLAGS = [
  '--fetch-timeout=15000',
  '--config.fetch-retries=3',
  '--config.fetch-retry-mintimeout=1000',
  '--config.fetch-retry-maxtimeout=5000',
]

function filterArgs(raw) {
  const args = []
  for (const line of raw.split('\n')) {
    const selector = line.trim()
    if (!selector) continue
    if (selector.startsWith('-') || /\s/u.test(selector)) {
      throw new Error(
        'install-filters expects one selector per line without spaces or leading dashes',
      )
    }
    args.push('--filter', selector)
  }
  return args.length ? ['--fail-if-no-match', ...args] : []
}

export function buildArgs(ignoreScripts, filters = '') {
  return [
    'install',
    '--frozen-lockfile',
    ...(ignoreScripts ? ['--ignore-scripts'] : []),
    ...FETCH_FLAGS,
    '--reporter=append-only',
    '--loglevel=info',
    ...filterArgs(filters),
  ]
}
