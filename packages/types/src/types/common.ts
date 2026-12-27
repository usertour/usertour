// ============================================================================
// Rich Text Node — lightweight Slate-compatible types (no slate dependency)
// ============================================================================

export interface RichTextLeaf {
  text: string;
  [key: string]: unknown;
}

export interface RichTextElement {
  type: string;
  children: RichTextNode[];
  [key: string]: unknown;
}

export type RichTextNode = RichTextLeaf | RichTextElement;

// ============================================================================

export type Pagination = {
  first?: number;
  last?: number;
  before?: string;
  after?: string;
};

// Cursors are null on an empty page, as the schema types them.
export type PageInfo = {
  endCursor: string | null;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
  startCursor: string | null;
};

// export interface Attributes {
//   [name: string]: string | number | boolean | null | undefined;
// }

export type ConditonElementState = {
  [key: string]: {
    element: HTMLElement;
    isVisable: boolean;
  };
};

export enum SDKSettingsMode {
  NORMAL = 'normal',
  PREVIEW = 'preview',
}
export type SDKSettings = {
  mode: SDKSettingsMode;
};

export type GlobalConfig = {
  isSelfHostedMode: boolean;
  /** Full public MCP endpoint, shown verbatim on Settings → MCP. */
  mcpServerUrl: string;
  apiUrl: string;
  ssoCallbackUrl: string;
  termsOfServiceUrl: string;
  privacyPolicyUrl: string;
  allowUserRegistration: boolean;
  allowProjectLevelSubscriptionManagement: boolean;
  needsSystemAdminSetup: boolean;
  require2FA: boolean;
  machineTranslationEnabled: boolean;
  /** File storage works (S3 or local disk); image uploads are disabled otherwise. */
  fileUploadEnabled: boolean;
  /** Project owners may delete their projects (PROJECT_DELETION_ENABLED). */
  projectDeletionEnabled: boolean;
  /** Deployment allows private / non-HTTPS outbound targets (webhooks, SSO discovery). */
  allowPrivateNetworkEgress: boolean;
  authProviders: string[];
  /** CRM providers whose OAuth app credentials this server holds (ADR 0013 §2). */
  configuredOAuthProviders: string[];
};
