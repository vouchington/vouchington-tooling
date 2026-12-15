export type ContractValidationIssue = {
  path: string
  kind: 'missing-required' | 'unexpected' | 'type'
  message: string
}
