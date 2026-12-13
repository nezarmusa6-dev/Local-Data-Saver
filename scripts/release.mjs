// Bumps the patch version, builds the Windows installer, and prints its path on the last line:
//   VAULT_INSTALLER=<absolute path>
// Used by the in-app "Update" button; can also be run by hand with `npm run release`.
import { readFileSync, writeFileSync, existsSync, mkdirSync, copyFileSync, readdirSync, statSync, rmSync } from "node:fs";
import { spawnSync, execSync } from "node:child_process";
import { resolve, join } from "node:path";

const withAndroid = process.argv.includes("--android");

/** Rust build output folder: `target-dir` in src-tauri/.cargo/config.toml, else src-tauri/target. */
function targetDir() {
  try {
    const m = readFileSync("src-tauri/.cargo/config.toml", "utf8").match(/^\s*target-dir\s*=\s*"([^"]+)"/m);
    if (m) return resolve("src-tauri", m[1]);
  } catch {
    /* no config */
  }
  return resolve("src-tauri/target");
}

/** Deletes every file in `dir` matching `pattern` except `keep` (old installers / phone builds). */
function removeOld(dir, pattern, keep) {
  if (!existsSync(dir)) return;
  for (const f of readdirSync(dir)) {
    if (pattern.test(f) && f !== keep) {
      try {
        rmSync(join(dir, f));
        console.log(`Removed old version: ${f}`);
      } catch {
        /* in use; try next time */
      }
    }
  }
}

const confPath = "src-tauri/tauri.conf.json";
const pkgPath = "package.json";
const conf = JSON.parse(readFileSync(confPath, "utf8"));
const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));

const old = conf.version;
const [maj, min, patch] = old.split(".").map(Number);
const next = `${maj}.${min}.${patch + 1}`;

const setVersion = (v) => {
  conf.version = v;
  pkg.version = v;
  writeFileSync(confPath, JSON.stringify(conf, null, 2) + "\n");
  writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
};

console.log(`Building Vault ${next} (was ${old})…`);
setVersion(next);

const r = spawnSync("npm", ["run", "tauri", "build"], { stdio: "inherit", shell: true });
if (r.status !== 0) {
  setVersion(old); // keep versions in step with what is actually installed
  console.error(`Build failed (exit ${r.status}). Version left at ${old}.`);
  process.exit(r.status || 1);
}

const nsisDir = join(targetDir(), "release", "bundle", "nsis");
const installerName = `${conf.productName}_${next}_x64-setup.exe`;
const installer = join(nsisDir, installerName);
if (!existsSync(installer)) {
  console.error(`Build finished but installer not found: ${installer}`);
  process.exit(1);
}
removeOld(nsisDir, /_x64-setup\.exe$/i, installerName);
console.log(`VAULT_INSTALLER=${installer}`);

if (withAndroid) buildAndroid(next);

/** Builds the phone app (signed APK) and drops it in phone-build/ for "Share with phone". */
function buildAndroid(version) {
  // Variables set by the Android setup may be missing if this was started from an app opened earlier.
  for (const key of ["JAVA_HOME", "ANDROID_HOME", "NDK_HOME"]) {
    if (process.env[key]) continue;
    try {
      const out = execSync(`reg query HKCU\\Environment /v ${key}`, { encoding: "utf8" });
      const m = out.match(/REG_\w+\s+(.+)/);
      if (m) process.env[key] = m[1].trim();
    } catch {
      /* not set */
    }
  }
  console.log("Building the phone app…");
  const run = () =>
    spawnSync("npm", ["run", "tauri", "android", "build", "--", "--apk", "--target", "aarch64"], {
      stdio: "inherit",
      shell: true,
    });
  let a = run();
  if (a.status !== 0) {
    // The first try right after the PC build sometimes can't read freshly rebuilt files (OneDrive); once more.
    console.log("Phone build failed; trying once more…");
    a = run();
  }
  if (a.status !== 0) {
    console.log("VAULT_PHONE_FAILED: the PC app was built, but the phone build failed (see above).");
    return;
  }
  const outDir = "src-tauri/gen/android/app/build/outputs/apk";
  const apks = [];
  const walk = (d) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (f.endsWith("-release.apk")) apks.push(p);
    }
  };
  if (existsSync(outDir)) walk(outDir);
  apks.sort((x, y) => statSync(y).mtimeMs - statSync(x).mtimeMs);
  if (!apks.length) {
    console.log("VAULT_PHONE_FAILED: no signed APK was produced.");
    return;
  }
  mkdirSync("phone-build", { recursive: true });
  const file = `Vault-${version}.apk`;
  copyFileSync(apks[0], join("phone-build", file));
  removeOld("phone-build", /\.apk$/i, file);
  writeFileSync("phone-build/latest.json", JSON.stringify({ version, file }, null, 2) + "\n");
  console.log(`VAULT_APK=${resolve("phone-build", file)}`);
}
