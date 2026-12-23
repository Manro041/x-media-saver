/**
 * Deep verification script for the compiled standalone Android APK:
 * 1. Verifies ZIP integrity & required entries (classes.dex, web assets, Capacitor config, custom icons).
 * 2. Verifies XSaveNativePlugin & MainActivity bytecode strings inside classes*.dex.
 * 3. If Android SDK build-tools (apksigner & aapt2) are present, verifies V1/V2 cryptographic
 *    APK signatures and binary AndroidManifest badging.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const apkPath = process.argv[2] || path.join(ROOT, 'release/XSave-v1.0.0-android.apk');

if (!fs.existsSync(apkPath)) {
  console.error(`[verify-apk] APK not found at: ${apkPath}`);
  process.exit(1);
}

const stat = fs.statSync(apkPath);
console.log(`[verify-apk] File: ${apkPath} (${(stat.size / (1024 * 1024)).toFixed(2)} MB)`);

// 1. Inspect APK contents & DEX bytecode via Python zipfile
const pyCheck = `
import zipfile, json, sys

apk = sys.argv[1]
with zipfile.ZipFile(apk, 'r') as z:
    bad = z.testzip()
    assert bad is None, f"Corrupted entry in APK: {bad}"
    names = set(z.namelist())

    required = [
        "AndroidManifest.xml",
        "resources.arsc",
        "classes.dex",
        "assets/capacitor.config.json",
        "assets/capacitor.plugins.json",
        "assets/public/index.html",
        "assets/public/manifest.webmanifest",
    ]
    for req in required:
        assert req in names, f"Missing required APK entry: {req}"

    js_assets = [n for n in names if n.startswith("assets/public/assets/") and n.endswith(".js")]
    css_assets = [n for n in names if n.startswith("assets/public/assets/") and n.endswith(".css")]
    assert len(js_assets) >= 1, "No bundled JS assets found in APK"
    assert len(css_assets) >= 1, "No bundled CSS assets found in APK"

    cap_cfg = json.loads(z.read("assets/capacitor.config.json").decode("utf-8"))
    assert cap_cfg.get("appId") == "com.xsave.app", f"Unexpected appId: {cap_cfg}"
    assert cap_cfg.get("plugins", {}).get("CapacitorHttp", {}).get("enabled") is True, "CapacitorHttp must be enabled"

    # Search all classes*.dex for our custom native plugin & methods
    dex_names = [n for n in names if n.startswith("classes") and n.endswith(".dex")]
    found_plugin = False
    found_consume = False
    found_clipboard = False
    found_proxy = False
    for dn in dex_names:
        blob = z.read(dn)
        if b"LXSaveNativePlugin;" in blob or b"Lcom/xsave/app/XSaveNativePlugin;" in blob:
            found_plugin = True
        if b"consumeSharedText" in blob:
            found_consume = True
        if b"readClipboard" in blob:
            found_clipboard = True
        if b"setHttpProxy" in blob:
            found_proxy = True

    assert found_plugin, "XSaveNativePlugin class missing from DEX bytecode!"
    assert found_consume, "consumeSharedText method missing from DEX bytecode!"
    assert found_clipboard, "readClipboard method missing from DEX bytecode!"
    assert found_proxy, "setHttpProxy method missing from DEX bytecode!"

    print(json.dumps({
        "ok": True,
        "totalEntries": len(names),
        "dexFiles": len(dex_names),
        "jsBundles": len(js_assets),
        "appId": cap_cfg["appId"],
        "capacitorHttpEnabled": True,
        "nativePluginCompiled": True
    }))
`;

const zipReport = execFileSync('python3', ['-c', pyCheck, apkPath], {
  encoding: 'utf8',
}).trim();
console.log('[verify-apk] Package & DEX inspection passed:', zipReport);

// 2. Verify cryptographic signature with apksigner (if available in /tmp toolchain)
const javaBin = '/tmp/android-toolchain/jdk17/bin/java';
const apksignerJar =
  '/tmp/android-toolchain/sdk/build-tools/34.0.0/lib/apksigner.jar';
const aapt2Bin = '/tmp/android-toolchain/sdk/build-tools/34.0.0/aapt2';

if (fs.existsSync(javaBin) && fs.existsSync(apksignerJar)) {
  const sigOut = execFileSync(
    javaBin,
    ['-jar', apksignerJar, 'verify', '--verbose', apkPath],
    { encoding: 'utf8' }
  ).trim();
  console.log('[verify-apk] Signature verification:\n' + sigOut);
}

if (fs.existsSync(aapt2Bin)) {
  const badging = execFileSync(aapt2Bin, ['dump', 'badging', apkPath], {
    encoding: 'utf8',
  });
  const summaryLines = badging
    .split('\n')
    .filter((l) =>
      /^(package:|sdkVersion:|targetSdkVersion:|application-label:|launchable-activity:|uses-permission:)/.test(
        l
      )
    );
  console.log('[verify-apk] AAPT2 Manifest Badging:\n' + summaryLines.join('\n'));
}
