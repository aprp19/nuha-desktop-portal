import { gatewayApi } from "./gateway";
import { mockApi } from "./mock";
import type { PortalApi } from "./types";

// Set VITE_USE_MOCK=true to work without a backend.
export const api: PortalApi = import.meta.env.VITE_USE_MOCK === "true" ? mockApi : gatewayApi;
export { allowSessionRefresh, ApiError, DEFAULT_GATEWAY_URL, getCrmWebUrl, getGatewayUrl, pingGateway, setCrmWebUrl, setGatewayUrl } from "./gateway";
export * from "./types";
