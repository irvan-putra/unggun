#!/usr/bin/env python3
"""Tests for ci/check-coverage.py.

The gate decides whether every other check is enough, so it is tested before the
build runs in CI: a gate that silently passes is worse than no gate.
"""

import os
import subprocess
import sys
import tempfile
import unittest

GATE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "check-coverage.py")

COUNTERS = ("INSTRUCTION", "BRANCH", "LINE", "COMPLEXITY", "METHOD", "CLASS")


def covered(value):
    return {name: (0, value) for name in COUNTERS}


def short(name, missed, covered_count):
    counters = covered(covered_count)
    counters[name] = (missed, covered_count)
    return counters


def report_xml(classes):
    lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<report name="unggun">']
    packages = {}
    for class_name, counters in classes.items():
        package = class_name.rsplit("/", 1)[0] if "/" in class_name else ""
        packages.setdefault(package, []).append((class_name, counters))
    for package, entries in packages.items():
        lines.append('  <package name="%s">' % package)
        for class_name, counters in entries:
            lines.append('    <class name="%s" sourcefilename="X.kt">' % class_name)
            for name in COUNTERS:
                missed, hit = counters.get(name, (0, 0))
                lines.append(
                    '      <counter type="%s" missed="%d" covered="%d"/>'
                    % (name, missed, hit)
                )
            lines.append("    </class>")
        lines.append("  </package>")
    for name in COUNTERS:
        missed = sum(c.get(name, (0, 0))[0] for c in classes.values())
        hit = sum(c.get(name, (0, 0))[1] for c in classes.values())
        lines.append(
            '  <counter type="%s" missed="%d" covered="%d"/>' % (name, missed, hit)
        )
    lines.append("</report>")
    return "\n".join(lines) + "\n"


def run(tmp, report_text):
    path = os.path.join(tmp, "coverageReport.xml")
    if report_text is not None:
        with open(path, "w", encoding="utf-8") as handle:
            handle.write(report_text)
    return subprocess.run(
        [sys.executable, GATE, "--report", path], capture_output=True, text=True
    )


class GateTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = self.tmp.name
        self.addCleanup(self.tmp.cleanup)

    def test_every_class_at_100_passes(self):
        result = run(self.root, report_xml({"com/vanipy/unggun/VersionCompare": covered(30)}))
        self.assertEqual(0, result.returncode, result.stdout + result.stderr)
        self.assertIn("PASSED", result.stdout)

    def test_one_short_counter_fails_and_names_class_and_counter(self):
        result = run(
            self.root,
            report_xml({"com/vanipy/unggun/VersionCompare": short("BRANCH", 2, 8)}),
        )
        self.assertEqual(1, result.returncode, result.stdout + result.stderr)
        self.assertIn("branch", result.stdout)
        self.assertIn("8 of 10", result.stdout)
        self.assertIn("com/vanipy/unggun/VersionCompare", result.stdout)
        self.assertIn("FAILED", result.stdout)

    def test_every_counter_is_gated(self):
        for counter in COUNTERS:
            with self.subTest(counter=counter):
                with tempfile.TemporaryDirectory() as tmp:
                    result = run(
                        tmp, report_xml({"com/vanipy/unggun/X": short(counter, 1, 9)})
                    )
                    self.assertEqual(1, result.returncode, result.stdout + result.stderr)
                    self.assertIn(counter.lower(), result.stdout)

    def test_missing_report_fails_closed(self):
        result = run(self.root, None)
        self.assertEqual(2, result.returncode, result.stdout + result.stderr)
        self.assertIn("no report at", result.stderr)
        self.assertIn("failed gate, not a pass", result.stderr)

    def test_empty_report_fails(self):
        result = run(self.root, report_xml({}))
        self.assertEqual(1, result.returncode, result.stdout + result.stderr)
        self.assertIn("holds no classes", result.stderr)


if __name__ == "__main__":
    unittest.main()
