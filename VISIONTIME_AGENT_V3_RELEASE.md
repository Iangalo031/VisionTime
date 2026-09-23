# VisionTime Agent v3.0.0 release manifest

The signed-updater payload is `VisionTime-Agent-Windows-v3.0.0.zip`.

```text
SHA-256: 25631c181afa3b165369e1f1182d46c91e0ed3d5305c9d85e40e81a8db69085b
```

Publish that exact ZIP from an HTTPS download URL, then register it after the
v3 database migration:

```sql
INSERT INTO agent_releases
  (platform, version, download_url, sha256, release_notes, mandatory, status, published_at)
VALUES
  ('WINDOWS', '3.0.0', 'https://downloads.example.com/VisionTime-Agent-Windows-v3.0.0.zip',
   '25631c181afa3b165369e1f1182d46c91e0ed3d5305c9d85e40e81a8db69085b',
   'VisionTime Agent v3.0.0 initial zero-config release.', false, 'PUBLISHED', now());
```

For a customer’s first installation, build
`visiontime-agent-windows/VisionTimeAgentSetup.iss` with Inno Setup 6 and
publish the resulting `VisionTimeAgentSetup.exe`. The agent accepts an update
only after it downloads and verifies the SHA-256 above.
