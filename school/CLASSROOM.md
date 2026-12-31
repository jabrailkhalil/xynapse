# Teaching Python with Xynapse Light

Comparison of Light 1.108.8 on Windows x64 with [Thonny](https://github.com/thonny/thonny). The Thonny observations come from its documentation and source. The Light observations come from the bundled runtime and [local checks](VALIDATION.md).

## A classroom example

```python
total = 0
for n in range(1, 4):
    total += n
print(total)
```

The ordinary run prints `6`. To explain the loop, press **F6** to pause before the first statement. Press **F7** to display values. Step until the second addition has finished. The highlighted line shows what executes next. The class can see `n = 2` and `total = 3` together without extra print statements. Select **Продолжить до конца** to print the result. Variables are read from the current frame and large values are shortened.

## What Light includes

| Classroom need | In Light 1.108.8 |
| --- | --- |
| Follow a loop or function | Use **Запустить по шагам** with optional inline values. Stepping covers lines in the saved file. [Thonny](https://thonny.org/) also visualizes individual expressions and provides a separate [variables table](https://github.com/thonny/thonny/blob/master/thonny/plugins/variables.py). |
| Draw with Python | Run [turtle graphics](https://docs.python.org/3.14/library/turtle.html) with the bundled Windows Tk runtime or the Debian package dependencies. |
| Try an expression | **Консоль Python** opens a separate interactive session. Restart it to clear variables. Each regular run starts with a fresh process. |
| Work without internet access | Bring compatible wheels and their dependencies on a USB drive. Install from **Установить библиотеку…** using the current user's profile. |

## Keep the first screen simple

Keep language selection, the ordinary Run action and its current Ctrl+F5 shortcut. Thonny uses the same shortcut for [debugging](https://github.com/thonny/thonny/blob/master/thonny/plugins/debugger.py). Changing it here would break the existing classroom workflow. Open any additional views only on request.

Before a school rollout, try the [installation options](README.md#for-school-it) on a managed PC with two student accounts, as suggested by the different [classroom deployment scenarios](https://github.com/thonny/thonny/wiki/DeploymentOptions). Verify offline startup, independent histories, the school’s actual Python imports and a C++ run from a student account. A teacher can use Ctrl+wheel to enlarge the entire projected window and the plus button to emphasize only the source code.
