package com.xsave.app;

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
