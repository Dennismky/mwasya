import argparse
import sys

from .summary import format_summary, summarise


def main(argv=None):
    p = argparse.ArgumentParser(prog="excelbot", description="Build, check and summarise Excel workbooks.")
    sub = p.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("summary", help="describe each sheet of a workbook")
    s.add_argument("path")
    a = p.parse_args(argv)
    if a.cmd == "summary":
        print(format_summary(summarise(a.path)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
