export function isUnselectedProofFile(file: FormDataEntryValue | null): boolean {
  return file instanceof File && file.name === "" && file.size === 0;
}

export function omitUnselectedProofFile(formData: FormData): void {
  // Remove the browser's sentinel before the multipart decoder assigns it a filename.
  if (isUnselectedProofFile(formData.get("transcriptionProofAudio"))) {
    formData.delete("transcriptionProofAudio");
  }
}
