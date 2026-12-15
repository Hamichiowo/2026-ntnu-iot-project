package tw.hamichi.smartclothespin;

import android.content.Context;
import android.app.Notification;
import android.os.Looper;
import com.google.android.gms.tasks.Task;
import com.google.android.gms.tasks.TaskCompletionSource;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.Shadows;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.LooperMode;
import java.util.ArrayList;
import java.util.List;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = {26, 28}, manifest = Config.NONE)
@LooperMode(LooperMode.Mode.PAUSED)
public class NotificationStateTest {
    private NotificationState state;
    private FakeTokens tokens;

    private static final class FakeTokens implements NotificationState.TokenClient {
        final List<TaskCompletionSource<String>> gets = new ArrayList<>();
        final List<TaskCompletionSource<Void>> deletes = new ArrayList<>();
        boolean auto;
        public void autoInit(boolean enabled) { auto = enabled; }
        public Task<String> get() {
            TaskCompletionSource<String> task = new TaskCompletionSource<>(); gets.add(task); return task.getTask();
        }
        public Task<Void> delete() {
            TaskCompletionSource<Void> task = new TaskCompletionSource<>(); deletes.add(task); return task.getTask();
        }
    }

    @Before public void setup() {
        Context context = RuntimeEnvironment.getApplication();
        context.getSharedPreferences("notifications", Context.MODE_PRIVATE).edit().clear().commit();
        tokens = new FakeTokens();
        state = new NotificationState(context, tokens);
    }
    private void idle() { Shadows.shadowOf(Looper.getMainLooper()).idle(); }
    private Task<String> enable() {
        Task<String> task = state.enable(state.beginEnable()); idle(); return task;
    }

    private void postNotification() {
        state.manager.notify("unread", 1, new Notification.Builder(RuntimeEnvironment.getApplication(), NotificationState.CHANNEL)
                .setSmallIcon(android.R.drawable.ic_dialog_info).setContentTitle("QA reminder").build());
        assertEquals(1, state.manager.getActiveNotifications().length);
    }

    @Test public void identicalBindingPreservesUnreadNotifications() {
        String device = "11111111-1111-4111-8111-111111111111";
        state.bind(7, device);
        postNotification();
        state.bind(7, device);
        assertEquals(1, state.manager.getActiveNotifications().length);
    }

    @Test public void changedAccountOrDeviceClearsUnreadNotifications() {
        String first = "11111111-1111-4111-8111-111111111111";
        String second = "22222222-2222-4222-8222-222222222222";
        state.bind(7, first);
        postNotification();
        state.bind(7, second);
        assertEquals(0, state.manager.getActiveNotifications().length);
        postNotification();
        state.bind(8, second);
        assertEquals(0, state.manager.getActiveNotifications().length);
    }

    @Test public void settlesWithoutActivityOrDocument() {
        Task<String> task = enable();
        tokens.gets.get(0).setResult("current-token"); idle();
        assertTrue(task.isSuccessful());
        assertEquals("current-token", state.prefs.getString("token", ""));
        assertTrue(state.enabled());
    }

    @Test public void failureRollsBackWithoutActivity() {
        Task<String> task = enable();
        tokens.gets.get(0).setException(new IllegalStateException("offline")); idle();
        assertFalse(task.isSuccessful()); assertFalse(state.enabled()); assertFalse(tokens.auto);
        assertEquals(1, tokens.deletes.size());
    }

    @Test public void disableThenEnableWaitsForOldGetAndDelete() {
        Task<String> old = enable();
        state.disable();
        Task<String> next = enable();
        assertFalse(tokens.auto);
        assertEquals(1, tokens.gets.size());
        tokens.gets.get(0).setResult("old-token"); idle();
        assertFalse(old.isSuccessful()); assertEquals(1, tokens.deletes.size());
        assertEquals(1, tokens.gets.size());
        tokens.deletes.get(0).setResult(null); idle();
        assertEquals(2, tokens.gets.size());
        tokens.gets.get(1).setResult("new-token"); idle();
        assertTrue(next.isSuccessful()); assertEquals("new-token", state.prefs.getString("token", ""));
    }

    @Test public void cleanupFailureMustSucceedBeforeNextGet() {
        state.disable(); idle();
        tokens.deletes.get(0).setException(new IllegalStateException("offline")); idle();
        assertTrue(state.prefs.getBoolean("cleanup", false));
        Task<String> task = enable();
        assertEquals(0, tokens.gets.size()); assertEquals(2, tokens.deletes.size());
        tokens.deletes.get(1).setResult(null); idle();
        assertEquals(1, tokens.gets.size());
        tokens.gets.get(0).setResult("new-token"); idle();
        assertTrue(task.isSuccessful()); assertFalse(state.prefs.getBoolean("cleanup", true));
    }

    @Test public void refreshRevalidatesAndInvalidatesBinding() {
        enable(); tokens.gets.get(0).setResult("initial-token"); idle();
        state.prefs.edit().putLong("user", 42).putString("device", "device").commit();
        state.refreshFromFirebase(); idle();
        tokens.gets.get(1).setResult("refreshed-token"); idle();
        assertFalse(state.prefs.contains("user"));
        assertEquals("refreshed-token", state.prefs.getString("token", ""));
        state.disable();
        state.refreshFromFirebase(); idle();
        assertEquals(2, tokens.gets.size()); assertFalse(state.prefs.contains("token"));
    }

    @Test public void repeatedDisableRetainsLaterCleanupFailure() {
        state.disable(); state.disable(); idle();
        tokens.deletes.get(0).setResult(null); idle();
        tokens.deletes.get(1).setException(new IllegalStateException("offline")); idle();
        assertTrue(state.prefs.getBoolean("cleanup", false));
        Task<String> task = enable();
        assertEquals(0, tokens.gets.size()); assertEquals(3, tokens.deletes.size());
        tokens.deletes.get(2).setResult(null); idle();
        tokens.gets.get(0).setResult("current-token"); idle();
        assertTrue(task.isSuccessful());
    }
}
