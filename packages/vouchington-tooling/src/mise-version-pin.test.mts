import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { expect, it } from 'vitest'
import { parse } from 'yaml'

interface Workflow {
  jobs?: Record<string, { steps?: { uses?: string; with?: { version?: unknown } }[] }>
}

const workflows = resolve(dirname(fileURLToPath(import.meta.url)), '../../../.github/workflows')

it('pins the mise version on every mise-action step in every workflow', () => {
  const steps = readdirSync(workflows)
    .filter((file) => /\.ya?ml$/u.test(file))
    .flatMap((file) => {
      const workflow = parse(readFileSync(join(workflows, file), 'utf8')) as Workflow
      return Object.entries(workflow.jobs ?? {}).flatMap(([job, { steps = [] }]) =>
        steps
          .filter((step) => step.uses?.startsWith('jdx/mise-action@'))
          .map((step) => ({ where: `${file}#${job}`, version: step.with?.version })),
      )
    })
  expect(steps.length).toBeGreaterThan(0)
  for (const { where, version } of steps) {
    expect(version, where).toMatch(/^\d+\.\d+\.\d+$/u)
  }
})
