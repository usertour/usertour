export interface Config {
  nest: {
    port: number;
  };
  cors: {
    enabled: boolean;
  };
  swagger: {
    enabled: boolean;
    title: string;
    description: string;
    version: string;
    path: string;
  };
  graphql: {
    playgroundEnabled: boolean;
    debug: boolean;
    schemaDestination: string;
    sortSchema: boolean;
  };
  database: {
    host: string;
    port: number;
    user: string;
    password: string;
    database: string;
    schema: string;
    url: string;
  };
  email: {
    host: string;
    port: number;
    user: string;
    pass: string;
  };
  redis: {
    host: string;
    port: number;
    username: string;
    password: string;
    tls: boolean;
    /** Logical database index (0-15). */
    db: number;
  };
  app: {
    homepageUrl: string;
    termsOfServiceUrl: string;
    privacyPolicyUrl: string;
    apiUrl: string;
    mcpServerUrl: string;
    docUrl: string;
    ssoCallbackUrl: string;
  };
  storage: {
    /** STORAGE_TYPE when set, otherwise s3 when any S3 setting is present, else local. */
    type: 's3' | 'local';
    /** Whether STORAGE_TYPE chose the driver. A broken forced driver fails the boot. */
    typeForced: boolean;
    /** Base URL uploaded files are served from, without a trailing slash; '' when unset. */
    publicUrl: string;
    /**
     * Base URLs that files uploaded before the files table existed were
     * served from, without a trailing slash (used by the manual legacy-file
     * backfill CLI). Empty on the local driver, which never held such files.
     */
    legacyPublicUrls: string[];
    /** Absolute directory the local driver stores files in. */
    localPath: string;
    s3: {
      region: string;
      endpoint: string;
      accessKeyId: string;
      secretAccessKey: string;
      bucket: string;
      forcePathStyle: boolean;
      /** Browser-reachable endpoint for presigned uploads when `endpoint` is internal. */
      presignedUrlBase: string;
    };
  };
  auth: {
    mockatoo: {
      enabled: boolean;
      origin: string;
    };
    cookie: {
      secure: boolean;
      domain: string;
    };
    email: {
      enabled: boolean;
      sender: string;
      resendApiKey: string;
    };
    jwt: {
      secret: string;
      refreshSecret: string;
      expiresIn: string;
      refreshExpiresIn: string;
    };
    github: {
      enabled: boolean;
      clientId: string;
      clientSecret: string;
      callbackUrl: string;
    };
    google: {
      enabled: boolean;
      clientId: string;
      clientSecret: string;
      callbackUrl: string;
    };
  };
  stripe: {
    apiKey: string;
    webhookSecret: {
      account: string;
      accountTest: string;
    };
    sessionSuccessUrl: string;
    sessionCancelUrl: string;
    portalReturnUrl: string;
  };
  content: {
    limit: {
      survey: number;
    };
  };
  projects: {
    /** Whether project owners may delete their projects (PROJECT_DELETION_ENABLED). */
    deletionEnabled: boolean;
    /** Days a deleted project's data is kept before it is purged (1–365). */
    deletionGraceDays: number;
  };
  ai: {
    provider: string;
    apiKey: string;
    model: string;
    baseUrl: string;
    awsRegion: string;
    awsAccessKeyId: string;
    awsSecretAccessKey: string;
  };
  hubspot: {
    clientId: string;
    clientSecret: string;
    callbackUrl: string;
  };
  globalConfig: {
    isSelfHostedMode: boolean;
    allowPrivateNetworkEgress: boolean;
  };
  encryption: {
    key: string;
  };
}
