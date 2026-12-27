# Release checks · Light 1.108.1

The installer and ZIP were exercised on Windows 10 x64 build 19045. The test process ran in an administrator session with a temporary home, an isolated profile, a Windows-only PATH and loopback proxy settings. Chromium was switched offline during editor tests. This exercises the offline path without asserting that every process on the computer was disconnected.

| Test | Setup | Portable |
| --- | --- | --- |
| Distribution integrity | 8,924 files matched | 8,924 files matched |
| First launch from an empty profile | 9 passed | 9 passed |
| Full desktop scenario | 25 passed | 25 passed |
| Restricted workspace | 4 passed | Unchecked on this package |
| Current-user silent install and uninstall | Passed | N/A |

[Recorded checks and viewport measurements](test/results.json)

The packaged files total 892,267,168 bytes before profile creation or setup metadata. The ZIP starts with an empty `data` folder. Both packages matched all six workbench integrity checks. After uninstall the Windows registration and test program folder were gone and the lesson under Documents had the original SHA-256 digest.

The clean-profile run used no hand-written configuration or welcome-page suppression. It verified the initial tab, sidebar, creation dialog, play button and Cyrillic terminal output. The longer run used a trusted disposable workspace, a separate test profile and no student files. It exercised keyboard access, two window sizes, theme changes, file editing, resume, collision handling, diagnostics, formatting, input and stopping a running program.

All 18 examples ran against the staged files. The 15 terminal examples produced the expected output. Playwright opened the three local HTML documents and the guide in offline Chromium. The operating system's default browser association was not tested. Seven automated runner test groups also passed. The test suite checks filename handling, UTF-8 input, Python tracebacks, local imports, SQLite parsing, C++ compilation and terminal cleanup.

The release is unsigned. School-managed accounts, application control policies, antivirus products, older hardware, and machine-wide installation require local validation. Only the current-user setup flow was tested.

## Reproduce

After staging, use a local Playwright installation with Chromium. The release checks used Playwright 1.56.1. Run each desktop scenario separately with no other Light process open. The tests generate disposable files in `tmp` and use isolated local debugging endpoints.

```powershell
$code = "$PWD\tmp\light\XynapseLight.exe"
$pw = (Resolve-Path .\node_modules\playwright).Path
node school/test/lessons.cjs $code $pw

$env:XY_TEST_PYTHON = "$PWD\tmp\light\resources\app\school\python\python.exe"
$env:XY_TEST_CPP = "$PWD\tmp\light\resources\app\school\cpp\bin\g++.exe"
$env:ELECTRON_RUN_AS_NODE = '1'
try {
    & $code --test "$PWD\school\test\runner.test.cjs" | Out-String
} finally {
    Remove-Item Env:ELECTRON_RUN_AS_NODE
}

.\school\test\desktop.ps1 -Code $code -Playwright $pw -UseSystemGraphics -Factory -NoFolder -TryExample
.\school\test\desktop.ps1 -Code $code -Playwright $pw -UseSystemGraphics
.\school\test\desktop.ps1 -Code $code -Playwright $pw -UseSystemGraphics -Restricted
```

For distribution tests, set `$code` to the freshly installed or extracted executable. Portable runs use an isolated copy and require an empty `data` folder in the source extraction. Compare the delivered files to the clean staging tree with `python -B school/test/verify.py PATH`. Add `--portable` to check a ZIP extraction.
