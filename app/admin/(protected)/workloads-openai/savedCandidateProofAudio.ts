import { readFile } from "node:fs/promises";
import { join } from "node:path";

export async function resolveSavedCandidateProofFile(
  file: FormDataEntryValue | null,
): Promise<FormDataEntryValue | null> {
  // Browsers can submit an unselected file input as an unnamed empty File.
  if (file !== null && !(file instanceof File && file.name === "" && file.size === 0)) return file;

  const bytes = await readFile(join(
    process.cwd(), "app/admin/(protected)/workloads-openai/fixtures/e21-synthetic.mp4",
  )).catch(() => null);
  return bytes ? new File([new Uint8Array(bytes)], "e21-synthetic.mp4", { type: "audio/mp4" }) : null;
}
