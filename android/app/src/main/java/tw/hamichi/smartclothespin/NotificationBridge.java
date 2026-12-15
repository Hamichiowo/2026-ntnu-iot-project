package tw.hamichi.smartclothespin;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.content.ContextCompat;
import androidx.webkit.JavaScriptReplyProxy;
import org.json.JSONException;
import org.json.JSONObject;

final class NotificationBridge {
    private final MainActivity activity;
    private final NotificationState state;
    private final ActivityResultLauncher<String> permission;
    private Runnable permissionResult;
    private long document;
    private String ticketId;
    private String ticketToken;
    private long ticketGeneration;

    NotificationBridge(MainActivity activity) {
        this.activity = activity;
        state = NotificationState.get(activity);
        permission = activity.registerForActivityResult(new ActivityResultContracts.RequestPermission(), granted -> {
            Runnable result = permissionResult;
            permissionResult = null;
            if (result != null) result.run();
        });
    }

    void navigation() { document++; ticketId = null; }

    void receive(String raw, JavaScriptReplyProxy reply) {
        String id = "";
        try {
            if (raw == null || raw.length() > 4096) throw new JSONException("invalid_request");
            JSONObject request = new JSONObject(raw);
            if (!(request.get("id") instanceof String)) throw new JSONException("invalid_id");
            id = request.getString("id");
            if (id.isEmpty() || id.length() > 128) throw new JSONException("invalid_id");
            synchronized (state) {
                switch (request.getString("action")) {
                    case "status":
                        if (!state.permission() && state.enabled()) state.disable();
                        respond(id, reply, null, true);
                        return;
                    case "disable":
                        ticketId = null;
                        state.disable();
                        respond(id, reply, null, false);
                        return;
                    case "enable":
                        if (permissionResult != null) {
                            respond(id, reply, "permission_pending", false);
                            return;
                        }
                        ticketId = null;
                        long generation = state.beginEnable();
                        long frame = document;
                        String requestId = id;
                        Runnable proceed = () -> enable(requestId, reply, generation, frame);
                        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(activity,
                                Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                            permissionResult = proceed;
                            permission.launch(Manifest.permission.POST_NOTIFICATIONS);
                        } else proceed.run();
                        return;
                    case "bind":
                        Object value = request.get("userId");
                        if (!(value instanceof Number)) throw new JSONException("invalid_user");
                        long user = request.getLong("userId");
                        String device = request.getString("deviceId");
                        if (user <= 0 || user > 9007199254740991L
                                || ((Number) value).doubleValue() != (double) user
                                || !NotificationPolicy.uuid(device)) throw new JSONException("invalid_binding");
                        if (!id.equals(ticketId) || ticketGeneration != state.generation
                                || !state.enabled() || !state.permission()
                                || !ticketToken.equals(state.prefs.getString("token", ""))) {
                            respond(id, reply, "stale_registration", false);
                            return;
                        }
                        ticketId = null;
                        state.clearBinding();
                        state.prefs.edit().putLong("user", user).putString("device", device).commit();
                        respond(id, reply, null, false);
                        return;
                    default: respond(id, reply, "unknown_action", false);
                }
            }
        } catch (JSONException | IllegalArgumentException e) {
            respond(id, reply, "invalid_request", false);
        }
    }

    private void enable(String id, JavaScriptReplyProxy reply, long generation, long frame) {
        synchronized (state) {
            if (frame != document || generation != state.generation) {
                if (frame == document) respond(id, reply, "superseded", false);
                return;
            }
            if (!state.permission()) {
                state.disable();
                respond(id, reply, "permission_denied", false);
                return;
            }
            state.enable(generation).addOnCompleteListener(state.main, task -> {
                synchronized (state) {
                    if (generation != state.generation) {
                        if (frame == document) respond(id, reply, "superseded", false);
                    }
                    else if (!task.isSuccessful() || !state.permission()) {
                        if (frame == document) respond(id, reply, "token_unavailable", false);
                    } else {
                        if (frame == document) respond(id, reply, null, true);
                    }
                }
            });
        }
    }

    private void respond(String id, JavaScriptReplyProxy reply, String error, boolean issueTicket) {
        synchronized (state) {
            try {
                JSONObject response = new JSONObject().put("id", id).put("success", error == null)
                        .put("permission", state.permission()).put("enabled", state.enabled())
                        .put("installationId", state.prefs.getString("installation", ""));
                if (error != null) response.put("error", error);
                String token = state.prefs.getString("token", "");
                if (error == null && state.enabled() && state.permission() && !token.isEmpty()) {
                    response.put("token", token);
                    if (issueTicket) {
                        ticketId = id;
                        ticketToken = token;
                        ticketGeneration = state.generation;
                    }
                }
                if (state.prefs.contains("user")) response.put("userId", state.prefs.getLong("user", 0))
                        .put("deviceId", state.prefs.getString("device", ""));
                reply.postMessage(response.toString());
            } catch (JSONException ignored) {
                throw new IllegalStateException("Cannot encode notification response");
            }
        }
    }
}
