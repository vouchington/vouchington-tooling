import type { SharedContext } from '../shared-context/index.mts'
import { checkDockerWorkspaceUserDocument } from './docker-workspace-user.mts'
import { checkNoPullRequestTargetDocument } from './pull-request-target.mts'
import { ghaFileKind, loadWorkflowDocument, type GhaWorkspacePolicyOptions } from './shared.mts'
import { checkNoSparseCheckoutDocument } from './sparse-checkout.mts'

export type { GhaWorkspacePolicyOptions } from './shared.mts'

export async function checkGhaWorkspacePolicy(
  ctx: SharedContext,
  options: GhaWorkspacePolicyOptions = {},
): Promise<{ errors: string[] }> {
  const errors: string[] = []
  if (!ctx.isInsideGitRepo) return { errors }
  for (const file of ctx.trackedFiles) {
    const kind = ghaFileKind(file, options)
    if (!kind) continue
    const document = loadWorkflowDocument(ctx, file, errors)
    checkNoSparseCheckoutDocument(file, document, kind, errors)
    checkDockerWorkspaceUserDocument(file, document, kind, errors)
    if (kind === 'workflow') checkNoPullRequestTargetDocument(file, document, errors)
  }
  return { errors }
}
