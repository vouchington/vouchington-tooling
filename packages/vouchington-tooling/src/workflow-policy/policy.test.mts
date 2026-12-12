import { describe, expect, it } from 'vitest'

import { callerCalleePermissionMismatches } from './permission-mismatches.mts'
import { missingTopLevelPermissionPaths, parseWorkflow } from './permissions.mts'
import type { WorkflowTopology } from './types.mts'

const callerPath = 'automation/release.yml'
const calleePath = 'automation/publish.yml'
const callerId = `${callerPath}#publish`
const calleeId = `${calleePath}#upload`

function topology(): WorkflowTopology {
  return {
    workflows: [
      { id: callerPath, path: callerPath, jobIds: [callerId] },
      { id: calleePath, path: calleePath, jobIds: [calleeId], callable: true },
    ],
    jobs: [
      { id: callerId, workflowId: callerPath, key: 'publish', steps: [] },
      {
        id: calleeId,
        workflowId: calleePath,
        key: 'upload',
        steps: [],
      },
    ],
    edges: [{ kind: 'calls', local: true, from: callerId, to: calleePath }],
  }
}

describe('consumer supplied workflow policies', () => {
  it('compares reusable workflow permissions from supplied documents', () => {
    const documents = {
      [callerPath]: parseWorkflow(
        'on: push\njobs:\n  publish:\n    uses: ./publish.yml\n    permissions:\n      contents: read\n',
      ),
      [calleePath]: parseWorkflow(
        'on:\n  workflow_call:\npermissions:\n  contents: write\njobs:\n  upload:\n    runs-on: ubuntu-latest\n',
      ),
    }
    expect(missingTopLevelPermissionPaths(documents)).toEqual([callerPath])
    expect(callerCalleePermissionMismatches(topology(), documents)).toEqual([
      `  ${callerPath} job "publish" → ${calleePath}: caller grants {"contents":"read"}, callee requires {"contents":"write"}`,
    ])
    documents[callerPath].jobs!.publish!.permissions = { contents: 'write' }
    expect(callerCalleePermissionMismatches(topology(), documents)).toEqual([])
  })
})
