export declare const d23aModel: "gpt-6.2-sol";
export declare const d23aTestAccount: string;
export declare const d23aV9Version: string;
export declare const d23aV9LandingPage: string;
export type D23aPreviewStatus = "preview_disabled" | "credential_missing" | "dev_access_denied" | "model_unavailable" |
  "dev_not_verified" | "agents_read_denied" | "provider_unreachable" | "dev_agents_read_ok";
export declare function d23aPreviewEnabled(env?: NodeJS.ProcessEnv): boolean;
export declare function checkD23aPreview(env?: NodeJS.ProcessEnv, request?: typeof fetch): Promise<D23aPreviewStatus>;
