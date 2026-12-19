"""CI installs requirements.txt (+ requirements-seat.txt via requirements-dev.txt); Modal builds from
base_image.pip_install(...) and seat_image.pip_install(...). Keep each pair identical."""
from __future__ import annotations

import ast
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SEAT_ONLY = {"google-adk", "litellm"}


def _image_requirements(var: str) -> set[str]:
    """String args of the .pip_install(...) call(s) in the `var = ...` assignment in modal_app.py."""
    tree = ast.parse((ROOT / "modal_app.py").read_text())
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id == var for t in node.targets):
            found: set[str] = set()
            calls = 0
            for sub in ast.walk(node.value):
                if isinstance(sub, ast.Call) and isinstance(sub.func, ast.Attribute) and sub.func.attr == "pip_install":
                    calls += 1
                    found |= {a.value for a in sub.args if isinstance(a, ast.Constant) and isinstance(a.value, str)}
            if calls:
                return found
    raise AssertionError(f"no .pip_install(...) call found in the {var} assignment in modal_app.py")


def _requirements_file(name: str) -> set[str]:
    lines = (ROOT / name).read_text().splitlines()
    return {line.strip() for line in lines if line.strip() and not line.lstrip().startswith("#")}


def _names(reqs: set[str]) -> set[str]:
    out = set()
    for r in reqs:
        for i, ch in enumerate(r):
            if ch in "=<>~![ ":
                out.add(r[:i])
                break
        else:
            out.add(r)
    return out


def test_requirements_txt_matches_modal_image():
    assert _requirements_file("requirements.txt") == _image_requirements("base_image")


def test_requirements_seat_txt_matches_seat_image():
    assert _requirements_file("requirements-seat.txt") == _image_requirements("seat_image")


def test_shared_image_does_not_carry_seat_deps():
    assert not (_names(_image_requirements("base_image")) & SEAT_ONLY)
    assert not (_names(_requirements_file("requirements.txt")) & SEAT_ONLY)
