# Releasing

A tag `v<version>` on `main` makes a release: `.github/workflows/release.yml` checks, builds, signs and notarises mag for
both kinds of Mac, looks at the result, and publishes it. Installed copies find it within four hours.

1. In a pull request, set `version` in `package.json`. In the same one, look whether the site and the README still show the
   app as it is: take the pictures again (`site/README.md`) and read the words beside them. Hold the prices in
   `src/shared/switch-cost.ts` against [Anthropic's](https://platform.claude.com/docs/en/about-claude/pricing), and set
   the month there. Hold the models with a window of 1M in `src/main/compacts-at.ts` against
   [Claude Code's page on them](https://code.claude.com/docs/en/model-config).
2. Once it is merged: `git switch main && git pull && git tag v0.2.0 && git push origin v0.2.0`.
3. Watch the run. When it fails, nothing is published. Fix the cause in a pull request, and give the next tag a new version.

A version with a dash (`v0.2.0-beta.1`) becomes a pre-release: no installed copy takes it, and the download links stay on
the last full one.

## What the run checks before it publishes

- the tag is the version in `package.json`, and stands on `main`;
- both apps are signed, notarised and stapled, by the team in `APPLE_TEAM_ID` of the workflow;
- node-pty's module and its helper inside them are signed by the same team, with the hardened runtime;
- both apps start and run a session (`scripts/smoke.mjs`).

## Files

`mag-mac-arm64.dmg` and `mag-mac-x64.dmg` keep their names from release to release: the website and the README link to them.
The zips and `latest-mac.yml` are for the updater.

## Secrets

They are in the environment `release`, which only tags `v*` can use, and only the signing step gets them.

| Secret | What it is |
|---|---|
| `MAC_CERT_P12_BASE64` | the Developer ID Application certificate with its key, as a `.p12` in base64 |
| `MAC_CERT_PASSWORD` | the password of that `.p12` |
| `APPLE_API_KEY_P8` | an App Store Connect API key, the text of the `.p8` file |
| `APPLE_API_KEY_ID` | its key ID |
| `APPLE_API_ISSUER` | its issuer ID |

All of them have to come from the team in `APPLE_TEAM_ID`. Installed copies take an update only from the team that signed
them, so another team would cut off everyone who has mag.

## Merging

GitHub signs the commit of a merged pull request with the address in the account of whoever merges it, for everyone to
read. Keep yours private in [your settings](https://github.com/settings/emails) before you merge anything here.

Branches in this repository are named `pr/<what>`; others are refused. Contributors work in their forks and name them as
they like.
