/**
 * Post-sync patcher for Capacitor Android standalone APK:
 * 1. Patches AndroidManifest.xml:
 *    - Adds ACTION_SEND (text/plain) Share Intent so X / Twitter App can "Share -> XSave"
 *    - Adds storage permissions for Android <= 12 compatibility
 *    - Enables usesCleartextTraffic for optional LAN HTTP proxy / redirect compatibility
 * 2. Patches file_paths.xml so FileProvider can share files from any external/internal folder.
 * 3. Writes XSaveNativePlugin.java (official Capacitor 6 @CapacitorPlugin for race-free Share Intent
 *    consumption & native JVM HTTP proxy configuration).
 * 4. Patches MainActivity.java to register XSaveNativePlugin before super.onCreate() and capture
 *    both cold-start (onCreate) and warm-resume (onNewIntent) Share Intents.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const androidMainDir = path.join(ROOT, 'android/app/src/main');
const manifestPath = path.join(androidMainDir, 'AndroidManifest.xml');
const filePathsXmlPath = path.join(androidMainDir, 'res/xml/file_paths.xml');
const bgColorXmlPath = path.join(androidMainDir, 'res/values/ic_launcher_background.xml');
const javaPkgDir = path.join(androidMainDir, 'java/com/xsave/app');
const mainActivityPath = path.join(javaPkgDir, 'MainActivity.java');
const nativePluginPath = path.join(javaPkgDir, 'XSaveNativePlugin.java');

if (!fs.existsSync(manifestPath)) {
  console.log('[patch-android] android/ directory not initialized yet. Run `npx cap add android` first.');
  process.exit(0);
}

// 1. Write complete, deterministic AndroidManifest.xml
const manifestXml = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

    <application
        android:allowBackup="true"
        android:icon="@mipmap/ic_launcher"
        android:label="@string/app_name"
        android:roundIcon="@mipmap/ic_launcher_round"
        android:supportsRtl="true"
        android:usesCleartextTraffic="true"
        android:requestLegacyExternalStorage="true"
        android:theme="@style/AppTheme">

        <activity
            android:configChanges="orientation|keyboardHidden|keyboard|screenSize|locale|smallestScreenSize|screenLayout|uiMode"
            android:name=".MainActivity"
            android:label="@string/title_activity_main"
            android:theme="@style/AppTheme.NoActionBarLaunch"
            android:launchMode="singleTask"
            android:exported="true">

            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>

            <!-- Receive shared tweet URLs/text directly from X (Twitter) Android app -->
            <intent-filter>
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="text/plain" />
            </intent-filter>
        </activity>

        <provider
            android:name="androidx.core.content.FileProvider"
            android:authorities="\${applicationId}.fileprovider"
            android:exported="false"
            android:grantUriPermissions="true">
            <meta-data
                android:name="android.support.FILE_PROVIDER_PATHS"
                android:resource="@xml/file_paths" />
        </provider>
    </application>

    <!-- Network & Scoped/Legacy Storage Permissions -->
    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
    <uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32" />
    <uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="29" />
</manifest>
`;
fs.writeFileSync(manifestPath, manifestXml, 'utf8');
console.log('[patch-android] Updated AndroidManifest.xml with ACTION_SEND & storage permissions');

// 2. Patch res/xml/file_paths.xml so SharePlugin FileProvider supports all storage directories
fs.mkdirSync(path.dirname(filePathsXmlPath), { recursive: true });
const filePathsXml = `<?xml version="1.0" encoding="utf-8"?>
<paths xmlns:android="http://schemas.android.com/apk/res/android">
    <external-path name="external_storage_root" path="." />
    <external-files-path name="external_app_files" path="." />
    <files-path name="internal_app_files" path="." />
    <cache-path name="internal_cache" path="." />
    <external-cache-path name="external_cache" path="." />
</paths>
`;
fs.writeFileSync(filePathsXmlPath, filePathsXml, 'utf8');
console.log('[patch-android] Updated res/xml/file_paths.xml for universal FileProvider sharing');

// 3. Dark adaptive launcher background color
if (fs.existsSync(path.dirname(bgColorXmlPath))) {
  const bgXml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">#0B0E14</color>
</resources>
`;
  fs.writeFileSync(bgColorXmlPath, bgXml, 'utf8');
}

// 4. Write XSaveNativePlugin.java
fs.mkdirSync(javaPkgDir, { recursive: true });
const pluginJava = `package com.xsave.app;

import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.net.Uri;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "XSaveNative")
public class XSaveNativePlugin extends Plugin {
    private static volatile String pendingSharedText = "";

    public static synchronized void setPendingSharedText(String text) {
        pendingSharedText = text != null ? text.trim() : "";
    }

    public static synchronized String takePendingSharedText() {
        String val = pendingSharedText;
        pendingSharedText = "";
        return val != null ? val : "";
    }

    @PluginMethod
    public void consumeSharedText(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("text", takePendingSharedText());
        call.resolve(ret);
    }

    @PluginMethod
    public void readClipboard(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            JSObject ret = new JSObject();
            String text = "";
            try {
                ClipboardManager cm = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
                if (cm != null && cm.hasPrimaryClip()) {
                    ClipData clip = cm.getPrimaryClip();
                    if (clip != null && clip.getItemCount() > 0) {
                        CharSequence cs = clip.getItemAt(0).coerceToText(getContext());
                        if (cs != null) {
                            text = cs.toString();
                        }
                    }
                }
            } catch (Exception ignored) {
            }
            ret.put("text", text);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void setHttpProxy(PluginCall call) {
        String raw = call.getString("proxyUrl", "");
        String trimmed = raw != null ? raw.trim() : "";
        JSObject ret = new JSObject();

        try {
            if (trimmed.isEmpty()) {
                System.clearProperty("http.proxyHost");
                System.clearProperty("http.proxyPort");
                System.clearProperty("https.proxyHost");
                System.clearProperty("https.proxyPort");
                ret.put("ok", true);
                ret.put("activeProxy", "");
                call.resolve(ret);
                return;
            }

            String normalized = trimmed.contains("://") ? trimmed : ("http://" + trimmed);
            Uri uri = Uri.parse(normalized);
            String host = uri.getHost();
            int port = uri.getPort();

            if (host != null && !host.isEmpty() && port > 0) {
                String portStr = String.valueOf(port);
                System.setProperty("http.proxyHost", host);
                System.setProperty("http.proxyPort", portStr);
                System.setProperty("https.proxyHost", host);
                System.setProperty("https.proxyPort", portStr);
                ret.put("ok", true);
                ret.put("activeProxy", host + ":" + portStr);
                call.resolve(ret);
                return;
            }
        } catch (Exception ignored) {
        }

        ret.put("ok", false);
        ret.put("activeProxy", "");
        call.resolve(ret);
    }
}
`;
fs.writeFileSync(nativePluginPath, pluginJava, 'utf8');
console.log('[patch-android] Wrote XSaveNativePlugin.java');

// 5. Write MainActivity.java (registers XSaveNativePlugin BEFORE super.onCreate)
const activityJava = `package com.xsave.app;

import android.content.Intent;
import android.os.Bundle;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(XSaveNativePlugin.class);
        captureShareIntent(getIntent());
        super.onCreate(savedInstanceState);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (captureShareIntent(intent) && getBridge() != null && getBridge().getWebView() != null) {
            final WebView webView = getBridge().getWebView();
            webView.post(() -> webView.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('xsave-native-share'));",
                null
            ));
        }
    }

    private boolean captureShareIntent(Intent intent) {
        if (intent == null) return false;
        String action = intent.getAction();
        String type = intent.getType();
        if (Intent.ACTION_SEND.equals(action) && type != null && type.startsWith("text/")) {
            String sharedText = intent.getStringExtra(Intent.EXTRA_TEXT);
            if (sharedText != null && !sharedText.trim().isEmpty()) {
                XSaveNativePlugin.setPendingSharedText(sharedText);
                intent.removeExtra(Intent.EXTRA_TEXT);
                return true;
            }
        }
        return false;
    }
}
`;
fs.writeFileSync(mainActivityPath, activityJava, 'utf8');
console.log('[patch-android] Wrote race-free MainActivity.java');
