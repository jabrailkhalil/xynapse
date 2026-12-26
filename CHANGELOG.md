# Changelog

[Downloads](./README.md#download) · [All releases](https://github.com/jabrailkhalil/xynapse/releases)

## Xynapse IDE 1.108.1

26 December 2026 · [Release](https://github.com/jabrailkhalil/xynapse/releases/tag/v1.108.1) · [Verification](./RELEASE-VERIFICATION.md)

- Both Windows packages include Assistant 1.1.5 and [BVC 0.2.0](./docs/BVC.md).
- Start planning without a model, edit a dependency map and move the reviewed plan into an unsent chat draft.
- Use the planner in narrow panels, light and dark themes, or high contrast. Reopen a draft without losing the selected approach.
- The desktop app moves to Electron 45.8.2. Start directly from the welcome page and open Assistant with one click. The Windows installer has a new Xynapse welcome screen.

## Assistant 1.1.4 · Preview

20 December 2026 · [Release](https://github.com/jabrailkhalil/xynapse/releases/tag/assistant-v1.1.4-bvc.0.2.0-rc.2) · [BVC 0.2.0-rc.2](./docs/BVC.md)

- Plan a task as a dependency map. Edit a step, define a check and compare up to four designs.
- Stop voting once the remaining comparisons cannot change the result. The default limit for four options is now 12, up from 8.
- Inspect the votes, review the winning design and move the plan into a chat draft. Save the map as JSON to resume later.
- Replay two models’ decisions on 16 design tasks without an API key.
- Reset stale votes after a model or profile change. Preserve the original plan for review if a revision proposes a different design.

The standalone VSIX and portable preview include the planner. The original IDE installer is unchanged.

## BVC for n8n 0.1.0

7 September 2026 · [Workflow and setup](https://github.com/jabrailkhalil/xynapse/releases/tag/n8n-bvc-v0.1.0)

Run a BVC planning workflow in n8n using the published template.

## Assistant 1.0.1

6 September 2026 · [Release](https://github.com/jabrailkhalil/xynapse/releases/tag/assistant-v1.0.1-bvc.0.1.1) · [Verification](./docs/ASSISTANT-1.0.1.md)

- Improved Yandex Cloud setup and provider error handling.
- Preserved reasoning history across native tool calls.
- Updated BVC to 0.1.1. Incomplete, cancelled and truncated responses cannot become final plans.

## Xynapse IDE 1.108.0

5 September 2026 · [Desktop release](https://github.com/jabrailkhalil/xynapse/releases/tag/v1.108.0) · [Assistant 1.0.0](https://github.com/jabrailkhalil/xynapse/releases/tag/assistant-v1.0.0-bvc.0.1.0) · [Verification](./RELEASE-VERIFICATION.md)

### Added

- Windows x64 installer and portable builds based on Code - OSS 1.108.0.
- A pinned Assistant VSIX with BVC 0.1.0, Council discussions and Chat, Plan, Agent and Full modes.
- Starter configuration for ten Yandex AI Studio models, local profiles and backup on first portable launch.
- Tests for the extension protocol, tool permissions and onboarding template.

### Fixed

- Prevented the build cache from replacing the bundled extension. Preserved native Electron modules in portable packages.
- Corrected tool calls for Yandex and Anthropic, command routing between the extension and webview, and mode-specific tool permissions.
- Fixed clean builds of the GUI, extension and dependencies. Corrected empty extension list types, stale runtime links and Windows executable metadata.
- Quoted Git stash arguments and validated paths before portable cleanup.
- Migrated `account.json` to store credential filenames without duplicating secrets. Added release scans that omit secret values.
- Updated Electron to 39.8.10 and refreshed direct runtime dependencies. Disabled telemetry by default and removed an incompatible `setPath('appUpdate')` call in the GitHub update flow.
