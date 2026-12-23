/** Prefix of the lines that `@vouchington/vitest/diagnostics`' Storybook progress reporter writes. */
export const DEFAULT_STORYBOOK_PROGRESS_PREFIX = '[vitest-browser-progress]'

/** Highest sequence among the module events in `text`, or null when there is none. */
export function latestStorybookProgressSequence(text: string, prefix: string): number | null {
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(`${escaped} seq=(\\d+) event=module-(?:collected|start|end)\\b`, 'g')
  let latest: number | null = null
  for (const match of text.matchAll(pattern)) {
    const sequence = Number(match[1])
    if (Number.isSafeInteger(sequence)) latest = Math.max(latest ?? 0, sequence)
  }
  return latest
}
