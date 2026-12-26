# Assistant third-party notices for the Windows x64 preview

[generate.py](generate.py) creates **Assistant-ThirdParty.txt** for the
extension's `licenses/` directory. It records the actual JavaScript inputs
and shipped native dependencies separately from the IDE's Code OSS,
Chromium, Continue, Xynapse, BVC and Rust notices. The inventory includes
both source declarations and accompanying notices. It is partial and does
not establish distribution rights for every asset.

## Build and verify

Use the repository root, Python 3.11+ and the local Node toolchain
(tested with Python 3.12 and Node 22.21.1 on Windows x64). The extension,
its linked workspace packages and GUI must already be built with the
matching dependency installations and lockfiles. In
`plugins/continue-main/extensions/vscode` retain the original
`out/extension.js`, `src/.buildTimestamp.ts` and `build/meta.json`
alongside the preflight VSIX. Keep raw esbuild metadata local because it
can contain absolute paths.

```powershell
$generator = 'research/bvc-evaluation/pairwise/release/notices/generate.py'
$work = 'tmp/bvc-lab/notices'
$name = 'xynapse-assistant-1.1.4-bvc.0.2.0-rc.2-win32-x64.vsix'
$preflight = "tmp/bvc-lab/preflight/$name"
python -B $generator --vsix $preflight --work $work --fetch
if ($LASTEXITCODE) { throw 'Attribution build failed' }
Get-FileHash -Algorithm SHA256 -LiteralPath "$work/Assistant-ThirdParty.txt"
```

Only `--fetch` allows the generator to download missing notice sources.
It uses HTTPS GET with a host allowlist and checks the pinned digest or
npm integrity before reading a cached or downloaded file. The reference
build uses 98 cached files totalling about 402 MiB. No model weights are
downloaded. An existing cache with modified bytes fails the check. Remove
or move only the affected cache item before an explicit refetch.

The Node subprocess rebuilds the two graphs in memory under an isolated
environment. It uses the installed build tools and the project's trusted
Vite configuration. No package installation, lifecycle command, IDE,
provider or model is started. The Node process limits filesystem writes
to the scratch directory. Node permissions do not sandbox its native
esbuild child.

Copy the generated UTF-8 bytes unchanged into the staged VSIX at
`extension/licenses/Assistant-ThirdParty.txt`. A later package may include
other notices. Preserve the verified binaries and bundles. Use the actual
final VSIX path in this check.

```powershell
$final = "tmp/bvc-lab/final/$name"
python -B $generator --vsix $final --work $work --verify-embedded
if ($LASTEXITCODE) { throw 'Final VSIX differs from the notice inputs' }
```

After a successful graph capture, add `--reuse-graphs` to skip both Node
builds when only packaging has changed. This mode trusts the local
`extension-inputs.json` and `gui-inputs.json` from that build. It still
compares the recorded extension output with the VSIX, checks the captured
source paths and compares the captured GUI hashes. Use a fresh
capture after any source, toolchain or dependency change. The default
run requires a populated cache and performs no network downloads.

Review `evidence.json` in the scratch directory. It contains per-file hashes,
relative input paths, npm identities, sources, verified archive hashes,
PE section hashes, text identifiers and outstanding gaps. The notice file
omits the enclosing VSIX hash so that it can verify its own inclusion. An
unchanged file from a previous successful run can remain after an error.
Package only after a zero exit status. Keep the report, cache, generated
text and graph captures outside version control.

## Verification method

- [graphs.mjs](graphs.mjs) reproduces the extension's minified esbuild
  configuration without the hook that changes the build timestamp. Require
  the complete set of contributing paths to match the original metafile.
  Check original input sizes and the actual VSIX JavaScript against the
  original output file. Require the independent in-memory JavaScript digest
  to match as well. Both builds resolve the shared core and config-yaml
  paths explicitly. Without this, symlink resolution can change TypeScript
  class-field semantics. A matching digest does not establish provenance
  of the original dependencies.
- For Vite, rebuild with the checked-in config, disabled environment files
  and `write: false`. Match every emitted file byte for byte against the
  VSIX. Use modules with rendered content plus CSS inputs. Include Tailwind
  and Vite as generators of CSS and loader code.
- Resolve packages at their installed locations, including nested versions
  and the vendored Transformers.js module. Compare actual manifests to
  the corresponding npm lock records. Hash contributing sources and collect
  the original package texts. Deduplicate identical texts after newline
  normalization. Some packages put the complete grant in their README.
  For Apache-2.0 declarations without a full text, also include the
  repository's copy of the Apache license.
- Recheck 20 npm packages against the archives pinned by lockfile integrity.
  They include React and React DOM, native modules, worker scripts and the
  packages with missing grants. Other packages are linked to the local
  installation and its lockfile without a second archive comparison.
- [pins.py](pins.py) supplies SHA-256 pins for upstream grants, published
  binary archives, grammar sources and model cards. Both SQLite copies
  and the actual ripgrep executable match the corresponding release
  archives. The Microsoft wrapper and the ripgrep program have separate
  notices. LanceDB and the ONNX binaries match the pinned npm archives.
  For DirectML and DXC the x64 PE sections match the NuGet copies, including
  the code and data sections. The whole files differ. The accompanying
  Microsoft terms are retained. The checks do not verify digital signatures.
