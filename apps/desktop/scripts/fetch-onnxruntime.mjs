#!/usr/bin/env node
/**
 * Fetches Microsoft's ONNX Runtime for the desktop bundle (plan KI-Harness
 * P2a-3, ADR 0021) into `src-tauri/resources/onnxruntime/` (not in git). The
 * library is part of the app; a model never is.
 *
 * Two official sources:
 *   - the release archives of github.com/microsoft/onnxruntime, pinned by
 *     size and SHA-256 (ARCHIVES);
 *   - Microsoft's NuGet package `Microsoft.ML.OnnxRuntime` from
 *     api.nuget.org, pinned by size and SHA-256 of the package (PACKAGES); the
 *     library is `runtimes/<rid>/native/<file>` in it.
 * The check that counts is on the LIBRARY (LIBRARIES: size and SHA-256 of the
 * file that ships), and every way ends at it. The library pins are the bytes
 * of the NuGet packages, whose trust rests on nuget.org and the packages'
 * signature by Microsoft Corporation (author) and the NuGet.org repository;
 * they are the bytes `0.9.0` and `0.9.1` shipped.
 *
 * Which source is asked first follows what was proven (2026-12-09, every
 * archive downloaded and checked against its pin, the library in it hashed,
 * nothing executed):
 *   - `sameOnGithub: true` — the library in the GitHub archive is byte-identical
 *     to the NuGet one: win32-x64, win32-arm64, linux-x64, linux-arm64 and
 *     darwin-x64. GitHub first, NuGet when GitHub cannot deliver (HTTP 404 or
 *     5xx, or no answer at all — on 2026-11-18 the whole repository answered
 *     404, until 2026-12 it did for every release run).
 *   - `sameOnGithub: false` — the GitHub archive carries OTHER bytes:
 *     darwin-arm64. Same size, same load commands, same UUID, same code and
 *     data; all 347 504 differing bytes lie inside the LC_CODE_SIGNATURE blob,
 *     so it is the same build, signed apart. NuGet first; GitHub only when
 *     NuGet cannot deliver, and then the library check stops the build. The
 *     GitHub hash is kept as `githubSha256` so the error names it — it is a
 *     measured fact, never a second accepted value.
 * The log names the source that delivered; nothing switches silently. An
 * archive or package that arrives but does not match its pin stops the build
 * — a wrong file is never a reason to try another source. Should a source
 * change its bytes again, the build stops at the library check and names both
 * hashes: then the pin is decided again, not widened silently.
 *
 * macOS ships one universal app: the arm64 library of 1.30 and, for Intel
 * Macs, the x86_64 library of 1.23.2 — the last release Microsoft built for
 * them — joined into one file by `lipo`. The licence and the third-party
 * notices come from the same archive or package as the first library.
 *
 *   node scripts/fetch-onnxruntime.mjs [--platform win32|linux|darwin] [--arch x64|arm64]
 *
 * Idempotent: a library already there from the expected pins is kept.
 * Archives and packages are read in-process (zip and tar.gz), no external
 * unpacker; nothing downloaded is ever executed.
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

export const RELEASES = "https://github.com/microsoft/onnxruntime/releases/download";
export const NUGET = "https://api.nuget.org/v3-flatcontainer/microsoft.ml.onnxruntime";

/** The GitHub release archives, by platform; `library` is the path below the archive's top folder. */
export const ARCHIVES = {
  "win32-x64": { version: "1.30.0", name: "onnxruntime-win-x64-1.30.0.zip", bytes: 82_645_522, sha256: "c6ba983baf5681af108599675d2a89c2d145512d02de28aed0bff177cd0ba949", library: "lib/onnxruntime.dll" },
  "win32-arm64": { version: "1.30.0", name: "onnxruntime-win-arm64-1.30.0.zip", bytes: 83_954_906, sha256: "e53db8a50b23ae35be901cc93428baf997dc8d420333b097b2eae53d3ea9f2d3", library: "lib/onnxruntime.dll" },
  "linux-x64": { version: "1.30.0", name: "onnxruntime-linux-x64-1.30.0.tgz", bytes: 11_306_877, sha256: "a5ed5a3cac51fbb2e90da632ae43d19212faaa20e76484e62bcb7c23ddb3b3fd", library: "lib/libonnxruntime.so.1.30.0" },
  "linux-arm64": { version: "1.30.0", name: "onnxruntime-linux-aarch64-1.30.0.tgz", bytes: 10_269_495, sha256: "e16a27a8ed330bbc698df7330b0cf56e722f354e3bcc92118682c74ef3c3e3da", library: "lib/libonnxruntime.so.1.30.0" },
  "darwin-arm64": { version: "1.30.0", name: "onnxruntime-osx-arm64-1.30.0.tgz", bytes: 42_373_116, sha256: "6ebb5062a934537c352937821f9fe9718e7de1a2db1122a93dd363ffd53a7012", library: "lib/libonnxruntime.1.30.0.dylib" },
  "darwin-x64": { version: "1.23.2", name: "onnxruntime-osx-x86_64-1.23.2.tgz", bytes: 11_676_322, sha256: "d10359e16347b57d9959f7e80a225a5b4a66ed7d7e007274a15cae86836485a6", library: "lib/libonnxruntime.1.23.2.dylib" },
};

