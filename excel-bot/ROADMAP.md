# Roadmap

The bot works top to bottom. One item per shift; keep each change small and tested.

- [x] Project skeleton: `summary` command, tests
- [ ] `new-tracker` command: a load tracker workbook with RPM, profit and fee formulas
- [ ] `summary --json` output option
- [ ] `find-errors`: list cells showing #REF!, #DIV/0!, #NAME?, #VALUE! (from cached values)
- [ ] `csv-to-xlsx`: convert a CSV to a formatted workbook (bold header, column widths, freeze panes)
- [ ] `xlsx-to-csv`: export one sheet to CSV
- [ ] `merge`: combine the same sheet from several workbooks into one
- [ ] `dedupe`: remove duplicate rows by chosen columns
- [ ] `budget` template: monthly budget workbook in KSh with totals and a chart
- [ ] `invoice` template: invoice workbook from a small JSON file
- [ ] `formulas`: list every formula with its cell address
- [ ] `compare`: show cell differences between two workbooks
- [ ] Simple web page (`web/index.html`) explaining each command
- [ ] Package it: `pyproject.toml` with an `excelbot` console script
