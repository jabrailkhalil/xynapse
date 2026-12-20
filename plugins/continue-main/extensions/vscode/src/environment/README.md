# Environment command adapter

The VS Code command `xynapse.openEnvironment` keeps the public request, response and `xynapse/environmentEvent` types in `../runtime/protocol.ts`. The client still opens an interactive IDE terminal with the requested permission mode. Install and update remain explicit actions.

- `adapter.ts` routes requests through typed host operations. It checks installation before replacing the current proxy. Stop can cancel an in-progress profile lookup. Repeating an active run ID reuses the session, and conflicting setup operations return a busy response.
- `launch.ts` builds one-shot PowerShell or POSIX commands for setup and the proxy. The commands take paths from the working directory and environment. The process exits with the task, so the task output and proxy status can complete. A failed pull stops the update.
- `sessions.ts` owns the PTYs and terminals for this extension activation. Late output and exits from a previous run cannot remove a new session. If the integrated terminal fails to open, the adapter stops its newly started proxy. Deactivation closes the remaining sessions.
- `paths.ts` resolves portable, development and profile paths. `probes.ts` checks local tools asynchronously with a timeout per probe and disables automatic Python downloads. Missing or timed-out prerequisites are reported as unavailable.
- `configuration.ts` uses the selected host profile and the existing loopback bridge. Only the bridge receives Yandex credentials from that profile. The bridge keeps its existing extension-host lifetime. Stopping an FCC proxy stops that PTY.
- `variables.ts` filters inherited model keys and ignores arbitrary saved shell variables. Setup and probes receive no managed model settings. Only the proxy receives the selected provider key through its environment. Terminal overrides explicitly clear inherited provider keys. Both FCC processes still use the existing profile-managed `environment.env` path and local authentication token. The file retains saved provider settings, including credentials. Process filtering does not restrict filesystem access.
- `host.ts` binds the adapter to VS Code, the trusted workspace, the IDE's own native PTY module and the existing model configuration.

When Install needs to bootstrap uv, the child sets `UV_INSTALL_DIR` to the Environment tool bin directory and `UV_NO_MODIFY_PATH=1` to avoid changing shell profiles. Older installers also receive `INSTALLER_NO_MODIFY_PATH=1`. Every probe and launch prepends the same directory to its own PATH. See [Astral's installer options](https://docs.astral.sh/uv/reference/installer/#disabling-shell-modifications).

Setup puts managed Python links in the same directory with [`UV_PYTHON_BIN_DIR`](https://docs.astral.sh/uv/reference/environment/#uv_python_bin_dir). It requests no Windows registration through [`UV_PYTHON_INSTALL_REGISTRY`](https://docs.astral.sh/uv/reference/environment/#uv_python_install_registry), available since uv 0.8.0. An existing uv on PATH is still used. Older versions can ignore unsupported variables.

Run the offline checks from `extensions/vscode`.

```sh
node node_modules/vitest/vitest.mjs run src/environment/
node node_modules/typescript/bin/tsc -p ./ --noEmit --incremental false
```

The tests use synthetic profiles, in-memory files and fake process, terminal, bridge and probe implementations. They do not install or run the upstream package.
