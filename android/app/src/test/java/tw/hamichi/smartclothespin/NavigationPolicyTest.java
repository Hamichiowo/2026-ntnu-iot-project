package tw.hamichi.smartclothespin;

import org.junit.Test;
import static org.junit.Assert.*;

public class NavigationPolicyTest {
    private final NavigationPolicy policy = new NavigationPolicy("https://iot-web.hamichi.tw/", false);

    @Test public void acceptsOnlySameSecureOrigin() {
        assertTrue(policy.isTrusted("https://iot-web.hamichi.tw/garments?id=1#details"));
        assertTrue(policy.isTrusted("https://IOT-WEB.HAMICHI.TW:443/login"));
        for (String url : new String[]{"http://iot-web.hamichi.tw/", "https://iot-web.hamichi.tw.evil.test/",
                "https://evil.test@iot-web.hamichi.tw/", "https://iot-web.hamichi.tw:444/",
                "file:///data/data/app/", "content://private/", "javascript:alert(1)", "not a URL"}) {
            assertFalse(url, policy.isTrusted(url));
        }
    }

    @Test public void validatesBlobOrigins() {
        assertTrue(policy.isTrustedBlob("blob:https://iot-web.hamichi.tw/example"));
        assertFalse(policy.isTrustedBlob("blob:https://evil.test/example"));
        assertFalse(policy.isTrusted("blob:https://iot-web.hamichi.tw/example"));
    }

    @Test public void allowsLoopbackHttpOnlyForDebugBuilds() {
        NavigationPolicy debug = new NavigationPolicy("http://10.0.2.2:5184/", true);
        assertTrue(debug.isTrusted("http://10.0.2.2:5184/login"));
        assertFalse(debug.isTrusted("http://10.0.2.2:5185/login"));
        assertEquals("http://10.0.2.2:5184", debug.origin());
        assertThrows(IllegalArgumentException.class, () -> new NavigationPolicy("http://10.0.2.2:5184/", false));
        assertThrows(IllegalArgumentException.class, () -> new NavigationPolicy("http://example.com/", true));
    }

    @Test public void rejectsCredentialBearingConfiguration() {
        assertThrows(IllegalArgumentException.class, () -> new NavigationPolicy("https://user:password@iot-web.hamichi.tw/", false));
    }
}
