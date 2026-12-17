export const RUNTIME_PATHS = Symbol('RUNTIME_PATHS');

export interface RuntimePaths {
  readonly dataDir: string;
  readonly storageRoot: string;
  readonly databasePath: string;
  readonly identityPath: string;
  readonly requiredDirectories: readonly string[];
}
