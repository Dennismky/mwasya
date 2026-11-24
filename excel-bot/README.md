# Excel Bot

A small Python tool that builds, checks and summarises Excel workbooks (`.xlsx`).
It is built a little at a time by a scheduled coding bot that works 10 hours a day in
five 2-hour shifts with 30-minute breaks (8am to 8pm Kenya time).

## Use it

```bash
pip install -r requirements.txt
python -m excelbot summary path/to/file.xlsx      # sheets, sizes, formulas, empty cells
python -m excelbot new-tracker out.xlsx            # a blank load tracker with formulas
```

## Run the tests

```bash
python -m pytest -q
```

## How the bot works

- `ROADMAP.md` is the to-do list. Each shift the bot takes the first unticked item, builds it
  with tests, ticks it and pushes.
- `BOT_LOG.md` records what each shift did.
- If the roadmap is finished, the bot adds new useful items to it before building one.
