# Changelog

All notable changes to this project are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- App-owned local accounts: password sign-in, server-side sessions, self-service profile, password change and account deletion (`AUTH_MODE=local`, now the default).
- TOTP two-factor authentication with ten single-use recovery codes; required for administrators using a local session.
- Invite-only registration, admin-issued password reset codes, admin user management, and an audit log of auth events.
- Optional Authentik forward-auth mode preserved behind `AUTH_MODE=proxy` / `hybrid`.
- Time-zone-aware local-day bucketing for entries and summaries.
- Monthly targets on categories (monthly, weekly, one-time), pace guidance, and billable breakdown.
- `scripts/check-readme.sh` structural README check, run in CI.
- `CONTRIBUTING.md`, `CHANGELOG.md`, and the standard public-repo community file set.

### Changed

- Category targets are configured in Settings; the legacy `monthly_project_goals` table is retained only for migration.
- API rate limiting moved to `express-rate-limit` 8 (IPv6 keyed by /56 subnet); a valid Bearer caller is keyed by its token so a spoofed `X-Forwarded-For` cannot rotate the bucket.
- `X-authentik-email` is validated (single well-formed email, bounded length) before account provisioning.
- Dependency upgrades: `node-gyp` 13 / `tar` 8, `jsdom` 31 / `parse5` 8, `express` 4.22.3, `express-rate-limit` 8.

### Fixed

- Hardened sensitive-account actions: failed current-password attempts on password change, MFA disable, recovery-code regeneration and self-delete now write an audit event.
- `POST /api/admin/invites` now requires a fresh session like the other admin mutations.
- Malformed token ids are rejected instead of coerced; category in-use counts are scoped to the owner.
- Client-facing error messages are limited to explicitly raised `createError` errors.

## [1.4.0] — 2026-05-18

- macOS menu-bar app native UI overhaul (Cupertino widgets, hidden window start, SF Pro font).

## [1.3.0] — 2026-05-18

- Category targets moved into Settings; weekly inline cell editing and day-log repair on macOS; PWA update checks on resume; Android notification badge fix.

Earlier releases are documented on [GitHub Releases](https://github.com/niels-emmer/time-keeper/releases).
