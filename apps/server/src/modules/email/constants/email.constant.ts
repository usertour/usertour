export const DEFAULT_EMAIL_PORT = 465;
export const DEFAULT_EMAIL_ENCRYPTION = 'auto' as const;
export const DEFAULT_EMAIL_SENDER = 'Usertour <support@usertour.io>';

export const EMAIL_ENCRYPTION_MODES = ['auto', 'tls', 'starttls', 'none'] as const;

export const EMAIL_TRANSPORT_POOL = true;
export const EMAIL_TRANSPORT_MAX_CONNECTIONS = 5;
export const EMAIL_TRANSPORT_MAX_REQUEUES = 0;

export const EMAIL_DNS_TIMEOUT_MS = 10_000;
export const EMAIL_CONNECTION_TIMEOUT_MS = 10_000;
export const EMAIL_GREETING_TIMEOUT_MS = 10_000;
export const EMAIL_SOCKET_TIMEOUT_MS = 30_000;
