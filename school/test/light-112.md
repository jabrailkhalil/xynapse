# Xynapse Light 1.108.12 · KuMir classroom checks

[Release 1.108.12](https://github.com/jabrailkhalil/xynapse/releases/tag/light-v1.108.12) for Windows x64 and Debian 13 amd64. Tests ran on 31 December 2026. The final section lists the artifact digests.

![The KuMir tools on the Run menu of the final Windows portable build](kumir-112.png)

## What runs where

* **Ctrl+Alt+F8** invokes the bundled native compiler and highlights the first error. **Ctrl+F5** runs ordinary console programs using the bundled VM. Compilation uses a private temporary output file. A neighbouring `.kod` is left intact.
* For **Робот**, **Черепаха** and **Чертёжник**, the quick panel has its own interpreter and step history. The native compiler checks syntax first. Identical results on the fields below do not establish equivalence for arbitrary programs.
* **Ctrl+Alt+F9**, then **F9** in the separate window, runs the program in the full desktop environment. Use this route for final checks, other actors or complex programs. Choose **КуМир 2 для учителя…** for teacher mode. Save any changes to a temporary field under a permanent name.

## Exam practice

The [offline exercises](../practice/index.html) are original material for Robot paths and Turtle geometry. They follow the tasks in the FIPI 2027 demonstrations for [OGE Informatics, task 15](https://doc.fipi.ru/oge/demoversii-specifikacii-kodifikatory/2027/inf_9_2027.zip) and [EGE Informatics, task 6](https://doc.fipi.ru/ege/demoversii-specifikacii-kodifikatory/2027/inf_11_2027.zip). This work has no exam-centre approval attached. The required software at a specific site must be checked locally.

* [Practice checks](../practice/verify.cjs) ran 30 cases across templates, fields and drawings. All nine programs compiled with each bundled compiler. The archive includes nine fields, six exercises and answers.
* On Debian, an [independent run](linux-kumir.cjs) with KuMir's Robot engine compared every cell and the final position against the Light replay on the nine fields and fifteen additional cases. All 24 agreed. The original course also passed round trips for 74 field files and 1,771 populated cells. All 70 environment references in the demo course resolved.
* The classic desktop ran Robot, Turtle and Draftsman. The demo course opened its first task and loaded the associated field.

## Test environments

**Windows x64.** The final Portable archive was extracted into fresh paths containing Cyrillic text. The [feature scenario](features-ui.cjs) found a deliberate compiler error on line four and ran a two-dimensional table. The [actor scenario](actors-ui.cjs) exercised resizing, undo and redo, field import and export, walls, manual control, replay, a 20-command staircase and all three actors. Neither final scenario reported application errors. The staged build also passed a seven-language desktop run. During development, three earlier actor runs failed. The implementation and checks were revised and both the staged and final Portable runs passed.

Initial development runs used isolated profiles under an administrator account. Release checks also used standard Windows accounts. A separate isolated Windows desktop check opened the original classic and teacher executables, passed a Robot field and preserved the original source when a marked copy was required. The Windows KuMir component contains 824 files from the verified NIISI 2.1.0-rc11 installer. The Light installer itself is unsigned.

Both the ZIP and the extracted Portable tree passed integrity checks on 6,619 files and six workbench checksums. The Windows installer ran in a disposable Wine 10 standard-user profile with the current-user option. All 6,619 staged files matched by SHA-256 after installation. Each school should check its own application restrictions on a managed classroom PC.

**Windows upgrade.** A temporary standard user installed the previous release 1.108.10, saved a Cyrillic-named KuMir file in Documents, upgraded to 1.108.12, then removed the editor. The test verified all 6,619 files after the upgrade. The student file survived both operations. The full Portable archive and installer ran the seven language scenarios. The same test checked the Robot field in economy mode, local Python wheel isolation, Tk, step mode, zoom, direct opening of a single file, closing the last tab, recovery after interruption, zone-marked files and restricted workspaces.

**Clean Windows install.** A separate standard account installed the new EXE directly. The first upgrade run exposed a test timing error during the JavaScript library import. Merely seeing the destination name does not mean the Windows copy operation has released its handle. The [revised test](features-ui.cjs) waited for the editor's success message, compared every byte and ran the program. All three repeat runs passed, including one from a clean Portable ZIP. The terminal, economy mode and the archive's actor panel also passed.

**Debian 13 amd64.** The package installed twice and preserved a student file. An additional container upgraded 1.108.10 to 1.108.12 and verified the new installation. The original user file matched its SHA-256 both after upgrading and after removing Light. The installed package passed verification, the runtime checks and ten package tests. The [desktop test](linux_gui.py) ran in a [guest](linux_vm.sh) with two CPUs, 2 GiB of RAM, no external network and UID 1000. Renderer sandbox checks, interactive input, Bash, offline library installation and upgrade, console KuMir, Robot preview and full-editor handoff passed. The test inspected both the active program and the field argument and checked temporary field cleanup. Two offline guest runs passed, one using the default GTK file picker and one using the built-in picker. The GTK run logged a transient X11 BadWindow during window closure. The final assertions and guest completion marker passed.

**Automated suites.** 104 Node tests and 45 Python tests passed with no skips. Coverage includes UTF-8 with and without a marker, UTF-16LE and BE with a marker, legacy UTF-16LE, Cyrillic paths, an existing bytecode file, array operations, mixed input, diagnostics, trust checks and replay routing. See [native tests](kumir-native.test.cjs). The Debian component uses a [source build with three patches](../LINUX.md#kumir-2). Versions differ across platforms.

## Mixed console input

All 57 historical numbered KuMir examples compiled on Debian. All 46 noninteractive programs matched their stored output. The eleven programs expecting input produced different error text on closed stdin. With sample input, ten of the eleven matched. In the remaining string sort, both Windows rc11 and the Debian build consumed an empty first string after reading a number on its own line.

For input consisting of a count **on a line by itself** followed by one string per line, read the rest of the first line before starting the loop.

```text
цел n, i
лит остаток, строка
ввод n
ввод остаток
нц для i от 1 до n
  ввод строка
  вывод строка, нс
кц
```

A separate check on each VM using the adjusted sort returned Абрикос, Слива, Яблоко for both LF and CRLF after the count. Do not consume the rest of a line that also contains data. Light leaves the input stream and the student's algorithm unchanged.

## Local artifacts

| Artifact | Bytes | SHA-256 |
| --- | ---: | --- |
| Windows installer | 226,369,487 | `137f946c51f3d03f877d70845a8df4a45e67577d69f857d2a4cecf40089bc5b0` |
| Windows Portable | 302,934,847 | `ba29f8f43152b1085261d5e15d4c84fdba32777dbb312f06c230c68a5232ce9a` |
| Debian package | 180,569,010 | `185cd4acfdf69085ada74a18aa4ef797f0e841f771ea60700a295e92f7098a01` |
| Practice ZIP | 9,939 | `d3df67ac15c55de3c663687f7c94d0b45e1610d2d86b2faa1a8acbcb1fd02e60` |
