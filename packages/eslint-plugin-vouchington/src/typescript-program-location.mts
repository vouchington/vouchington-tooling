import {
  findVariable,
  normalizeFilename,
  propertyName,
  unwrap,
  type RuleContextLike,
} from './ast-helpers.mts'
import {
  matchesFileGlobs,
  resolveFileMatchOptions,
  stringArray,
  type FileMatchOptions,
} from './file-match.mts'
import construction from './typescript-program-construction.cjs'

type ProgramLocationOptions = FileMatchOptions & {
  modules: readonly string[]
  factories: readonly string[]
  owners: readonly string[]
}

function resolveProgramLocationOptions(raw: unknown): ProgramLocationOptions | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null
  // oxlint-disable-next-line no-mistakes/ts-no-const-aliases -- Preserve the validated unknown-to-record boundary for option parsing.
  const record = raw as Record<string, unknown>
  const modules = stringArray(record.modules)
  const factories = stringArray(record.factories)
  const owners = stringArray(record.owners)
  const files = resolveFileMatchOptions(record)
  if (!modules?.length || !factories?.length || !owners?.length || !files) return null
  return {
    modules,
    factories,
    owners: owners.map((file) => file.replace(/^(?:\.\/)+/, '')),
    ...files,
  }
}

export function createTypescriptProgramLocationRule() {
  return {
    meta: {
      type: 'problem' as const,
      docs: {
        description: 'keep configured compiler factories in their owner files',
      },
      schema: [
        {
          type: 'object',
          additionalProperties: false,
          properties: {
            modules: { type: 'array', items: { type: 'string' } },
            factories: { type: 'array', items: { type: 'string' } },
            owners: { type: 'array', items: { type: 'string' } },
            include: { type: 'array', items: { type: 'string' } },
            exclude: { type: 'array', items: { type: 'string' } },
            includeFiles: { type: 'array', items: { type: 'string' } },
          },
        },
      ],
      messages: {
        constructionOwner: 'Construct configured compiler factories only in their owner files.',
      },
    },
    create(context: RuleContextLike) {
      const options = resolveProgramLocationOptions(context.options[0])
      if (!options || !matchesFileGlobs(context, options)) return {}
      const filename = normalizeFilename(context).replace(/^(?:\.\/)+/, '')
      if (options.owners.includes(filename)) return {}
      const rule = construction.createTypescriptProgramConstructionRule({
        findVariable,
        propertyName,
        unwrap,
        options,
      })
      return rule.create(context)
    },
  }
}
