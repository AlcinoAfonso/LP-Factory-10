import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isUnselectedProofFile } from "./savedCandidateProofForm";

export async function resolveSavedCandidateProofFile(
  file: FormDataEntryValue | null,
): Promise<FormDataEntryValue | null> {
  if (file !== null && !isUnselectedProofFile(file)) return file;

  const bytes = await readFile(join(
    process.cwd(), "app/admin/(protected)/workloads-openai/fixtures/e21-synthetic.mp4",
  )).catch(() => null);
  return bytes ? new File([new Uint8Array(bytes)], "e21-synthetic.mp4", { type: "audio/mp4" }) : null;
}
