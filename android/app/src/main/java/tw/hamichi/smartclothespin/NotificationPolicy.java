package tw.hamichi.smartclothespin;

import java.util.Map;
import java.util.regex.Pattern;

/** Deliberately exact routes: no URL decoding, query strings, or redirects. */
final class NotificationPolicy {
    private static final Pattern UUID = Pattern.compile(
            "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}");

    static boolean uuid(String value) {
        return value != null && UUID.matcher(value).matches();
    }

    static boolean route(String path) {
        return "/".equals(path) || "/clothes".equals(path) || "/weather".equals(path);
    }

    static boolean accepts(Map<String, String> data, long user, String device) {
        String kind = data.get("kind");
        String body = data.get("body");
        String verdict = data.get("weather_verdict");
        return user > 0 && uuid(device) && device.equals(data.get("device_id"))
                && Long.toString(user).equals(data.get("user_id"))
                && uuid(data.get("event_id")) && route(data.get("path"))
                && ("dry".equals(kind) || "weather".equals(kind) || "test".equals(kind))
                && (body == null || (!body.trim().isEmpty() && body.length() <= 1000 && body.indexOf('\0') < 0))
                && (verdict == null || ("weather".equals(kind) && ("suitable".equals(verdict) || "unsuitable".equals(verdict))));
    }

    static String text(Map<String, String> data) {
        if (data.get("body") != null) return data.get("body");
        String kind = data.get("kind");
        return "dry".equals(kind) ? "有新的晾衣提醒，請開啟應用程式查看。"
                : "weather".equals(kind) ? "有新的天氣提醒，請開啟應用程式查看。" : "通知測試成功。";
    }
}
