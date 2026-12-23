import {
  DEFAULT_STORYBOOK_PROGRESS_PREFIX as REPORTER_PREFIX,
  formatStorybookProgressMarker,
} from '@vouchington/vitest/diagnostics'
import { describe, expect, it } from 'vitest'

import {
  DEFAULT_STORYBOOK_PROGRESS_PREFIX,
  latestStorybookProgressSequence,
} from './progress-marker.mts'

describe('Storybook progress markers', () => {
  it('reads the markers the published reporter writes by default', () => {
    expect(DEFAULT_STORYBOOK_PROGRESS_PREFIX).toBe(REPORTER_PREFIX)
    const text =
      formatStorybookProgressMarker(3, 'module-end', 'z') +
      formatStorybookProgressMarker(4, 'test-start', 'z', undefined, 'name')
    expect(latestStorybookProgressSequence(text, DEFAULT_STORYBOOK_PROGRESS_PREFIX)).toBe(3)
  })

  it('reads the latest sequence for the matching prefix only', () => {
    const text = [
      formatStorybookProgressMarker(2, 'module-start', 'a', '[a.b]'),
      formatStorybookProgressMarker(9, 'module-end', 'a', '[a.b]'),
      formatStorybookProgressMarker(4, 'module-end', 'a', '[a.b]'),
      formatStorybookProgressMarker(99, 'module-end', 'a', '[axb]'),
      `[a.b] seq=${'9'.repeat(30)} event=module-end`,
    ].join('')
    expect(latestStorybookProgressSequence(text, '[a.b]')).toBe(9)
    expect(latestStorybookProgressSequence(text, '[other]')).toBeNull()
  })
})