/** The NuGet packages `Microsoft.ML.OnnxRuntime`, by version (measured 2026-11-18). */
export const PACKAGES = {
  "1.30.0": { bytes: 157_230_753, sha256: "30df119bd9164eaa187666d93147448fdd4a9a1a3caf83f1505daf7af2d1c5d2" },
  "1.23.2": { bytes: 123_371_574, sha256: "25fe172f7fcdf34f2b5b02c8b997f6b88abc282956849d4af4335af23d0c4e4a" },
};

/**
 * The library file that ships, by platform: the pin both sources must meet.
 * `rid` and `file` place it in the NuGet package (`runtimes/<rid>/native/<file>`);
 * `sameOnGithub` says whether the GitHub archive was shown to carry these bytes
 * (and so which source is asked first); `githubSha256`, where it is not, is the
 * hash measured in the GitHub archive — named in the error, never accepted.
 */
export const LIBRARIES = {
  "win32-x64": { rid: "win-x64", file: "onnxruntime.dll", bytes: 16_462_648, sha256: "7e39e2bdbba836d98071ef28620735ba36a47c554cf794585269aecc50fab0da", sameOnGithub: true },
  "win32-arm64": { rid: "win-arm64", file: "onnxruntime.dll", bytes: 16_728_888, sha256: "46b7ec24a6ee2932bb315edb39d26d6b2d51eef21f02c8e1ceafe801fe991a89", sameOnGithub: true },
  "linux-x64": { rid: "linux-x64", file: "libonnxruntime.so", bytes: 28_985_152, sha256: "245a6f8c38127551057a1cd1ffd59f0a186a227ade4f3492dea2494eb565542e", sameOnGithub: true },
  "linux-arm64": { rid: "linux-arm64", file: "libonnxruntime.so", bytes: 25_135_496, sha256: "64e903a43a041240fd6bcffe0ac6d4fea47ef87bf24b9d097801bd00a9612a4b", sameOnGithub: true },
  "darwin-arm64": { rid: "osx-arm64", file: "libonnxruntime.dylib", bytes: 43_879_424, sha256: "bffaa6ef856dba2c26f09c7c0e7018fd1562625f3485292c7ad28b83748c6879", sameOnGithub: false, githubSha256: "bcc9110f9d638a119de2db7afb3ba9a1da8085f0cb3401e1c48ae1caf450b6fa" },
  "darwin-x64": { rid: "osx-x64", file: "libonnxruntime.dylib", bytes: 39_742_608, sha256: "8c9c78de65ea3786f987c0d980e9c1b13a3a5fbc6b3e2965ba05b450e6e4c054", sameOnGithub: true },
};

