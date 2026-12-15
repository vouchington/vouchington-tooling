import ts from './typescript-api.mts'

export function createQueryFixture(sources: { contracts: string; calls: string }) {
  const options: ts.CompilerOptions = {
    strict: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
  }
  const contracts = '/virtual/contracts.ts'
  const calls = '/virtual/calls.ts'
  const files = new Map([
    [contracts, sources.contracts],
    [calls, sources.calls],
  ])
  const host = ts.createCompilerHost(options, true)
  const original = host.getSourceFile.bind(host)
  host.getSourceFile = (file, version, ...args) => {
    const text = files.get(file)
    return text === undefined
      ? original(file, version, ...args)
      : ts.createSourceFile(file, text + '\nexport {}', version, true)
  }
  const program = ts.createProgram([contracts, calls], options, host)
  for (const file of files.keys()) {
    const source = program.getSourceFile(file)!
    const errors = [
      ...program.getSyntacticDiagnostics(source),
      ...program.getSemanticDiagnostics(source),
    ]
    if (errors.length) throw new Error(ts.formatDiagnostics(errors, host))
  }
  return { program, contracts, calls: program.getSourceFile(calls)! }
}
