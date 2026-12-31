"""Support the classroom shell in the isolated Windows Python distribution."""
import os
import sys


def _shell_paths():
    # Only the on-demand command prompt sets this variable. Never evaluate
    # .pth files from a student's project or their installed wheels.
    libraries = os.environ.get("XY_LIGHT_SHELL_PACKAGES")
    if not libraries or not os.path.isabs(libraries) or "-I" in sys.orig_argv[1:]:
        return
    sys.path.append(libraries)
    if "-P" in sys.orig_argv[1:]:
        return
    if sys.argv and sys.argv[0] not in ("", "-", "-c", "-m"):
        sys.path.insert(0, os.path.dirname(os.path.abspath(sys.argv[0])))
    else:
        sys.path.insert(0, "")


_shell_paths()