export const NOTICES = ["LICENSE", "ThirdPartyNotices.txt"];
const OUTPUT = { win32: "onnxruntime.dll", linux: "libonnxruntime.so", darwin: "libonnxruntime.dylib" };

export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** One file out of a zip archive (stored or deflated), by its exact name. */
export function readZipEntry(zip, name) {
  let end = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 65_557); i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error("not a zip archive (no end of central directory)");
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  for (let n = 0; n < count; n++) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error("broken zip central directory");
    const method = zip.readUInt16LE(at + 10);
    const packed = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const extraLength = zip.readUInt16LE(at + 30);
    const commentLength = zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    const entry = zip.subarray(at + 46, at + 46 + nameLength).toString("utf8");
    if (entry === name) {
      if (packed === 0xffffffff || local === 0xffffffff) throw new Error(`${name}: zip64 entries are not read`);
      if (zip.readUInt32LE(local) !== 0x04034b50) throw new Error(`${name}: broken local header`);
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const data = zip.subarray(start, start + packed);
      if (method === 0) return Buffer.from(data);
      if (method === 8) return zlib.inflateRawSync(data);
      throw new Error(`${name}: unsupported zip method ${method}`);
    }
    at += 46 + nameLength + extraLength + commentLength;
  }
  return undefined;
}

