/**
 * What a project file is for. Picks its size limit
 * (`FILE_PURPOSE_MAX_BYTES` in @usertour/constants); stored as text in
 * `File.purpose`.
 */
export enum FilePurpose {
  PROJECT_LOGO = 'PROJECT_LOGO',
  CONTENT_ICON = 'CONTENT_ICON',
  CONTENT_IMAGE = 'CONTENT_IMAGE',
  THEME_IMAGE = 'THEME_IMAGE',
  THEME_AVATAR = 'THEME_AVATAR',
}

/** User-scoped uploads have their own allowlist, independent of project permissions. */
export enum UserFilePurpose {
  PROFILE_AVATAR = 'PROFILE_AVATAR',
}
