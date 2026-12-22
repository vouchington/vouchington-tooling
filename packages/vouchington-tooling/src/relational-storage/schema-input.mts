/** Only the schema facts used by relational-storage checks. */
export type StorageColumn = {
  type: string
  defaultExpression: string | null
  generatedExpression: string | null
  identity: string | null
}

export type StorageTable = {
  columns: Record<string, StorageColumn>
  primaryKey: { columns: readonly string[] } | null
  checkConstraints: Record<string, string>
  foreignKeys: Record<
    string,
    {
      columns: readonly string[]
      referencedTable: string
      referencedColumns: readonly string[]
      validated: boolean
    }
  >
}

export type StorageSchema = {
  tables: Record<string, StorageTable>
  enums: Record<string, unknown>
}
