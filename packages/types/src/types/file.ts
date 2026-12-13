/**
 * What an uploaded file is for. Picks its size limit
 * (`FILE_PURPOSE_MAX_BYTES` in @usertour/constants); values match the Prisma
 * `FilePurpose` enum.
 */
export enum FilePurpose {
  PROJECT_LOGO = 'PROJECT_LOGO',
  CONTENT_ICON = 'CONTENT_ICON',
  CONTENT_IMAGE = 'CONTENT_IMAGE',
  THEME_IMAGE = 'THEME_IMAGE',
  THEME_AVATAR = 'THEME_AVATAR',
}
