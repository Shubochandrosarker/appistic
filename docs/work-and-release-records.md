# Appistic work and release records

Record the application source revision, the built image or deployment version, and the observed public application behavior separately.

1. Record the repository branch and starting commit before editing.
2. Use the session and season templates to record scope, completed items and checks.
3. After a verified release, capture the source revision, published package or deployment version, and the public behavior observed.
4. Use repository approval and release workflows for changes. Keep credentials and customer data in their approved systems.

[Templates](../Memory/Templates/README.md) · [Work log](../Memory/work-log/README.md).

## Verified deployment record · 2026-11-29

- The homepage, login, and pricing returned HTTP 200 and their first-party build assets matched the serving image.
- The image reports revision `e45fe8e9cdc15e2feb3d1783f66125d84c10df12`. GitHub main at `6892264a93057b1d52314f39f164e914117edf73` differs by deletion of the one-time image publishing workflow. [Image publishing run](https://github.com/Shubochandrosarker/appistic/actions/runs/40301146388).
- The published image was archived, checksum-verified, and reloaded. The reloaded image passed isolated startup, public-route, and synthetic account checks using disposable PostgreSQL.
- Current payment-provider and signed-in production acceptance are tracked in the release record.
