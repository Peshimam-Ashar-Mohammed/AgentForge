package com.agentforge.tool;

import com.agentforge.config.AppProperties;
import org.springframework.stereotype.Component;

import java.net.InetAddress;
import java.net.URI;
import java.util.List;
import java.util.Locale;
import java.util.Set;

@Component
public class SsrfValidator {

    private static final Set<String> ALLOWED_SCHEMES = Set.of("http", "https");
    private final AppProperties properties;

    public SsrfValidator(AppProperties properties) {
        this.properties = properties;
    }

    public URI validateHttpUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.isBlank()) {
            throw new IllegalArgumentException("URL is required");
        }
        URI uri;
        try {
            uri = URI.create(rawUrl.trim());
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException("Malformed URL: " + e.getMessage());
        }

        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if (!ALLOWED_SCHEMES.contains(scheme)) {
            throw new IllegalArgumentException("Only HTTP and HTTPS URLs are permitted");
        }
        String host = uri.getHost();
        if (host == null || host.isBlank()) {
            throw new IllegalArgumentException("URL must include a valid host");
        }
        String normalizedHost = host.toLowerCase(Locale.ROOT);
        if (uri.getUserInfo() != null) {
            throw new IllegalArgumentException("URLs containing credentials are not permitted");
        }

        // Reject localhost and obvious metadata endpoints before DNS lookup
        if (normalizedHost.equals("localhost")
                || normalizedHost.endsWith(".localhost")
                || normalizedHost.endsWith(".local")
                || normalizedHost.equals("metadata.google.internal")) {
            throw new IllegalArgumentException("Blocked host (local or metadata endpoint): " + normalizedHost);
        }

        // Explicit allowlist check
        List<String> allowedDomains = properties.getSecurity().getAllowedHttpDomainList();
        boolean allowed = allowedDomains.stream()
                .map(d -> d.toLowerCase(Locale.ROOT))
                .anyMatch(d -> normalizedHost.equals(d) || normalizedHost.endsWith("." + d));
        if (!allowed) {
            throw new IllegalArgumentException(
                    "Host '" + normalizedHost + "' is not in the configured safe domain allowlist: " + allowedDomains);
        }

        // Resolve and reject private/loopback/link-local addresses (defense in depth against DNS rebinding)
        try {
            InetAddress[] addresses = InetAddress.getAllByName(normalizedHost);
            for (InetAddress addr : addresses) {
                if (addr.isAnyLocalAddress()
                        || addr.isLoopbackAddress()
                        || addr.isLinkLocalAddress()
                        || addr.isSiteLocalAddress()
                        || addr.isMulticastAddress()) {
                    throw new IllegalArgumentException("Blocked private or internal IP address for host: " + normalizedHost);
                }
                byte[] bytes = addr.getAddress();
                if (bytes.length == 4) {
                    int b0 = bytes[0] & 0xFF;
                    int b1 = bytes[1] & 0xFF;
                    // 100.64.0.0/10 carrier-grade NAT, 169.254.0.0/16 cloud metadata
                    if ((b0 == 100 && b1 >= 64 && b1 <= 127) || (b0 == 169 && b1 == 254)) {
                        throw new IllegalArgumentException("Blocked reserved IP range for host: " + normalizedHost);
                    }
                }
            }
        } catch (IllegalArgumentException e) {
            throw e;
        } catch (Exception ignored) {
            // Allow allowlisted hosts to proceed in offline environments where DNS is unavailable;
            // downstream HTTP client will surface a clean connection error.
        }

        return uri;
    }

    public String[] parseGitHubOwnerRepo(String input) {
        if (input == null || input.isBlank()) {
            throw new IllegalArgumentException("GitHub repository URL or owner/repo is required");
        }
        String value = input.trim();
        String path;
        if (value.startsWith("http://") || value.startsWith("https://")) {
            URI uri = URI.create(value);
            String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase(Locale.ROOT);
            if (!host.equals("github.com") && !host.equals("www.github.com") && !host.equals("api.github.com")) {
                throw new IllegalArgumentException("Only github.com repository URLs are accepted");
            }
            path = uri.getPath();
            if (path.startsWith("/repos/")) {
                path = path.substring("/repos/".length());
            }
        } else {
            path = value;
        }
        path = path.replaceAll("^/+|/+$", "").replaceAll("\\.git$", "");
        String[] parts = path.split("/");
        if (parts.length < 2) {
            throw new IllegalArgumentException("Expected format 'owner/repo' or 'https://github.com/owner/repo'");
        }
        String owner = parts[0].trim();
        String repo = parts[1].trim();
        if (!owner.matches("^[A-Za-z0-9_.-]+$") || !repo.matches("^[A-Za-z0-9_.-]+$")) {
            throw new IllegalArgumentException("Invalid GitHub owner or repository name");
        }
        return new String[]{owner, repo};
    }
}
