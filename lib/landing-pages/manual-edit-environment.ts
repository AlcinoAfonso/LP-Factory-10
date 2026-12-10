import "server-only";

export function manualLandingPageEditEnabled() {
  return process.env.VERCEL_ENV === "production" || process.env.VERCEL_ENV === "preview" ||
    (!process.env.VERCEL_ENV && !process.env.VERCEL && process.env.NODE_ENV === "development");
}
