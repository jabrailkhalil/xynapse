# Locked Rust sources and Windows runtime notices

Run from the repository root with Python 3.12 and the installed Windows GNU
toolchain. Use a direct path to its Cargo executable so that rustup has no
reason to install anything. Python uses only its standard library.

```powershell
$release = 'research/bvc-evaluation/pairwise/release'
$cargo = 'tmp/bvc-lab/rustup/toolchains/stable-x86_64-pc-windows-gnu/bin/cargo.exe'
$out = 'tmp/bvc-lab/runtime-deps/recheck'
python -B "$release/runtime_deps.py" --cache tmp/bvc-lab/crates --output $out --cargo $cargo
if ($LASTEXITCODE) { throw 'Dependency preparation failed' }
python -B "$release/test_runtime_deps.py" --output $out
Get-FileHash -Algorithm SHA256 "$out/Runtime-ThirdParty.txt"
```

Choose a **new output directory** on every run. Failed runs can leave a
partial directory for inspection. Use the results only on successful exit.
Both scripts accept `--runtime` for a workspace other than `runtime/`.
Use a trusted checkout, toolchain and local output parent without interfering
ancestor Cargo configuration. Keep the output path short on Windows.

## Inputs and outputs

- The default mode needs an existing flat cache of `name-version.crate`
  files for **all** registry packages in `runtime/Cargo.lock`, even those
  excluded on this target. It makes no downloads. To populate an empty cache
  or add missing files, append `--fetch` to the first Python command. This
  explicitly enables HTTPS GETs to
  `https://static.crates.io/crates/NAME/NAME-VERSION.crate` for missing
  packages only. No proxy, redirect or authentication handler is used.
  An existing bad archive fails verification even in fetch mode.
- Every registry source must be crates.io. The script checks SHA-256 against
  the trusted lock before extracting. It checks the package root and manifest,
  rejects unsafe paths, links, special files and duplicate case-folded names,
  and creates files exclusively. Limits per crate are 32 MiB compressed,
  256 MiB of file contents and 50,000 regular files.
- `vendor/` contains versioned directories and Cargo checksum manifests.
  `vendored.toml` points to that local directory by absolute path. Keep it
  with the build workspace. Pass `-Offline -SourceConfig "$out/vendored.toml"
  -VendorDir "$out/vendor"` to [build_runtime.ps1](build_runtime.ps1) along
  with a separate target directory and the same Cargo.
- Cargo runs with process-local Cargo home, target directory and toolchain
  search path. The script requests only the dependency tree. It runs no
  build scripts. The target and filters correspond to
  `cargo tree --offline --locked --config CONFIG --manifest-path runtime/Cargo.toml
  -p rusty-xynapse-cli --target x86_64-pc-windows-gnu --edges normal,build
  --prefix none --no-dedupe --format '{p}'`.
- `runtime-deps.txt` lists distinct name/version pairs in sorted order.
  Matching to the lock separates local packages from external ones and
  retains procedural macros. Only `Runtime-ThirdParty.txt` is intended for
  packaging. It omits local paths and dates.

## Scope of the notices

The report covers the external Cargo dependency tree with default features.
It includes build dependencies and can overcount material in the binary.
Workspace sources, Rust toolchain components, system libraries and separate
VSIX dependencies need their own review. Public author names and addresses
come from upstream archives. The license field reproduces the crate's
declaration verbatim, including older slash-separated alternatives.

The index links each crate to shared texts. Extraction includes nested
license, copyright, author and notice files, including those for bundled
sources in ring and onig_sys. It adds recognizable source comment notices,
README attributions and selected upstream helper notices. The latter are
specific to those files. Source comment detection is heuristic. Recheck
the extraction rules, especially Oniguruma helper header ranges, when
updating dependencies. Identical texts share IDs after UTF-8 decoding,
newline normalization and removal of trailing newlines.

Two pinned archives lack separate license files.

- `winapi-x86_64-pc-windows-gnu 0.4.0` references the MIT and Apache texts
  from the same upstream's `winapi 0.3.9`. Its own source header attribution
  is included separately.
- `clipboard-win 5.4.1` declares BSL-1.0. The report uses the standard
  Boost Software License text from `error-code 3.3.2/LICENSE`, which has
  no personal attribution. The clipboard crate's own author is listed.

The report labels these substitutions explicitly. No upstream license choice
or final determination of redistribution obligations is inferred.

## Reproduction check

With Python 3.12.10, Cargo 1.100.1 (3acc79c0c) and lock SHA-256
`1c9cf99b62c582f487961f685e5a618d8c299f626d81983816994a9fc2367657`,
the offline run verified 253 archives and found 170 tree entries including
eight local packages. The 162 external entries reference 312 distinct texts.
The UTF-8 report has 538,076 bytes and SHA-256
`003daf4bab0c86d2b9ea7237ce53f5d7e28ceb44a0c9bd1599b2552476bc80d7`.

The tests check notice references and text against extracted files, verify
checksum failure and simulate a download in memory. Malformed tar fixtures
use temporary directories under the specified output. The fetch transport
has not been exercised against a live server in this offline check.