/** One regular file out of a .tar.gz, by its path (a leading "./" ignored). */
export function readTarGzEntry(tgz, name) {
  const tar = zlib.gunzipSync(tgz);
  let longName = null;
  for (let at = 0; at + 512 <= tar.length; ) {
    const header = tar.subarray(at, at + 512);
    if (header.every((b) => b === 0)) break;
    const field = (from, length) => header.subarray(from, from + length).toString("utf8").replace(/\0.*$/s, "");
    const size = parseInt(field(124, 12).trim() || "0", 8);
    const type = field(156, 1) || "0";
    const prefix = field(345, 155);
    let entry = longName ?? (prefix ? `${prefix}/${field(0, 100)}` : field(0, 100));
    longName = null;
    const body = tar.subarray(at + 512, at + 512 + size);
    at += 512 + Math.ceil(size / 512) * 512;
    if (type === "L") {
      longName = body.toString("utf8").replace(/\0.*$/s, "");
      continue;
    }
    entry = entry.replace(/^\.\//, "");
    if ((type === "0" || type === "\0") && entry === name) return Buffer.from(body);
  }
  return undefined;
}

/** Whether a failed GitHub fetch means "GitHub cannot deliver" (then NuGet is asked). */
export function githubUnavailable(error) {
  if (error?.httpStatus !== undefined) return error.httpStatus === 404 || error.httpStatus >= 500;
  // No answer at all: DNS, refused, reset, timeout. Anything else (a file
  // that does not meet its pin, a missing entry) stops the build.
  return error?.noAnswer === true;
}

async function download(url, { fetchImpl }) {
  let response;
  try {
    response = await fetchImpl(url, { redirect: "follow" });
  } catch (cause) {
    throw Object.assign(new Error(`${url}: no answer (${cause?.message ?? cause})`, { cause }), { noAnswer: true });
  }
  if (!response.ok) throw Object.assign(new Error(`${url}: HTTP ${response.status}`), { httpStatus: response.status });
  return Buffer.from(await response.arrayBuffer());
}

/** A pinned download, from the cache when the cached copy still meets its pin. */
async function pinned(url, cacheFile, pin, { fetchImpl, cacheDir }) {
  const file = cacheDir ? path.join(cacheDir, cacheFile) : null;
  if (file && fs.existsSync(file) && fs.statSync(file).size === pin.bytes) {
    const cached = fs.readFileSync(file);
    if (sha256(cached) === pin.sha256) return cached;
  }
  const bytes = await download(url, { fetchImpl });
  const digest = sha256(bytes);
  if (bytes.length !== pin.bytes || digest !== pin.sha256) {
    throw Object.assign(new Error(`${cacheFile}: size or SHA-256 differs from its pin (${bytes.length}, ${digest})`), { pinMismatch: true });
  }
  if (file) {
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(file, bytes);
  }
  return bytes;
}

/** The library check both sources end at. */
export function checkLibrary(key, bytes, source, libraries = LIBRARIES) {
  const pin = libraries[key];
  const digest = sha256(bytes);
  if (bytes.length !== pin.bytes || digest !== pin.sha256) {
    throw new Error(
      `ONNX Runtime ${key} from ${source}: the library is not the pinned one (${bytes.length} bytes, SHA-256 ${digest}; expected ${pin.bytes} bytes, ${pin.sha256})` +
        (pin.githubSha256 && digest === pin.githubSha256 ? "; these are the GitHub archive's bytes, measured and known to differ from the pinned ones, never shipped" : ""),
    );
  }
}

function fromGithub(key, archive, { archives }) {
  const pin = archives[key];
  const top = pin.name.replace(/\.(zip|tgz)$/, "");
  const read = pin.name.endsWith(".zip") ? readZipEntry : readTarGzEntry;
  const lib = read(archive, `${top}/${pin.library}`);
  if (!lib) throw new Error(`${pin.name}: ${pin.library} missing`);
  const notices = Object.fromEntries(NOTICES.map((name) => [name, read(archive, `${top}/${name}`)]));
  return { lib, notices };
}

function fromNuget(key, nupkg, { archives, libraries }) {
  const { rid, file } = libraries[key];
  const lib = readZipEntry(nupkg, `runtimes/${rid}/native/${file}`);
  if (!lib) throw new Error(`Microsoft.ML.OnnxRuntime ${archives[key].version}: runtimes/${rid}/native/${file} missing`);
  const notices = Object.fromEntries(NOTICES.map((name) => [name, readZipEntry(nupkg, name)]));
  return { lib, notices };
}

/** Whether a failed fetch means "this source cannot deliver" (then the other one is asked). */
export const sourceUnavailable = githubUnavailable;

async function viaGithub(key, { fetchImpl, cacheDir, log, pins }) {
  const archive = pins.archives[key];
  const bytes = await pinned(`${RELEASES}/v${archive.version}/${archive.name}`, archive.name, archive, { fetchImpl, cacheDir });
  const got = fromGithub(key, bytes, pins);
  checkLibrary(key, got.lib, `the GitHub archive ${archive.name}`, pins.libraries);
  log(`ONNX Runtime ${archive.version} ${key}: from GitHub (${archive.name})`);
  return { ...got, source: "github" };
}

async function viaNuget(key, { fetchImpl, cacheDir, log, pins }) {
  const version = pins.archives[key].version;
  const name = `microsoft.ml.onnxruntime.${version}.nupkg`;
  const packagePin = pins.packages[version];
  if (!packagePin) throw new Error(`no pinned NuGet package for ONNX Runtime ${version}`);
  const nupkg = await pinned(`${NUGET}/${version}/${name}`, name, packagePin, { fetchImpl, cacheDir });
  const got = fromNuget(key, nupkg, pins);
  checkLibrary(key, got.lib, `the NuGet package ${name}`, pins.libraries);
  log(`ONNX Runtime ${version} ${key}: from NuGet (Microsoft.ML.OnnxRuntime ${version}, runtimes/${pins.libraries[key].rid}/native/${pins.libraries[key].file})`);
  return { ...got, source: "nuget" };
}

/** Which source a platform asks first: GitHub only where it was shown to carry the pinned bytes. */
export function sourceOrder(key, libraries = LIBRARIES) {
  return libraries[key]?.sameOnGithub ? ["github", "nuget"] : ["nuget", "github"];
}

/**
 * The library of one platform and its notices, with the source that
 * delivered it: first the source the proof names (`sourceOrder`), the other
 * one only when the first cannot deliver, the library pin on every way.
 */
export async function fetchLibrary(key, { fetchImpl = fetch, cacheDir = null, log = console.log, pins = { archives: ARCHIVES, packages: PACKAGES, libraries: LIBRARIES } } = {}) {
  const archive = pins.archives[key];
  if (!archive || !pins.libraries[key]) throw new Error(`no ONNX Runtime for ${key}`);
  const ways = { github: viaGithub, nuget: viaNuget };
  const label = { github: "GitHub", nuget: `the NuGet package Microsoft.ML.OnnxRuntime ${archive.version}` };
  const [first, second] = sourceOrder(key, pins.libraries);
  try {
    return await ways[first](key, { fetchImpl, cacheDir, log, pins });
  } catch (error) {
    if (!sourceUnavailable(error)) throw error;
    log(`ONNX Runtime ${archive.version} ${key}: ${first === "github" ? "GitHub" : "NuGet"} cannot deliver (${error.message}); trying ${label[second]}`);
  }
  return ways[second](key, { fetchImpl, cacheDir, log, pins });
}

async function main() {
  const arg = (name, fallback) => {
    const at = process.argv.indexOf(`--${name}`);
    return at > 0 ? process.argv[at + 1] : fallback;
  };
  const here = path.dirname(fileURLToPath(import.meta.url));
  const target = path.resolve(here, "../src-tauri/resources/onnxruntime");
  const cacheDir = path.join(os.tmpdir(), "plainva-onnxruntime");
  const platform = arg("platform", process.platform);
  const arch = arg("arch", process.arch);
  if (!OUTPUT[platform]) throw new Error(`no ONNX Runtime for ${platform}`);
  const output = path.join(target, OUTPUT[platform]);
  const keys = platform === "darwin" ? ["darwin-arm64", "darwin-x64"] : [`${platform}-${arch}`];
  if (keys.some((key) => !LIBRARIES[key])) throw new Error(`no ONNX Runtime for ${platform}-${arch}`);
  const stamp = keys.map((key) => LIBRARIES[key].sha256).join("+");
  // Outside the bundled folder, so it never ships.
  const marker = path.join(target, "..", "onnxruntime.source");
  if (fs.existsSync(output) && fs.existsSync(marker) && fs.readFileSync(marker, "utf8") === stamp) {
    console.log(`ONNX Runtime already in place: ${output}`);
    return;
  }
  const log = (line) => console.log(process.env.GITHUB_ACTIONS ? `::notice::${line}` : line);
  const got = [];
  for (const key of keys) got.push(await fetchLibrary(key, { cacheDir, log }));
  fs.mkdirSync(target, { recursive: true });
  if (platform === "darwin") {
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "plainva-onnx-lipo-"));
    const slices = got.map((g, i) => {
      const file = path.join(scratch, `${keys[i]}.dylib`);
      fs.writeFileSync(file, g.lib);
      return file;
    });
    execFileSync("lipo", ["-create", ...slices, "-output", output]);
    fs.rmSync(scratch, { recursive: true, force: true });
  } else {
    fs.writeFileSync(output, got[0].lib);
  }
  // The licence and the notices of the libraries inside ship with it (the bundle configs name both).
  for (const name of NOTICES) {
    const text = got[0].notices[name];
    if (!text) throw new Error(`${name} missing from the ${got[0].source} source of ${keys[0]}`);
    fs.writeFileSync(path.join(target, name), text);
  }
  fs.writeFileSync(marker, stamp);
  console.log(`ONNX Runtime ${keys.map((k) => `${ARCHIVES[k].version} (${got[keys.indexOf(k)].source})`).join(" + ")} → ${output}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
