export type PreviewResourceKind = "asset" | "style" | "script" | "module";
export type PreviewResource = { path: string; kind: PreviewResourceKind };
export type PreviewRequest = { kind: "entry" } | PreviewResource;

export type PreviewTemplate = {
  text: string;
  references: (PreviewResource & { marker: string })[];
  imports: { specifier: string; path: string }[];
  importMapMarker?: string;
};

export const previewFrameConnect = "landing-page-preview:connect";
