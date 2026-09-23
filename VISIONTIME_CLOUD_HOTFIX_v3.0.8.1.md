# VisionTime Cloud Hotfix v3.0.8.1

Apply this small hotfix on top of Cloud Hotfix v3.0.8, then deploy the website
to Netlify.

It fixes **CCTV sync OFFLINE** when the branch Agent, MediaMTX, USB webcam,
and normal Cloud connection are all online. Agent-managed CCTV credentials are
already stored only in the encrypted Windows vault; the website receives only
monitoring metadata. This hotfix removes an unnecessary dependency on
`CAMERA_CREDENTIALS_KEY` while saving that metadata.

No camera password, RTSP URL, or encryption key needs to be entered by the
customer. Do not change or remove the existing `CAMERA_CREDENTIALS_KEY` if it
is already used by older manually-managed camera records.

After Netlify reports a successful deploy:

1. Leave VisionTime Agent v3.0.8 open.
2. Click **Refresh status**.
3. Wait 10–30 seconds for **Cloud catalog · CONNECTED**.
4. Refresh the Cameras page in the website.

The existing Agent installer does not need to be rebuilt for this cloud-only
hotfix.
