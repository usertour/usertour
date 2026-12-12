import type { FilePurpose } from '@prisma/client';
import { Capability } from '@usertour/types';

const MIB = 1024 * 1024;
export const UPLOAD_SIGNATURE_SECONDS = 10 * 60;
export const PENDING_LIFETIME_MS = 24 * 60 * 60 * 1000;

export const UPLOAD_POLICY: Record<
  FilePurpose,
  { maxBytes: number; capability: Capability | null }
> = {
  CONTENT_IMAGE: { maxBytes: 10 * MIB, capability: Capability.ContentUpdate },
  PROJECT_LOGO: { maxBytes: MIB, capability: Capability.ProjectManage },
  THEME_IMAGE: { maxBytes: 2 * MIB, capability: Capability.ThemeUpdate },
  ICON: { maxBytes: MIB, capability: Capability.ContentUpdate },
  USER_AVATAR: { maxBytes: 2 * MIB, capability: null },
};
