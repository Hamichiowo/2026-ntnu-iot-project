package tw.hamichi.smartclothespin;

import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.graphics.Bitmap;
import android.graphics.Typeface;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Bundle;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.SslErrorHandler;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.content.FileProvider;
import androidx.core.graphics.Insets;
import androidx.core.splashscreen.SplashScreen;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** One WebView owns all application HTTP/session/WebSocket traffic. No native telemetry client. */
public final class MainActivity extends ComponentActivity {
    private static final int MAX_DOWNLOAD_BYTES = 16 * 1024 * 1024;
    private final NavigationPolicy navigation = new NavigationPolicy(BuildConfig.SERVER_URL, BuildConfig.DEBUG);
    private final ExecutorService diskWriter = Executors.newSingleThreadExecutor();
    private WebView webView;
    private FrameLayout root;
    private LinearLayout panel;
    private TextView panelTitle;
    private TextView panelMessage;
    private Button retry;
    private ProgressBar progress;
    private boolean mainFrameFailed;
    private boolean updateRequired;
    private boolean destroyed;
    private String lastUrl = BuildConfig.SERVER_URL;
    private ValueCallback<Uri[]> fileCallback;
    private WebChromeClient.FileChooserParams chooserParams;
    private File cameraFile;
    private Uri cameraUri;
    private byte[] downloadBytes;
    private boolean downloadBusy;
    private NotificationBridge notifications;

    private final ActivityResultLauncher<Intent> picker = registerForActivityResult(
            new ActivityResultContracts.StartActivityForResult(), result -> {
                List<Uri> selected = new ArrayList<>();
                if (result.getResultCode() == RESULT_OK && fileCallback != null) {
                    Intent data = result.getData();
                    if (data != null && data.getClipData() != null) {
                        ClipData clips = data.getClipData();
                        for (int i = 0; i < Math.min(clips.getItemCount(), 32); i++) {
                            Uri uri = clips.getItemAt(i).getUri();
                            if (validPickedUri(uri)) selected.add(uri);
                        }
                    } else if (data != null && validPickedUri(data.getData())) {
                        selected.add(data.getData());
                    } else if (cameraFile != null && cameraFile.length() > 0 && cameraUri != null) {
                        selected.add(cameraUri);
                    }
                }
                if (selected.isEmpty()) finishFileChoice(null);
                else finishFileChoice(selected.toArray(new Uri[0]));
            });

    private final ActivityResultLauncher<Intent> destination = registerForActivityResult(
            new ActivityResultContracts.StartActivityForResult(), result -> {
                Uri uri = result.getData() == null ? null : result.getData().getData();
                byte[] bytes = downloadBytes;
                downloadBytes = null;
                if (result.getResultCode() != RESULT_OK || uri == null || bytes == null
                        || !"content".equals(uri.getScheme())) {
                    downloadBusy = false;
                    return;
                }
                diskWriter.execute(() -> {
                    boolean saved = false;
                    try (OutputStream output = getContentResolver().openOutputStream(uri, "wt")) {
                        if (output != null) { output.write(bytes); saved = true; }
                    } catch (IOException | SecurityException ignored) {
                        // Never log document URIs, file contents, session cookies or credentials.
                    }
                    boolean completed = saved;
                    runOnUiThread(() -> {
                        downloadBusy = false;
                        if (!destroyed) toast(completed ? R.string.download_saved : R.string.download_failed);
                    });
                });
            });

