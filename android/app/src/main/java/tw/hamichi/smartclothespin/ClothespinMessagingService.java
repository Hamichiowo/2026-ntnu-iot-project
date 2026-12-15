package tw.hamichi.smartclothespin;

import android.app.PendingIntent;
import android.content.Intent;
import android.net.Uri;

import androidx.core.app.NotificationCompat;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.util.LinkedHashSet;
import java.util.Collections;
import java.util.Map;
import java.util.Set;

public final class ClothespinMessagingService extends FirebaseMessagingService {
    @Override public void onNewToken(String token) {
        // Callback values can outlive a disable/enable cycle; resolve the current token in the queue.
        NotificationState.get(this).refreshFromFirebase();
    }

    @Override public void onMessageReceived(RemoteMessage message) {
        if (message.getNotification() != null) return;
        NotificationState state = NotificationState.get(this);
        synchronized (state) {
            Map<String, String> data = message.getData();
            long user = state.prefs.getLong("user", 0);
            String device = state.prefs.getString("device", "");
            if (!state.enabled() || !state.permission()
                    || !NotificationPolicy.accepts(data, user, device)) return;
            String event = data.get("event_id");
            Set<String> seen = new LinkedHashSet<>(state.prefs.getStringSet("seen", Collections.emptySet()));
            if (!seen.add(event)) return;
            while (seen.size() > 256) seen.remove(seen.iterator().next());
            state.prefs.edit().putStringSet("seen", seen).commit();
            Intent intent = new Intent(this, MainActivity.class)
                    .setAction("tw.hamichi.smartclothespin.NOTIFICATION")
                    .setData(Uri.parse("clothespin-notification:" + event))
                    .putExtra("notification_path", data.get("path"))
                    .putExtra("notification_user", user)
                    .putExtra("notification_device", device)
                    .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            PendingIntent pending = PendingIntent.getActivity(this, 0, intent,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            String kind = data.get("kind");
            String text = "dry".equals(kind) ? "有新的晾衣提醒，請開啟應用程式查看。"
                    : "weather".equals(kind) ? "有新的天氣提醒，請開啟應用程式查看。"
                    : "通知測試成功。";
            try {
                state.manager.notify(event, 0, new NotificationCompat.Builder(this, NotificationState.CHANNEL)
                        .setSmallIcon(R.drawable.ic_notification)
                        .setContentTitle("智慧衣夾").setContentText(text)
                        .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                        .setContentIntent(pending).setAutoCancel(true).build());
            } catch (SecurityException ignored) {
                // Permission can be revoked between the check and notify.
            }
        }
    }
}
