export const previewFrameWidthClass = {
  desktop: "min-w-[960px]",
  mobile: "mx-auto md:max-w-[375px]",
} as const;

export type LandingPageViewport = keyof typeof previewFrameWidthClass;
