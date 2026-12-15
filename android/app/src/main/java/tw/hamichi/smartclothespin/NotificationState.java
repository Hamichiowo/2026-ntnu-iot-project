package tw.hamichi.smartclothespin;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;

import androidx.core.content.ContextCompat;

import com.google.android.gms.tasks.Task;
import com.google.android.gms.tasks.Tasks;
import com.google.firebase.messaging.FirebaseMessaging;

import java.util.UUID;
import java.util.concurrent.Executor;

/** One process-wide lock also serializes receiver display with disable/cancel. */
final class NotificationState {
    static final String CHANNEL = "clothespin_updates";
    private static NotificationState instance;
    final Context context;
    final SharedPreferences prefs;
    final NotificationManager manager;
    final Executor main;
    long generation;
    private Task<Void> tokenOperations = Tasks.forResult(null);
    interface TokenClient {
        void autoInit(boolean enabled);
        Task<String> get();
        Task<Void> delete();
    }
    private final TokenClient tokens;

    static synchronized NotificationState get(Context context) {
        if (instance == null) instance = new NotificationState(context.getApplicationContext());
        return instance;
    }

    private NotificationState(Context context) {
        this(context, new TokenClient() {
            public void autoInit(boolean enabled) { FirebaseMessaging.getInstance().setAutoInitEnabled(enabled); }
            public Task<String> get() { return FirebaseMessaging.getInstance().getToken(); }
            public Task<Void> delete() { return FirebaseMessaging.getInstance().deleteToken(); }
        });
    }

    NotificationState(Context context, TokenClient tokens) {
        this.tokens = tokens;
        this.context = context;
        prefs = context.getSharedPreferences("notifications", Context.MODE_PRIVATE);
        manager = context.getSystemService(NotificationManager.class);
        main = ContextCompat.getMainExecutor(context);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL,
                "智慧衣夾通知", NotificationManager.IMPORTANCE_DEFAULT));
        if (!prefs.contains("installation")) {
            prefs.edit().putString("installation", UUID.randomUUID().toString()).commit();
        }
    }

    boolean permission() {
        NotificationChannel channel = manager.getNotificationChannel(CHANNEL);
        return (Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(context,
                Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED)
                && manager.areNotificationsEnabled()
                && channel != null && channel.getImportance() != NotificationManager.IMPORTANCE_NONE;
    }

    boolean enabled() { return prefs.getBoolean("enabled", false); }

    synchronized void clearBinding() {
        prefs.edit().remove("user").remove("device").commit();
        manager.cancelAll();
    }

    // Called only after the bridge validates its single-use registration ticket.
    synchronized void bind(long user, String device) {
        if (prefs.getLong("user", 0) != user || !device.equals(prefs.getString("device", ""))) {
            clearBinding();
        }
        prefs.edit().putLong("user", user).putString("device", device).commit();
    }

    synchronized long beginEnable() {
        generation++;
        clearBinding();
        return generation;
    }

    synchronized void disable() {
        generation++;
        prefs.edit().putBoolean("enabled", false).putBoolean("cleanup", true).remove("token").commit();
        clearBinding();
        tokens.autoInit(false);
        // All get/delete operations share this queue, including across Activity recreation.
        tokenOperations = tokenOperations.continueWithTask(main,
                ignored -> deleteToken());
    }

    private Task<Void> deleteToken() {
        prefs.edit().putBoolean("cleanup", true).commit();
        return tokens.delete().continueWith(main, task -> {
            synchronized (this) {
                if (!task.isSuccessful()) throw new IllegalStateException("token_cleanup_failed");
                prefs.edit().putBoolean("cleanup", false).commit();
                return null;
            }
        });
    }

    synchronized Task<String> enable(long expected) {
        Task<Void> cleanup = tokenOperations.continueWithTask(main, ignored -> {
            synchronized (this) {
                return prefs.getBoolean("cleanup", false) ? deleteToken() : Tasks.forResult(null);
            }
        });
        Task<String> task = cleanup.continueWithTask(main, cleaned -> {
            synchronized (this) {
                if (!cleaned.isSuccessful() || generation != expected || !permission()) {
                    return Tasks.forException(new IllegalStateException("superseded"));
                }
                prefs.edit().putBoolean("enabled", true).commit();
                tokens.autoInit(true);
                return tokens.get();
            }
        });
        Task<String> settled = task.continueWith(main, result -> {
            synchronized (this) {
                if (expected != generation) throw new IllegalStateException("superseded");
                if (!result.isSuccessful() || !permission()) {
                    disable();
                    throw new IllegalStateException("token_unavailable");
                }
                refreshed(result.getResult());
                return result.getResult();
            }
        });
        tokenOperations = settled.continueWith(main, ignored -> null);
        return settled;
    }

    synchronized void refreshFromFirebase() {
        if (!enabled() || !permission()) return;
        long expected = generation;
        Task<String> current = tokenOperations.continueWithTask(main, ignored -> {
            synchronized (this) {
                if (!enabled() || !permission() || expected != generation) {
                    return Tasks.forException(new IllegalStateException("superseded"));
                }
                return tokens.get();
            }
        });
        tokenOperations = current.continueWith(main, task -> {
            synchronized (this) {
                if (expected == generation && enabled() && task.isSuccessful()) refreshed(task.getResult());
                return null;
            }
        });
    }

    synchronized void refreshed(String token) {
        if (!enabled()) return;
        if (!token.equals(prefs.getString("token", ""))) {
            clearBinding();
            prefs.edit().putString("token", token).commit();
        }
    }
}
