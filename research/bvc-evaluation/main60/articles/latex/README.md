# BVC paper sources

[Paper index](../README.md) · [PDFs](./output/pdf) · [Figures](./figures) · [Bibliography](./references.bib)

The three manuscripts use the same primary matrix of 240 runs. This directory contains their LaTeX source, 18 vector figures, [derived metrics](./derived/derived_metrics.json) and [LaTeX macros](./derived/metrics.tex).

## Typeset an existing paper

Run LuaLaTeX and Biber from this directory. The [preamble](./preamble.tex) references fonts under `C:/Windows/Fonts/`. Adjust the font paths on other systems.

```powershell
$paper = "01_adaptive_budget_bvc"
lualatex "$paper.tex"
biber $paper
lualatex "$paper.tex"
lualatex "$paper.tex"
```

## Recalculate the figures

The [full build](./build_latex_articles.py) invokes the [analysis script](./generate_analysis_assets.py), creates the figures, typesets the three papers and checks references, layout and Unicode. It writes the resulting documents to `output/pdf/`.

The full build requires the original evaluation data described in the [supplement inventory](./SUPPLEMENT_README.md). This checkout includes the derived results only. The original build used the following input paths relative to this directory.

- `../../results/main60-primary-v1/evaluated.jsonl` and `analysis.json`
- `../../results/main60-stochasticity-audit-v1/evaluated.jsonl`
- `../../results/main60-vibe-v1/evaluated.jsonl`
- `../../results/robustness-analysis-v1.json`
- `../../data/selection_summary.json`
