/**
 * Emitted (and awaited) while a project is purged, before its content rows
 * go, so modules the projects module cannot import — files, which imports
 * projects for its permission guard — can delete what they own for it. A
 * listener that throws fails the purge, which is then retried.
 */
export const PROJECT_PURGING = 'project.purging';
