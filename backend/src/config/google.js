// Google OAuth 2.0 / OpenID Connect / Drive API v3 endpoints and constants.
// No credentials live here — all secrets come from environment variables.

export const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GOOGLE_USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';
export const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
export const GOOGLE_CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';

export const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
export const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';

// Only the App Data Folder is requested — never full Drive access.
export const OAUTH_SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/drive.appdata',
];

export const APP_DATA_FOLDER = 'appDataFolder';
export const PROFILE_FILE_NAME = 'profile.json';
export const RECORDS_FILE_NAME = 'records.json';
export const CRM_BACKUP_FILE_NAME = 'crm-backup.json';
export const BACKUP_STATUS_FILE_NAME = 'backup-status.json';
export const PROFILE_APP_PROPERTY_KEY = 'mycloudGoogleSub';
export const RECORDS_APP_PROPERTY_KEY = 'mycloudGoogleSub';

// Wedding Studio CRM files (created on first login, never overwritten).
export const STUDIO_PROFILE_FILE_NAME = 'studio-profile.json';
export const CLIENTS_FILE_NAME = 'clients.json';
export const LEADS_FILE_NAME = 'leads.json';
export const SETTINGS_FILE_NAME = 'settings.json';
export const CRM_APP_PROPERTY_KEY = 'mycloudGoogleSub';

/** The CRM data files every account must have in its App Data Folder. */
export const CRM_FILE_NAMES = [
  STUDIO_PROFILE_FILE_NAME,
  CLIENTS_FILE_NAME,
  LEADS_FILE_NAME,
  SETTINGS_FILE_NAME,
];
