# TMU v25 / OTC 2026 integration

Based on TMU main at 8cd22475d65313314a99e1c96145f832c870c0a5; ports the teaching and UI changes from hupeiyu-wrk/my-pharmacy at a575870105363055d1cb0873f7a138652e95e94a.
Original production and Google test workflows, Google authorization, C-05 preview, manuals and published assessment versions remain unchanged.

## Before teaching use

Seven bundled teaching packs: AR2026, GI2026, WA2026, AN2026, CC2026, DE2026, MY2026 (76 items). Static/local practice loads these versions as before. On a configured Google site the published Sheets index remains authoritative, including inactive codes and network errors. A teacher can sign in and use 藥品教案 → 匯入 2026 教材草稿, choose one code at a time, review the imported private draft (including any existing products reused rather than overwritten), then explicitly publish it through the existing Google Sheets workflow. No cloud data is created by merging this PR. If the code already exists in cloud publication history or as a draft, review that existing record rather than assigning or overwriting the code. Review TFDA evidence, unclear classifications, and the 50 mcg discrepancy before use. See OTC-RX-review.md and README.md in this folder.

The disease-topic review bank is teacher-facing, not an approved assessment: its source is in a public repository and must not be treated as confidential exam content. The preview scoring rubric does not change existing student assessment or counseling scores. Student feedback provides citations only when included in the published teacher explanation; existing assessment publications stay immutable.

The PR runs verification without deployment; do not merge until maintainers have reviewed clinical drafts and the test results. Original main workflow still deploys on main pushes, so merge only when authorized to release.
