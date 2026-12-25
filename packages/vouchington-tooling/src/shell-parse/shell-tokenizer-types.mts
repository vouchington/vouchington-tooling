export type ShellWord = { expandable: boolean; operator?: true; value: string }

export type ShellTokenizeOptions = {
  /** Keep `(` and `)` inside words instead of emitting them as operator tokens. */
  keepParentheses?: boolean
  /** Tag command-separator tokens (`;`, `&`, `&&`, `|`, `||`, `(`, `)`, newline) with `operator`. */
  markOperators?: boolean
  splitRedirections?: boolean
}
