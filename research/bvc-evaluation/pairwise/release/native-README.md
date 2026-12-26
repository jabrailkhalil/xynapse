# Offline native CLI check

Run these commands from the repository root with Python 3.11+ on Windows x64. Use a trusted local executable or release candidate. Both modes run the native executable and record its SHA-256. The VSIX mode extracts only `extension/bin/xynapse.exe` to a fresh scratch directory.

```powershell
$release = 'research/bvc-evaluation/pairwise/release'
$lab = 'tmp/bvc-lab'
$scratch = "$lab/native-dev"
$vsix = "$lab/final/xynapse-assistant-1.1.4-bvc.0.2.0-rc.2-win32-x64.vsix"
python -B "$release/native_e2e.py" --exe "$lab/native/release/xynapse.exe" --scratch $scratch
if ($LASTEXITCODE -ne 0) { throw 'Native build failed the CLI fixtures' }
python -B "$release/native_e2e.py" --vsix $vsix --scratch $scratch
if ($LASTEXITCODE -ne 0) { throw 'Packaged executable failed the CLI fixtures' }
```

Compare the two printed executable hashes. Each run writes `run-*/results.json` with the model, loopback route, streaming flag, exit code and verdict for each case. Add `--case anthropic-parallel` or repeat `--case` to select individual cases.

Every case gets an isolated home, configuration, working directory, two synthetic input files and a local HTTP server on an ephemeral loopback port. The child receives a small environment with fake credentials and local endpoints. Its only allowed tool is `read_file` in read-only mode. The server verifies request routing, credential selection, model IDs, fragmented arguments, tool results and the next request's history. A malformed group must never produce a follow-up tool request.

An explicit response limit preserves available text and marks JSON output with `incomplete_reason`. Plain compact mode emits a warning on stderr. A terminal Anthropic tool group with `max_tokens` is rejected before execution. The tests also exercise text-only EOF, an empty-stream fallback and invalid or conflicting terminal events. The fixture checks the CLI and its local protocol exchanges. It does not measure live provider availability or model quality.
