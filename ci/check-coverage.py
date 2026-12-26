#!/usr/bin/env python3
"""Fail unless every counter of every class in the JaCoCo report is at 100.

The report is the one Gradle's `:app:coverageReport` task writes from
`:app:testDebugUnitTest`, and it holds every class the app ships except the ones
Android generates for it (R, BuildConfig, the manifest class), which the build
keeps out of the measured set rather than the gate.

Every counter JaCoCo reports is gated: instructions (its closest thing to
statements), branches, lines, complexity, methods and classes. A counter with
nothing to cover (a class with no branches) is not a failure.

Exit codes: 0 every figure at 100, 1 a figure is short, 2 no usable report.
"""

import argparse
import os
import sys
import xml.etree.ElementTree as ET

COUNTERS = ("INSTRUCTION", "BRANCH", "LINE", "COMPLEXITY", "METHOD", "CLASS")

DEFAULT_REPORT = os.path.join("native", "app", "build", "reports", "jacoco",
                              "coverageReport", "coverageReport.xml")


def parse_report(path):
    root = ET.parse(path).getroot()
    classes = {}
    for package in root.findall("package"):
        for cls in package.findall("class"):
            classes[cls.get("name")] = {
                counter.get("type"): (
                    int(counter.get("missed")),
                    int(counter.get("covered")),
                )
                for counter in cls.findall("counter")
            }
    totals = {
        counter.get("type"): (int(counter.get("missed")), int(counter.get("covered")))
        for counter in root.findall("counter")
    }
    return classes, totals


def figure(counters):
    total = {}
    for counters_of_class in counters:
        for name, (missed, covered) in counters_of_class.items():
            before = total.get(name, (0, 0))
            total[name] = (before[0] + missed, before[1] + covered)
    return total


def percent(covered, total):
    if total == 0:
        return "   -  "
    return "%6.2f%%" % (100.0 * covered / total)


def print_figure(title, totals):
    print(title)
    for name in COUNTERS:
        missed, covered = totals.get(name, (0, 0))
        total = missed + covered
        print(
            "  %-11s %9d/%-9d %s"
            % (name.lower(), covered, total, percent(covered, total))
        )
    print()


def gate(report_path, max_short):
    if not os.path.exists(report_path):
        print("coverage gate: no report at %s" % report_path, file=sys.stderr)
        print(
            "coverage gate: the unit tests did not run, so nothing was measured. "
            "A missing report is a failed gate, not a pass.",
            file=sys.stderr,
        )
        return 2

    classes, totals = parse_report(report_path)
    if not classes:
        print("coverage gate: %s holds no classes" % report_path, file=sys.stderr)
        print(
            "coverage gate: an empty report is a failed gate, not a pass.",
            file=sys.stderr,
        )
        return 1

    short = []
    for class_name in sorted(classes):
        for name in COUNTERS:
            missed, covered = classes[class_name].get(name, (0, 0))
            if missed:
                short.append((class_name, name, covered, missed + covered))

    print("coverage gate: every class at 100 on every counter\n")
    print_figure("measured classes (%d)" % len(classes), totals)

    if not short:
        print("coverage gate: PASSED - every class is at 100 on every counter")
        return 0

    print(
        "short: %d figure%s across %d class%s"
        % (
            len(short),
            "" if len(short) == 1 else "s",
            len({s[0] for s in short}),
            "" if len({s[0] for s in short}) == 1 else "es",
        )
    )
    for class_name, name, covered, total in short[:max_short]:
        print("  %-11s %d of %d   %s" % (name.lower(), covered, total, class_name))
    if len(short) > max_short:
        print("  ... and %d more" % (len(short) - max_short))
    print()
    print(
        "coverage gate: FAILED - %d figure%s short; every one of them has to reach "
        "100 before this gate is green" % (len(short), "" if len(short) == 1 else "s")
    )
    return 1


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument(
        "--report",
        default=DEFAULT_REPORT,
        help="path to the JaCoCo XML report (default: %s)" % DEFAULT_REPORT,
    )
    parser.add_argument(
        "--max-short",
        type=int,
        default=60,
        help="how many short figures to list (default: 60)",
    )
    args = parser.parse_args(argv)
    return gate(args.report, args.max_short)


if __name__ == "__main__":
    sys.exit(main())