- The 35 WASM grammar files match `tree-sitter-wasms@0.1.12`. Its published
  build inputs identify 34 grammar packages, including TypeScript and TSX
  from one source. The upstream lock supplies npm integrity or commit IDs.
  Three commit archives have additional SHA-256 pins. The grammar binaries
  were not rebuilt from those sources.
- The MiniLM weights match the SHA-256 in the pinned
  [Xenova file metadata](https://huggingface.co/api/models/Xenova/all-MiniLM-L6-v2/revision/751bff37182d3f1213fa05d7196b954e230abad9?blobs=true).
  The generator rechecks that digest against the packaged weights and
  confirms both model cards' Apache-2.0 declarations. Several companion
  files differ from that revision, including the tokenizer JSON.

## Reference run and limitations

The preflight VSIX had SHA-256
`86c2957e3ec9ab40201f25de18e5d9cebd9201529810cad7d8ac83c261a2b4e8`.
The generated text contained 1,521,882 bytes with SHA-256
`4b99fe2bb1c00e3ea7e3e4a39cbbf7f1ae75d5590ed518e3c72da91c4e689605`.

| Evidence                                       | Count |
| ---------------------------------------------- | ----: |
| Extension input paths                          | 5,780 |
| Webview input paths                            | 2,367 |
| Verified files inside the VSIX                 |   273 |
| npm installation paths                         |   756 |
| Distinct npm name and version pairs            |   642 |
| Entries including upstream and reference texts |   705 |
| Distinct normalized texts                      |   407 |

Nine entries have a declaration with no original package-specific grant
located. Seven declare MIT, one declares ISC, and one declares BSD without
specifying the variant.

| Declaration              | Missing original notices                                                                                                                                                              |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MIT                      | `adf-to-md@1.2.1`, `dbinfoz@0.14.0`, `monaco-vscode-textmate-theme-converter@0.1.7`, `node-html-markdown@1.3.0`, `seti-file-icons@0.0.8`, `svg-builder@2.0.0`, `tree-sitter-ql@1.0.0` |
| ISC                      | `boolbase@1.0.0`                                                                                                                                                                      |
| BSD, variant unspecified | `jinja-js@0.1.8`                                                                                                                                                                      |

SPDX example texts for MIT and ISC are labeled as references. Their
sample names and placeholders cannot establish missing copyright lines.
The exact revision of Seti UI icons is uncertain. The included reference
license is identified as v1.11.0. Pinned upstream notices were found for
21 of the 48 distinct TextMate definitions. Both distributed copies of
each file were checked. Remaining TextMate definitions, logos, query
files, third-party code inside prebundled libraries and statically linked
components require further attribution review before claiming complete
coverage.

## Assistant 1.1.4 source review

On 2026-12-20 the nine npm archives listed above matched their registry
integrity records. Each archived `package.json` matched the manifest at a
specific Git revision. [supplement.py](supplement.py) repeats the manifest
checks and compares four source archives from later commits. The component
index in `Assistant-ThirdParty.txt` records the URLs, SHA-256 digests of
the manifests and archives, and the original source notice digests. Text
IDs refer to the normalized copy. Git archives are read in memory. The
checker never executes their contents.

* [boolbase 1.0.0](https://github.com/fb55/boolbase/blob/be0bcd8a4e917a0a5895e95b523fbbed05a64871/LICENSE)
  has the same `index.js` at the commit that added the ISC license.
  The [maintainer's explanation](https://github.com/fb55/boolbase/issues/3#issuecomment-719655921)
  links the repository license to the published package.
* [Monaco converter 0.1.7](https://github.com/Nishkalkashyap/monaco-vscode-textmate-theme-converter/blob/60cce3fceb2f7a424461b51c6521fc754edf5c83/LICENSE)
  has 20 files in npm. All 20 match the commit that added the MIT license.
  The npm gitHead precedes the [0.1.7 version bump](https://github.com/Nishkalkashyap/monaco-vscode-textmate-theme-converter/commit/f486f37ff045e028576b4566b55a0ede84ef964f).
* [Jinja's later BSD-2-Clause text](https://github.com/sstur/jinja-js/blob/c1e4785071da85e2f349a56b4d042f30ea3d0322/license.txt)
  accompanies the same 0.1.8 manifest with changes to `lib/jinja.js`.
  [The maintainer discusses the original BSD declaration](https://github.com/sstur/jinja-js/issues/11#issuecomment-159486063).
* [The QL project's later MIT text](https://github.com/tree-sitter/tree-sitter-ql/blob/76ee7b9d9b096ca288f67ad0486ea762f9c941b1/LICENSE)
  accompanies 0.22.5. Its grammar differs from the 1.0.0 npm source.
  The Jinja and QL texts are historical references. Applicability to the
  exact shipped code remains unresolved.

Five entries retain their MIT declarations and source metadata without a
verified package-specific grant. These are `adf-to-md`, `dbinfoz`,
`node-html-markdown`, `seti-file-icons` and `svg-builder`. The unmerged
[node-html-markdown proposal](https://github.com/crosstype/node-html-markdown/pull/83)
and third-party benchmark files were excluded. Package authors remain
identified as metadata, without assigning copyright ownership.

For 1.1.4 the initial cache needs nine additional Git manifests and four
source archives. Use the existing `--fetch` option to populate missing
entries. Both normal generation and `--verify-embedded` apply the checks.
Versions 1.1.2 and 1.1.3 retain their prior inventories.
