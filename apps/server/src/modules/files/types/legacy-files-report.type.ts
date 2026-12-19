/** What a legacy file backfill found (and, with `--apply`, registered). */
export type LegacyFilesReport = {
  /** Projects using at least one legacy file. */
  projects: number;
  /** Distinct keys found whose object exists. */
  keys: number;
  /** (project, key) pairs whose object exists: the rows the backfill wants. */
  references: number;
  /** Total size of the objects found, in bytes. */
  bytes: number;
  /** Keys used by more than one project, with how many. */
  sharedKeys: { key: string; projects: number }[];
  /** Keys found in project data with no object behind them; skipped. */
  missingKeys: string[];
  /** Keys whose object isn't one of the image types uploads accept. */
  nonImageKeys: string[];
  /** Rows created; 0 in dry-run mode. */
  registered: number;
};
