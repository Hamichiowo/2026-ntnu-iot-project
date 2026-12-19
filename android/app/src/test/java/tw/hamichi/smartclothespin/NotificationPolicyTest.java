package tw.hamichi.smartclothespin;

import org.junit.Test;
import java.util.HashMap;
import java.util.Map;
import static org.junit.Assert.*;

public class NotificationPolicyTest {
    private static final String DEVICE = "12345678-1234-1234-1234-123456789abc";
    private Map<String, String> payload() {
        Map<String, String> data = new HashMap<>();
        data.put("kind", "dry"); data.put("event_id", DEVICE);
        data.put("user_id", "42"); data.put("device_id", DEVICE); data.put("path", "/clothes");
        return data;
    }
    @Test public void allowsOnlyKnownKindsAndMatchingBinding() {
        Map<String, String> data = payload();
        for (String kind : new String[]{"dry", "weather", "test"}) {
            data.put("kind", kind); assertTrue(NotificationPolicy.accepts(data, 42, DEVICE));
        }
        assertFalse(NotificationPolicy.accepts(data, 43, DEVICE));
        assertFalse(NotificationPolicy.accepts(data, 42, "22345678-1234-1234-1234-123456789abc"));
        data.put("kind", "other"); assertFalse(NotificationPolicy.accepts(data, 42, DEVICE));
    }
    @Test public void rejectsUnsafeRoutes() {
        for (String path : new String[]{"//evil.test", "https://evil.test/", "/clothes/../admin",
                "/%63lothes", "/clothes?next=https://evil.test", "/clothes#x", "/api/v1/auth", "\\evil", null}) {
            assertFalse(NotificationPolicy.route(path));
        }
        assertTrue(NotificationPolicy.route("/"));
        assertTrue(NotificationPolicy.route("/weather"));
    }
    @Test public void requiresCompleteCanonicalPayload() {
        for (String key : payload().keySet()) {
            Map<String, String> data = payload(); data.remove(key);
            assertFalse(NotificationPolicy.accepts(data, 42, DEVICE));
        }
        Map<String, String> data = payload(); data.put("user_id", "042");
        assertFalse(NotificationPolicy.accepts(data, 42, DEVICE));
        data = payload(); data.put("event_id", "1-1-1-1-1");
        assertFalse(NotificationPolicy.accepts(data, 42, DEVICE));
    }
    @Test public void displaysTheSharedServerTextWithoutChangingTheBindingRules() {
        Map<String, String> data = payload();
        data.put("kind", "weather");
        data.put("path", "/weather");
        data.put("weather_verdict", "unsuitable");
        data.put("body", "目前天氣不適合戶外晾衣服。");
        assertTrue(NotificationPolicy.accepts(data, 42, DEVICE));
        assertEquals("目前天氣不適合戶外晾衣服。", NotificationPolicy.text(data));
        assertFalse(NotificationPolicy.accepts(data, 43, DEVICE));
        data.put("weather_verdict", "unknown");
        assertFalse(NotificationPolicy.accepts(data, 42, DEVICE));
    }
    @Test public void rejectsOversizedOrMalformedSharedText() {
        Map<String, String> data = payload();
        for (String text : new String[]{"", "  ", "\0bad", new String(new char[1001]).replace('\0', 'a')}) {
            data.put("body", text);
            assertFalse(NotificationPolicy.accepts(data, 42, DEVICE));
        }
        data.remove("body");
        assertTrue(NotificationPolicy.accepts(data, 42, DEVICE));
        assertEquals("有新的晾衣提醒，請開啟應用程式查看。", NotificationPolicy.text(data));
    }
}
