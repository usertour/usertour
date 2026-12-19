import { createContext, type ReactNode, useContext } from 'react';

const UploadProjectContext = createContext<string | undefined>(undefined);

export interface UploadProjectProviderProps {
  /** The project that owns the resource being edited in this subtree. */
  projectId: string | undefined;
  children: ReactNode;
}

/**
 * Pins file uploads in a subtree to the project that owns the edited resource
 * (theme, content, project settings), so opening a link to another project —
 * or switching the active project in another tab — never uploads files into
 * the wrong project.
 */
export const UploadProjectProvider = ({ projectId, children }: UploadProjectProviderProps) => (
  <UploadProjectContext.Provider value={projectId}>{children}</UploadProjectContext.Provider>
);

export const useUploadProjectId = (): string | undefined => useContext(UploadProjectContext);
