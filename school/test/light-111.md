# Xynapse Light 1.108.11 • classroom checks

These results describe local x64 builds. The Windows GUI tests used separate profiles on the host. They ran under the host account, which has administrative rights. The Linux desktop tests ran as an unprivileged student.

## Robot in the portable build

![The Robot at the top of a staircase after 20 commands](robot-staircase.png)

The [desktop scenario](actors-ui.cjs) starts from a blank document. Choosing **КуМир → Робот** inserts the declaration and opens the panel. The test changes the field dimensions, undoes and reapplies the change, paints a cell, runs the program, uses the remote control and checks that the starting field remains unchanged. It saves and reopens a field, then verifies that the robot stops at a wall. The staircase program reaches Б at (9, 1) after 20 commands. A second run with the files read directly from the demo ZIP verified the final position and the exact eight painted cells. The same session switches to Turtle and Draftsman, draws with each and checks that the controls disappear in Python.

For the local example, extract **Kumir-Robot.zip**. Open **Лестница.kum**, press **Ctrl+Alt+K**, use the folder button in the Robot panel to load **Лестница.fil**, then click **Пуск**. Drag the slider back to review the route.

* [33 selected programs](kumir_reference.md) produced the stored KuMir 2 output. Four separate Robot examples reached their targets and painted exactly the marked cells.
* [13 Robot fields](kumir-field-reference.md) retained the values of all 367 nonempty cells after import, export and import again. Text formatting can change.
* The built-in interpreter supports one actor per program. Features such as other actors, teacher grading, global declarations, file I/O, multi-dimensional tables and array parameters require the full KuMir 2 application. The external launch path was tested with a stand-in. A real KuMir 2 installation was unavailable.

## Package and editor checks

* 94 Node tests and 45 Python tests passed with zero skips. Coverage includes highlighting and snippets, field parsing, actor state isolation, replay, interpreter errors, local library imports, package updates and rollback.
* The portable ZIP and its extracted files matched the Windows staging tree. A per-user setup run under Wine as a test user matched all 5,787 staged files by SHA-256. A native Windows installation over an existing copy remains untested.
* Windows desktop automation exercised seven languages, including saving HTML without opening an external browser. A separate headless test exercised HTML. The desktop suite covered Cyrillic paths, language switching, save and reopen, last-tab behavior, clean restart, Python wheel installation, the shell, Tk drawing, diagnostics, settings and economy mode.
* Debian 13 package verification used dpkg and a file comparison with the guest image. The desktop guest used two virtual processors, 2 GiB of RAM, a read-only application directory and no network adapter. It exercised the terminal, Python input, local wheel installation, the renderer sandbox and a KuMir program. The student selected the saved program text and pasted a Robot program via the guest X11 clipboard. Light detected Robot, opened the panel and printed **Готово 123** followed by the normal completion message. The original Python file was unchanged.

The [Linux automation](linux_gui.py) now uses Ctrl+V for this replacement. Two earlier attempts to replace the entire selection using the debugger's Input.insertText call ended with a renderer exit in the emulated guest. The same package completed the native clipboard scenario. The cause of the debugger failure is unresolved.

## Economy mode

The [Windows measurement script](measure.ps1) sums private committed bytes of the editor process and its Xynapse Light children. Each run started with a new profile and software rendering. We ran a short TypeScript calculation, closed the output and waited 6.5 seconds. These four runs used the same PC and the 1.108.11 development build before the actor panel was added.

| Run | Economy | Processes | Private MiB | Start page in ms |
| --- | --- | ---: | ---: | ---: |
| 1 | Off | 11 | 1267.6 | 2583 |
| 2 | On | 9 | 980.2 | 2662 |
| 3 | On | 9 | 998.9 | 2518 |
| 4 | Off | 11 | 1268.6 | 2631 |

Mean private committed memory in this workload fell from 1268.1 to 989.6 MiB, about 22%. The metric excludes other programs and differs from physical RAM use. These four observations do not establish a startup speed improvement or a minimum hardware requirement. Economy mode defers Python and KuMir checks until save and skips the web and TypeScript language servers and Emmet.
