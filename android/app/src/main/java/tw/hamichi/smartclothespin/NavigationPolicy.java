package tw.hamichi.smartclothespin;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;

/** Only the configured origin may load inside the authenticated WebView. */
public final class NavigationPolicy {
    private final URI site;

    public NavigationPolicy(String baseUrl, boolean debug) {
        try {
            site = new URI(baseUrl);
        } catch (URISyntaxException e) {
            throw new IllegalArgumentException("Invalid site URL", e);
        }
        String host = site.getHost();
        boolean local = "localhost".equals(host) || "127.0.0.1".equals(host) || "10.0.2.2".equals(host);
        boolean secure = "https".equals(site.getScheme());
        if (host == null || site.getUserInfo() != null || site.getPort() > 65535
                || (!secure && !(debug && local && "http".equals(site.getScheme())))) {
            throw new IllegalArgumentException("A secure site origin is required");
        }
    }

    private static int port(URI uri) {
        return uri.getPort() == -1 ? ("https".equals(uri.getScheme()) ? 443 : 80) : uri.getPort();
    }

    public boolean isTrusted(String url) {
        if (url == null) return false;
        try {
            URI target = new URI(url);
            return site.getScheme().equals(target.getScheme()) && target.getUserInfo() == null
                    && target.getHost() != null && site.getHost().equalsIgnoreCase(target.getHost())
                    && port(site) == port(target);
        } catch (URISyntaxException e) {
            return false;
        }
    }

    public boolean isTrustedBlob(String url) {
        return url != null && url.startsWith("blob:") && isTrusted(url.substring(5));
    }

    public String origin() {
        int explicit = site.getPort();
        boolean standard = explicit == -1 || explicit == ("https".equals(site.getScheme()) ? 443 : 80);
        return site.getScheme() + "://" + site.getHost().toLowerCase(Locale.ROOT)
                + (standard ? "" : ":" + explicit);
    }
}