    @Override public void onCreate(Bundle state) {
        SplashScreen.installSplashScreen(this);
        super.onCreate(state);
        notifications = new NotificationBridge(this);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        cleanCameraCache();
        if (state != null && navigation.isTrusted(state.getString("page"))) lastUrl = state.getString("page");
        createLayout();
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
        webView = new WebView(this);
        webView.setBackgroundColor(getColor(R.color.brand_background));
        root.addView(webView, 0, new FrameLayout.LayoutParams(-1, -1));
        configureWebView();
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() {
                if (webView != null && !mainFrameFailed && navigation.isTrusted(webView.getUrl())) {
                    webView.evaluateJavascript("(function(){var menu=document.getElementById('mobile-menu');"
                            + "if(menu&&document.querySelector('[aria-controls=mobile-menu][aria-expanded=true]')){menu.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));return true;}return false;})()",
                            value -> { if (!destroyed && !"true".equals(value)) navigateBack(); });
                } else navigateBack();
            }
        });
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(webView, "ClothespinNotifications",
                    Collections.singleton(navigation.origin()), (view, message, origin, mainFrame, reply) -> {
                        if (!mainFrame || destroyed || view != webView || !navigation.isTrusted(origin.toString())
                                || !navigation.isTrusted(view.getUrl())
                                || message.getType() != WebMessageCompat.TYPE_STRING) return;
                        notifications.receive(message.getData(), reply);
                    });
            WebViewCompat.addWebMessageListener(webView, "ClothespinFiles", Collections.singleton(navigation.origin()),
                    (view, message, sourceOrigin, isMainFrame, reply) -> {
                        if (destroyed || view != webView || !isMainFrame
                                || !navigation.isTrusted(sourceOrigin.toString()) || !navigation.isTrusted(view.getUrl())
                                || message.getType() != WebMessageCompat.TYPE_STRING) return;
                        receiveDownload(message.getData());
                    });
        } else {
            showWebViewUpdate();
            return;
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            try {
                WebViewCompat.addDocumentStartJavaScript(webView, readDownloadScript(), Collections.singleton(navigation.origin()));
            } catch (IOException e) {
                showError(R.string.offline_title, R.string.download_failed);
                return;
            }
            String notificationUrl = notificationUrl(getIntent());
            webView.loadUrl(notificationUrl == null ? lastUrl : notificationUrl);
        } else {
            showWebViewUpdate();
        }
    }

    private void showWebViewUpdate() {
        updateRequired = true;
        showError(R.string.webview_update_title, R.string.webview_update_message);
        retry.setText(R.string.webview_update);
    }

    private String notificationUrl(Intent intent) {
        if (intent == null || !"tw.hamichi.smartclothespin.NOTIFICATION".equals(intent.getAction())) return null;
        String path = intent.getStringExtra("notification_path");
        NotificationState state = NotificationState.get(this);
        synchronized (state) {
            if (!state.enabled() || !state.permission() || !NotificationPolicy.route(path)
                    || state.prefs.getLong("user", 0) <= 0
                    || state.prefs.getLong("user", 0) != intent.getLongExtra("notification_user", -1)
                    || !state.prefs.getString("device", "").equals(intent.getStringExtra("notification_device"))) return null;
            return navigation.origin() + path;
        }
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String url = notificationUrl(intent);
        if (url != null && webView != null) webView.loadUrl(url);
    }

    private void createLayout() {
        root = new FrameLayout(this);
        root.setBackgroundColor(getColor(R.color.brand_background));
        panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setGravity(Gravity.CENTER);
        panel.setPadding(dp(32), dp(24), dp(32), dp(24));
        panel.setBackgroundColor(getColor(R.color.brand_background));
        ImageView logo = new ImageView(this);
        logo.setImageResource(R.drawable.brand_logo);
        logo.setContentDescription(getString(R.string.app_name));
        panel.addView(logo, new LinearLayout.LayoutParams(dp(112), dp(112)));
        panelTitle = new TextView(this);
        panelTitle.setText(R.string.app_name);
        panelTitle.setTextColor(getColor(R.color.brand_text));
        panelTitle.setTextSize(24);
        panelTitle.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        panelTitle.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams heading = new LinearLayout.LayoutParams(-1, -2);
        heading.topMargin = dp(24);
        panel.addView(panelTitle, heading);
        panelMessage = new TextView(this);
        panelMessage.setText(R.string.connecting);
        panelMessage.setTextColor(getColor(R.color.brand_muted));
        panelMessage.setTextSize(15);
        panelMessage.setGravity(Gravity.CENTER);
        panelMessage.setLineSpacing(dp(5), 1);
        LinearLayout.LayoutParams message = new LinearLayout.LayoutParams(-1, -2);
        message.topMargin = dp(12);
        panel.addView(panelMessage, message);
        retry = new Button(this);
        retry.setText(R.string.retry);
        retry.setTextColor(getColor(R.color.brand_background));
        retry.setBackgroundTintList(ColorStateList.valueOf(getColor(R.color.brand_accent)));
        retry.setAllCaps(false);
        retry.setVisibility(View.GONE);
        LinearLayout.LayoutParams button = new LinearLayout.LayoutParams(-2, dp(52));
        button.topMargin = dp(28);
        panel.addView(retry, button);
        retry.setOnClickListener(v -> {
            if (updateRequired) {
                openExternal(Uri.parse("https://play.google.com/store/apps/details?id=com.google.android.webview"));
            } else if (webView == null) {
                recreate();
            } else {
                webView.loadUrl(lastUrl);
            }
        });
        root.addView(panel, new FrameLayout.LayoutParams(-1, -1));
        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setProgressTintList(ColorStateList.valueOf(getColor(R.color.brand_accent)));
        root.addView(progress, new FrameLayout.LayoutParams(-1, dp(3), Gravity.TOP));
        setContentView(root);
        ViewCompat.setOnApplyWindowInsetsListener(root, (view, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
            view.setPadding(bars.left, bars.top, bars.right, Math.max(bars.bottom, ime.bottom));
            return insets;
        });
        WindowCompat.getInsetsController(getWindow(), root).setAppearanceLightStatusBars(false);
        WindowCompat.getInsetsController(getWindow(), root).setAppearanceLightNavigationBars(false);
        ViewCompat.requestApplyInsets(root);
    }

    private void configureWebView() {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true); // Required by the existing Vue app; navigation stays origin-restricted.
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true); // Only user-selected content:// files enter via the system picker.
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSafeBrowsingEnabled(true);
        settings.setGeolocationEnabled(false);
        settings.setSupportMultipleWindows(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setMediaPlaybackRequiresUserGesture(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        settings.setUserAgentString(settings.getUserAgentString() + " SmartClothespinAndroid/" + BuildConfig.VERSION_NAME);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, false);
        webView.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (navigation.isTrusted(request.getUrl().toString())) return false;
                if (request.isForMainFrame() && request.hasGesture()
                        && "https".equals(request.getUrl().getScheme())) openExternal(request.getUrl());
                return true;
            }
            @Override public void onPageStarted(WebView view, String url, Bitmap icon) {
                notifications.navigation();
                if (!navigation.isTrusted(url)) return;
                lastUrl = url;
                mainFrameFailed = false;
                panelTitle.setText(R.string.app_name);
                panelMessage.setText(R.string.connecting);
                retry.setVisibility(View.GONE);
                panel.setVisibility(View.VISIBLE);
                progress.setVisibility(View.VISIBLE);
            }
            @Override public void doUpdateVisitedHistory(WebView view, String url, boolean reload) {
                if (navigation.isTrusted(url)) lastUrl = url;
            }
            @Override public void onPageFinished(WebView view, String url) {
                if (!mainFrameFailed && navigation.isTrusted(url)) panel.setVisibility(View.GONE);
                progress.setVisibility(View.GONE);
                CookieManager.getInstance().flush();
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) showError(R.string.offline_title, R.string.offline_message);
            }
            @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                if (request.isForMainFrame()) showError(R.string.offline_title, R.string.offline_message);
            }
            @Override public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                handler.cancel();
                if (navigation.isTrusted(error.getUrl())) showError(R.string.secure_error_title, R.string.secure_error_message);
            }
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                if (view == webView) webView = null;
                ViewGroup parent = (ViewGroup) view.getParent();
                if (parent != null) parent.removeView(view);
                view.destroy();
                finishFileChoice(null);
                showError(R.string.offline_title, R.string.offline_message);
                return true;
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override public void onProgressChanged(WebView view, int value) {
                progress.setProgress(value);
                if (!mainFrameFailed) progress.setVisibility(value < 100 ? View.VISIBLE : View.GONE);
            }
            @Override public void onPermissionRequest(PermissionRequest request) { request.deny(); }
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                finishFileChoice(null);
                if (!navigation.isTrusted(view.getUrl())) { callback.onReceiveValue(null); return true; }
                fileCallback = callback;
                chooserParams = params;
                if (imageRequest(params) && cameraAvailable()) {
                    if (params.isCaptureEnabled()) launchCamera();
                    else new AlertDialog.Builder(MainActivity.this).setTitle(R.string.photo_source)
                            .setItems(new String[]{getString(R.string.take_photo), getString(R.string.choose_file)},
                                    (dialog, which) -> { if (which == 0) launchCamera(); else launchPicker(); })
                            .setNegativeButton(R.string.cancel, (dialog, which) -> finishFileChoice(null))
                            .setOnCancelListener(dialog -> finishFileChoice(null)).show();
                } else launchPicker();
                return true;
            }
        });
        webView.setDownloadListener((url, agent, disposition, mime, length) -> {
            if (destroyed || webView == null) return;
            if (!navigation.isTrusted(webView.getUrl()) || !(navigation.isTrusted(url) || navigation.isTrustedBlob(url))) {
                toast(R.string.blocked_navigation);
                return;
            }
            String name = URLUtil.guessFileName(url, disposition, mime);
            webView.evaluateJavascript("window.ClothespinDownloads && window.ClothespinDownloads.save("
                    + JSONObject.quote(url) + "," + JSONObject.quote(name) + ")", null);
        });
    }

    private boolean imageRequest(WebChromeClient.FileChooserParams params) {
        for (String accept : params.getAcceptTypes()) {
            for (String type : accept.toLowerCase(Locale.ROOT).split(",")) {
                if (type.trim().startsWith("image/")) return true;
            }
        }
        return false;
    }

    private boolean cameraAvailable() {
        return new Intent(MediaStore.ACTION_IMAGE_CAPTURE).resolveActivity(getPackageManager()) != null;
    }

    private void launchPicker() {
        Intent intent = chooserParams.createIntent();
        intent.setAction(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, chooserParams.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE);
        try { picker.launch(intent); }
        catch (ActivityNotFoundException | SecurityException e) { finishFileChoice(null); toast(R.string.file_unavailable); }
    }

    private void launchCamera() {
        try {
            File directory = new File(getCacheDir(), "camera");
            if (!directory.isDirectory() && !directory.mkdirs()) throw new IOException("Camera cache unavailable");
            cameraFile = File.createTempFile("capture-", ".jpg", directory);
            cameraUri = FileProvider.getUriForFile(this, BuildConfig.APPLICATION_ID + ".files", cameraFile);
            Intent intent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
            intent.putExtra(MediaStore.EXTRA_OUTPUT, cameraUri);
            intent.setClipData(ClipData.newRawUri("photo", cameraUri));
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            picker.launch(intent);
        } catch (IOException | ActivityNotFoundException | SecurityException e) {
            finishFileChoice(null);
            toast(R.string.camera_unavailable);
        }
    }

    private boolean validPickedUri(Uri uri) {
        return uri != null && "content".equals(uri.getScheme())
                && (!((BuildConfig.APPLICATION_ID + ".files").equals(uri.getAuthority())) || uri.equals(cameraUri));
    }

    private void finishFileChoice(Uri[] uris) {
        ValueCallback<Uri[]> callback = fileCallback;
        fileCallback = null;
        chooserParams = null;
        if (uris == null && cameraFile != null) cameraFile.delete();
        cameraFile = null;
        cameraUri = null;
        if (callback != null) callback.onReceiveValue(uris);
    }

    private String readDownloadScript() throws IOException {
        try (InputStream input = getResources().openRawResource(R.raw.download_bridge);
             ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            int count;
            while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
            return output.toString(StandardCharsets.UTF_8.name());
        }
    }

    private void receiveDownload(String text) {
        if (downloadBusy) { toast(R.string.download_busy); return; }
        if (text == null || text.length() > ((MAX_DOWNLOAD_BYTES + 2) / 3) * 4 + 4096) {
            toast(R.string.download_too_large);
            return;
        }
        try {
            JSONObject data = new JSONObject(text);
            String kind = data.optString("kind");
            if (!"download".equals(kind)) {
                toast("too_large".equals(kind) ? R.string.download_too_large
                        : "busy".equals(kind) ? R.string.download_busy : R.string.download_failed);
                return;
            }
            byte[] bytes = Base64.decode(data.getString("base64"), Base64.DEFAULT);
            if (bytes.length > MAX_DOWNLOAD_BYTES) { toast(R.string.download_too_large); return; }
            String name = data.optString("name", "download");
            name = name.substring(0, Math.min(name.length(), 120)).replaceAll("[\\\\/\\p{Cntrl}\\p{Cf}]", "_").trim();
            if (name.isEmpty() || ".".equals(name) || "..".equals(name)) name = "download";
            String mime = data.optString("mime", "application/octet-stream").split(";", 2)[0];
            if (!mime.matches("[a-zA-Z0-9!#$&^_.+-]+/[a-zA-Z0-9!#$&^_.+-]+")) mime = "application/octet-stream";
            Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(mime).putExtra(Intent.EXTRA_TITLE, name);
            downloadBytes = bytes;
            downloadBusy = true;
            destination.launch(intent);
        } catch (JSONException | IllegalArgumentException | ActivityNotFoundException | SecurityException e) {
            downloadBytes = null;
            downloadBusy = false;
            toast(R.string.download_failed);
        }
    }

    private void navigateBack() {
        String path = Uri.parse(lastUrl).getPath();
        boolean rootPage = path == null || path.isEmpty() || "/".equals(path) || "/login".equals(path);
        if (!rootPage && webView != null && webView.canGoBack()) webView.goBack();
        else finish();
    }

    private void openExternal(Uri uri) {
        try { startActivity(new Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE)); }
        catch (ActivityNotFoundException | SecurityException e) { toast(R.string.external_unavailable); }
    }

    private void showError(int title, int message) {
        if (destroyed) return;
        mainFrameFailed = true;
        panelTitle.setText(title);
        panelMessage.setText(message);
        retry.setVisibility(View.VISIBLE);
        panel.setVisibility(View.VISIBLE);
        progress.setVisibility(View.GONE);
    }

    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }
    private void toast(int message) { Toast.makeText(this, message, Toast.LENGTH_LONG).show(); }
    private void cleanCameraCache() {
        File[] files = new File(getCacheDir(), "camera").listFiles();
        if (files != null) for (File file : files) if (file.getName().startsWith("capture-")) file.delete();
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        if (navigation.isTrusted(lastUrl)) state.putString("page", lastUrl);
        super.onSaveInstanceState(state);
    }
    @Override protected void onPause() {
        if (webView != null) webView.onPause();
        CookieManager.getInstance().flush();
        super.onPause();
    }
    @Override protected void onResume() {
        super.onResume();
        if (webView != null) webView.onResume();
    }
    @Override protected void onDestroy() {
        if (notifications != null) notifications.navigation();
        destroyed = true;
        finishFileChoice(null);
        downloadBytes = null;
        diskWriter.shutdown();
        if (webView != null) {
            webView.stopLoading();
            webView.loadUrl("about:blank");
            root.removeView(webView);
            webView.destroy();
            webView = null;
        }
        cleanCameraCache();
        super.onDestroy();
    }
}
