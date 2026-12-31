# KuMir classroom runtime • reference check

**33 of 33 selected programs matched the stored output** on Windows x64 with CPython 3.12.10. Each comparison preserves spaces, line breaks and the final newline, with text files read in universal newline mode.

The fixtures are examples for chapter 8 of the grade 10 textbook by K. Yu. Polyakov and E. A. Eremin, distributed in the [KuMir 2 source tree](https://github.com/a-a-maly/kumir2/tree/8cb7757cb1e4231920dcd3640054e17fda8a2047/testing/prg/kumir_prog). We compared a fixed selection of deterministic, standalone examples with no interactive input against the corresponding [reference outputs](https://github.com/a-a-maly/kumir2/tree/8cb7757cb1e4231920dcd3640054e17fda8a2047/testing/prg/new_standards/kumir_prog). The reference revision is [`8cb7757cb1e4`](https://github.com/a-a-maly/kumir2/commit/8cb7757cb1e4231920dcd3640054e17fda8a2047). Example 17 illustrates why the stored output matters. Its source sets the count to 2 even though the comment describes 5 iterations.

## Reproduce

Use a local checkout of the referenced revision, or extract the [source archive](https://github.com/a-a-maly/kumir2/archive/8cb7757cb1e4231920dcd3640054e17fda8a2047.zip) outside the Light project. No KuMir build or installation is required. Run the following Python code from the Xynapse repository root, setting `reference` to the extracted source directory. The list contains all 33 file stems. The script reads each `.kum` as data, invokes the classroom parser and interpreter in memory, then compares its output with `.kum.out`.

```python
import contextlib
import io
from pathlib import Path
import runpy

reference = Path("path/to/kumir2")
samples = reference / "testing" / "prg"
runtime = runpy.run_path("school/extension/kumir_runner.py")
cases = """
1-empty 2-2+2 3-a+b 4-a+b 5-div-mod 6-format
11-switch 13-loopN 14-while 16-for 17-downto 18-prime
19-proc-err 20-proc-bin 21-swap 22-func-sumdig 23-func-prime
25-rec-hanoi 26-rec-bin 27-rec-sumdig 28-rec-nod 29-rec-fact
30-arr-empty 31-arr-kvad 35-arr-search 36-arr-search 38-arr-rev
39-arr-shift 40-arr-select 41-arr-bsort 42-arr-msort 44-arr-binsearch 45-str-ab
""".split()

for stem in cases:
    source = samples / "kumir_prog" / (stem + ".kum")
    answer = samples / "new_standards" / "kumir_prog" / (stem + ".kum.out")
    program = runtime["Parser"](source.read_text(encoding="utf-8-sig")).program()
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        runtime["Interpreter"]().execute(program)
    expected = answer.read_text(encoding="utf-8")
    if out.getvalue() != expected:
        raise AssertionError((stem, out.getvalue(), expected))
print(len(cases), "matches")
```

## Robot field checks

We separately checked four [KuMir 2 practical exercises](https://github.com/a-a-maly/kumir2/tree/8cb7757cb1e4231920dcd3640054e17fda8a2047/courses/practicum) by passing the upstream `.fil` text through `parseField` from `school/extension/kumir_field.js`. Each run used the visible student portion of the matching `.kum` before the first `|@hidden` line. The teacher-only assessment section is outside this runtime. In all four runs the robot ended on the cell labelled Б, with all and only the marked cells painted.

| Program in Texts | Starting field in Fields | Actions | Final cell (x, y) |
| --- | --- | ---: | --- |
| if_example.kum | 6_0_0.fil | 3 | (0, 1) |
| if_example.kum | 6_0_1.fil | 3 | (0, 1) |
| rep_example.kum | repeat_example.fil | 12 | (6, 0) |
| alg_example.kum | alg_example.fil | 9 | (0, 0) |

The field uses zero-based coordinates measured from the top left. A wall on either side blocks a move. The [upstream wall masks](https://github.com/a-a-maly/kumir2/blob/8cb7757cb1e4231920dcd3640054e17fda8a2047/src/actors/robot/cfield.h) are 1 (left), 2 (right), 4 (bottom) and 8 (top). Drawing coordinates instead have positive y upwards. [Turtle](https://github.com/a-a-maly/kumir2/blob/8cb7757cb1e4231920dcd3640054e17fda8a2047/src/actors/turtle/turtlemodule.cpp) starts facing up with the tail lifted. [Draftsman](https://github.com/a-a-maly/kumir2/blob/8cb7757cb1e4231920dcd3640054e17fda8a2047/userdocs/ActorDraw.xml) starts at the origin with the pen lifted. To see ink from the first move, explicitly lower the tail or pen.

## Local actor protocol

The extension starts `python -I -B -X utf8 -u school/extension/kumir_runner.py FILE.kum --actors DIR`. The host supplies `DIR/input.json` with an `actor` of `robot`, `turtle` or `draftsman` and an optional normalized robot `field`. When the directive is omitted the selected actor is used. A conflicting directive produces a diagnostic. At completion, including handled program errors, the interpreter atomically replaces `DIR/result.json`. The file contains the final state, the trace, any diagnostic, and a truncation flag. Action history is capped at 20,000 events. The final pose and field still reflect all completed instructions. The robot grid is limited to 100 by 100 cells. The call depth limit is 40.

## Scope

These examples cover arithmetic, formatting, selection, loops, one-dimensional arrays, search, sorting, character replacement, local procedures, scalar parameters, return values and recursion. This result applies only to these exercises. It gives no compatibility percentage across the entire language. Interactive input and random output are excluded from this comparison. We used the stored answers without running the native KuMir virtual machine or its graphical interface.

The Light runtime is an independent teaching subset. It supports one of Robot, Turtle or Draftsman at a time. Other actors, teacher assessment routines, file I/O, global declarations, array parameters and multidimensional tables require a separate installation of KuMir 2. The official project provides [downloads](https://www.niisi.ru/kumir/dl.htm) and [source code](https://git.niisi.ru/kumir/kumir2). The examples, interpreter binaries and upstream source code are outside the Light package.

Run `python -B -m unittest discover -s school/test -p 'kumir*_test.py'` for syntax checks, input, limits, all three actors and lesson launcher tests. Set `XY_TEST_PYTHON` to the bundled interpreter to test that executable. Run `node --test school/test/kumir.test.cjs` for application selection, cancellation and launch arguments with a mocked process.
