export interface SchemaIssue {
  /** JSON Pointer to the offending value, e.g. `/store/book/0/price` */
  path: string;
  message: string;
  keyword: string;
}

export type SchemaValidation =
  | { ok: true; issues: SchemaIssue[] }
  | { ok: false; message: string };
