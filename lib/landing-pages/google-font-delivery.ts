import { createHash } from "node:crypto";
import type { CreativePage } from "./creative-responses";
import { validatePackagedFont } from "./font-files";
import { findGoogleFontReferences } from "./preview-document";

// Pin the publisher's collection so retries keep the same font and license bytes.
const googleFontsRevision = "4662aa00aa3cbe69de11428b65ead922c2ab9683";
const publisher = "https://raw.githubusercontent.com/google/fonts/";
const utf8 = new TextDecoder("utf-8", { fatal: true });
const directory = "fonts/google/";
const hash = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const maxFontBytes = 8 * 1024 * 1024;
const maxPackageBytes = 24 * 1024 * 1024;
const maxTextBytes = 64 * 1024;
// Defaults from the pinned publisher axis registry for the optical and stylistic axes.
const googleCssAxisDefaults = [["opsz", 14], ["SOFT", 0], ["WONK", 0]] as const;

class InvalidGoogleFont extends Error {}

type Face = { family: string; style: "normal" | "italic"; weight: [number, number] };
type File = CreativePage["files"][number];

function weight(value: string): [number, number] {
  if (!/^[1-9]\d{0,3}(?:\.\.[1-9]\d{0,3})?$/.test(value)) throw new InvalidGoogleFont("landing_page_google_font_weight");
  const [min, max = min] = value.split("..").map(Number);
  if (max < min || max > 1000) throw new InvalidGoogleFont("landing_page_google_font_weight");
  return [min, max];
}

function parseFamily(specifier: string, legacy: boolean): Face[] {
  const [family, variants, extra] = specifier.split(":");
  if (extra !== undefined || !/^[A-Za-z0-9][A-Za-z0-9 -]{0,79}$/.test(family)) {
    throw new InvalidGoogleFont("landing_page_google_font_family");
  }
  if (!variants) return [{ family, style: "normal", weight: [400, 400] }];
  if (legacy) {
    return variants.split(",").map((variant) => {
      const italic = variant.endsWith("italic");
      const value = italic ? variant.slice(0, -"italic".length) : variant;
      return { family, style: italic ? "italic" : "normal", weight: weight(!value || value === "regular" ? "400" : value) };
    });
  }
  const [axes, values, unexpected] = variants.split("@");
  if (!values || unexpected !== undefined || !["wght", "ital", "ital,wght"].includes(axes)) {
    throw new InvalidGoogleFont("landing_page_google_font_axes");
  }
  return values.split(";").map((value) => {
    const coordinates = value.split(",");
    if (coordinates.length !== axes.split(",").length || (axes.includes("ital") && !["0", "1"].includes(coordinates[0]))) {
      throw new InvalidGoogleFont("landing_page_google_font_axes");
    }
    return {
      family,
      style: axes.includes("ital") && coordinates[0] === "1" ? "italic" : "normal",
      weight: axes.includes("wght") ? weight(coordinates.at(-1)!) : [400, 400],
    };
  });
}

async function readOfficialFile(url: string, limit: number, fetchFile: typeof fetch, deadline: AbortSignal) {
  const signal = AbortSignal.any([deadline, AbortSignal.timeout(8_000)]);
  const response = await fetchFile(url, { redirect: "error", signal });
  if (response.status === 404) {
    await response.body?.cancel();
    throw new InvalidGoogleFont("landing_page_google_font_source_missing");
  }
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error("landing_page_google_font_source_unavailable");
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) throw new InvalidGoogleFont("landing_page_google_font_file_size");
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
  return Buffer.concat(chunks, bytes);
}

const field = (text: string, key: string) =>
  new RegExp("^\\s*" + key + ': "([^"\\r\\n]+)"\\s*$', "m").exec(text)?.[1];

const numericField = (text: string, key: string) =>
  Number(new RegExp("^\\s*" + key + ": (-?\\d+(?:\\.\\d+)?)\\s*$", "m").exec(text)?.[1]);

function metadataAxis(metadata: string, name: string) {
  return [...metadata.matchAll(/^axes \{\r?\n([\s\S]*?)^\}/gm)]
    .map((match) => match[1]).find((axis) => field(axis, "tag") === name) ?? "";
}

function variableAxes(filename: string) {
  return filename.match(/\[([^\]]+)\]\.ttf$/)?.[1].split(",") ?? [];
}

function cssAxisSettings(metadata: string, filename: string) {
  const settings: string[] = [];
  const axes = variableAxes(filename);
  const overrides = [...metadata.matchAll(/^registry_default_overrides \{\r?\n([\s\S]*?)^\}/gm)].map((block) => block[1]);
  for (const [tag, defaultValue] of googleCssAxisDefaults) {
    if (!axes.includes(tag)) continue;
    const override = overrides.find((entry) => field(entry, "key") === tag);
    const value = override ? numericField(override, "value") : defaultValue;
    const axis = metadataAxis(metadata, tag);
    const bounded = Math.max(numericField(axis, "min_value"), Math.min(numericField(axis, "max_value"), value));
    if (Number.isFinite(bounded)) settings.push(JSON.stringify(tag) + " " + bounded);
  }
  // Google CSS can freeze unrequested axes that remain variable in the original TTF.
  return settings.length ? " font-variation-settings: " + settings.join(", ") + ";" : "";
}

