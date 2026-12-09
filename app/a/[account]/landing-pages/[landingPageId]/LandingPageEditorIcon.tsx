const paths = {
  close: "m6 6 12 12M18 6 6 18",
  previous: "m15 6-6 6 6 6",
  next: "m9 6 6 6-6 6",
  brush: "M4 3h16v10H4zM4 10h16M8 7v3m4-3v3m4-3v3M9 13v3h1v4a2 2 0 0 0 4 0v-4h1v-3",
  restore: "m9 5-5 5 5 5m-5-5h9a5 5 0 0 1 0 10h-2",
} as const;

export function LandingPageEditorIcon({ name }: { name: keyof typeof paths }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none"
    stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]} />
  </svg>;
}
