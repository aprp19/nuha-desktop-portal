/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_GATEWAY_URL?: string;
  readonly VITE_TURNSTILE_SITE_KEY?: string;
  readonly VITE_CRM_WEB_URL?: string;
  readonly VITE_USE_MOCK?: string;
}