function metadataFace(metadata: string, face: Face) {
  const axis = metadataAxis(metadata, "wght");
  const min = numericField(axis, "min_value");
  const max = numericField(axis, "max_value");
  const matches = [...metadata.matchAll(/^fonts \{\r?\n([\s\S]*?)^\}/gm)].map((match) => match[1])
    .filter((font) => field(font, "style") === face.style);
  for (const font of matches) {
    const filename = field(font, "filename");
    if (!filename || !/^[A-Za-z0-9][A-Za-z0-9 .,_\[\]-]*\.ttf$/.test(filename)) continue;
    const variable = variableAxes(filename).includes("wght");
    const staticWeight = numericField(font, "weight");
    if (variable ? min <= face.weight[0] && max >= face.weight[1] :
      staticWeight === face.weight[0] && staticWeight === face.weight[1]) return filename;
  }
  throw new InvalidGoogleFont("landing_page_google_font_face_missing");
}

export async function packageCreativeFonts(
  page: CreativePage, revision = googleFontsRevision, fetchFile = fetch,
): Promise<CreativePage> {
  if (!/^[a-f0-9]{40}$/.test(revision)) throw new InvalidGoogleFont("landing_page_google_font_revision");
  let references;
  try {
    references = await findGoogleFontReferences(page.entryFile, page.files);
  } catch (cause) {
    throw new InvalidGoogleFont("landing_page_invalid_delivery", { cause });
  }
  if (!references.length) return page;
  if (references.length > 10) throw new InvalidGoogleFont("landing_page_google_font_stylesheet_count");
  const deadline = AbortSignal.timeout(15_000);
  const files = [...page.files];
  const paths = new Set(files.map((file) => file.path));
  const families = new Map<string, {
    metadata: string; metadataSha256: string; folder: string; license: Uint8Array;
  }>();
  const originals = new Map<string, { path: string; family: string; source: string; sha256: string;
    metadataSource: string; metadataSha256: string; licensePath: string; licenseSource: string; licenseSha256: string }>();
  let packageBytes = 0;

  function add(file: File) {
    if (paths.has(file.path)) throw new InvalidGoogleFont("landing_page_google_font_path_conflict");
    packageBytes += file.data.byteLength;
    if (packageBytes > maxPackageBytes) throw new InvalidGoogleFont("landing_page_google_font_package_size");
    paths.add(file.path);
    files.push(file);
  }

  for (const reference of references) {
    const url = new URL(reference.url);
    const display = url.searchParams.get("display") ?? "auto";
    const faces = url.searchParams.getAll("family").flatMap((value) =>
      (url.pathname === "/css" ? value.split("|") : [value]).flatMap((family) => parseFamily(family, url.pathname === "/css")));
    if (!faces.length || faces.length > 32 || !["auto", "block", "swap", "fallback", "optional"].includes(display) ||
        url.searchParams.getAll("display").length > 1) throw new InvalidGoogleFont("landing_page_google_font_stylesheet");
    const rules = new Set<string>();
    for (const face of faces) {
      const familyKey = face.family.toLowerCase();
      let family = families.get(familyKey);
      if (!family) {
        if (families.size >= 10) throw new InvalidGoogleFont("landing_page_google_font_family_count");
        const folder = publisher + revision + "/ofl/" + familyKey.replace(/[^a-z0-9]/g, "") + "/";
        const metadataBytes = await readOfficialFile(folder + "METADATA.pb", maxTextBytes, fetchFile, deadline);
        const metadata = utf8.decode(metadataBytes);
        if (field(metadata, "name")?.toLowerCase() !== familyKey || field(metadata, "license") !== "OFL") {
          throw new InvalidGoogleFont("landing_page_google_font_license_unverified");
        }
        const license = await readOfficialFile(folder + "OFL.txt", maxTextBytes, fetchFile, deadline);
        const licenseText = utf8.decode(license);
        if (!/^copyright\b/im.test(licenseText) || !/^SIL OPEN FONT LICENSE Version 1\.1\b/im.test(licenseText)) {
          throw new InvalidGoogleFont("landing_page_google_font_license_unverified");
        }
        family = { metadata, metadataSha256: hash(metadataBytes), folder, license };
        families.set(familyKey, family);
      }
      const filename = metadataFace(family.metadata, face);
      const source = family.folder + encodeURIComponent(filename);
      let original = originals.get(source);
      if (!original) {
        const data = await readOfficialFile(source, maxFontBytes, fetchFile, deadline);
        const path = directory + hash(source) + ".ttf";
        const binary = { path, contentType: "font/ttf", data };
        const license = { path: path + ".license.txt", contentType: "text/plain", data: family.license };
        try {
          validatePackagedFont(binary, license);
        } catch (cause) {
          throw new InvalidGoogleFont("landing_page_google_font_file_invalid", { cause });
        }
        add(binary);
        add(license);
        original = {
          path, family: face.family, source, sha256: hash(data), metadataSource: family.folder + "METADATA.pb",
          metadataSha256: family.metadataSha256, licensePath: license.path, licenseSource: family.folder + "OFL.txt",
          licenseSha256: hash(license.data),
        };
        originals.set(source, original);
      }
      const cssWeight = face.weight[0] === face.weight[1] ? String(face.weight[0]) : face.weight.join(" ");
      rules.add('@font-face { font-family: ' + JSON.stringify(face.family) + '; font-style: ' + face.style +
        '; font-weight: ' + cssWeight + '; font-display: ' + display + ';' + cssAxisSettings(family.metadata, filename) +
        ' src: url("' + original.path.slice(directory.length) +
        '") format("truetype"); }');
    }
    add({ path: reference.path, contentType: "text/css", data: Buffer.from([...rules].join("\n")) });
  }
  add({ path: directory + "provenance.json", contentType: "application/json",
    data: Buffer.from(JSON.stringify({ provider: "google/fonts", revision, license: "OFL-1.1",
      stylesheets: references, files: [...originals.values()] }, null, 2)) });
  return { ...page, googleFontsRevision: revision, files };
}

export function isInvalidGoogleFont(error: unknown) {
  return error instanceof InvalidGoogleFont;
}
