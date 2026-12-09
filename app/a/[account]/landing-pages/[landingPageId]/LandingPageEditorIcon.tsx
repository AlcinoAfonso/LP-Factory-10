const paths = {
  close: "m6 6 12 12M18 6 6 18",
  previous: "m15 6-6 6 6 6",
  next: "m9 6 6 6-6 6",
  brush: "m14 6 4-4 4 4-8 8-4-4 4-4ZM10 10l-4 4m8 0-4 4m0 0c-2 3-5 3-8 3 2-2 1-5 4-7 2-1 5 2 4 4Z",
  restore: "m9 5-5 5 5 5m-5-5h9a5 5 0 0 1 0 10h-2",
} as const;

export function LandingPageEditorIcon({ name }: { name: keyof typeof paths }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none"
    stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]} />
  </svg>;
}
