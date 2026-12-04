# Archi test models

Models from [Archi](https://github.com/archimatetool/archi), used as the round-trip and index
corpus for `strata-core`. Copied byte-for-byte; never edit them (the tests compare bytes).

- Source: `github.com/archimatetool/archi`, commit `ef9a6a381c6bb32b99d1cce1db703e1699e670ec`
  (master on 2026-12-03).
- Licence: MIT, Copyright (c) 2013-2026 Phillip Beauvoir, Jean-Baptiste Sarrodie, The Open Group.
  The full text is below.

| File here | Path in the Archi repo |
|---|---|
| `Archisurance.archimate` | `tests/com.archimatetool.testsupport/testdata/models/Archisurance.archimate` |
| `compatibility_test1.archimate` | `tests/com.archimatetool.editor.tests/testdata/models/compatibility_test1.archimate` |
| `compatibility_test2.archimate` | `tests/com.archimatetool.editor.tests/testdata/models/compatibility_test2.archimate` |
| `compatibility_test3.archimate` | `tests/com.archimatetool.editor.tests/testdata/models/compatibility_test3.archimate` |
| `model_zipped.archimate` | `tests/com.archimatetool.editor.tests/testdata/models/model_zipped.archimate` |
| `testCopySnapshot.archimate` | `tests/com.archimatetool.editor.tests/testdata/models/testCopySnapshot.archimate` |
| `testDeleteHandler.archimate` | `tests/com.archimatetool.editor.tests/testdata/models/testDeleteHandler.archimate` |
| `testFindReplace.archimate` | `tests/com.archimatetool.editor.tests/testdata/models/testFindReplace.archimate` |
| `testmodel1.archimate` | `tests/com.archimatetool.editor.tests/testdata/models/testmodel1.archimate` |
| `archimate.ecore` | `com.archimatetool.model/model/archimate.ecore` (the metamodel; `scripts/gen-schema` builds `crates/strata-core/src/schema/generated.rs` from it) |
| `relationships.xml` | `com.archimatetool.model/model/relationships.xml` (the allowed relationships; `scripts/gen-rules` builds `crates/strata-core/src/rules/generated.rs` from it) |
| `relationships-keys.xml` | `com.archimatetool.model/model/relationships-keys.xml` (the letters `relationships.xml` uses) |
| `viewpoints.xml` | `com.archimatetool.model/model/viewpoints.xml` (the viewpoints; `scripts/gen-viewpoints` builds `crates/strata-core/src/viewpoints/generated.rs` from it) |
| `modelimporter-test.archimate` | `tests/com.archimatetool.modelimporter.tests/testdata/test.archimate` |
| `reports-test.archimate` | `tests/com.archimatetool.reports.tests/testdata/test.archimate` |

Notes on the odd ones:

- `compatibility_test1` has version 10.0.0 (newer than Archi) and unknown elements; it uses CRLF.
- `compatibility_test2` has version 1.6.1 and a bogus namespace; strata refuses it (pre-4.0.0).
  It uses CRLF.
- `compatibility_test3` has unknown `xsi:type`s (`archimate:Bogus1`, ...).
- `model_zipped` is the archive format (a ZIP with `model.xml` and `images/`), written by Archi's
  `ArchiveManager` (`java.util.zip`: deflated entries with data descriptors, `model.xml` first);
  `crates/strata-core/tests/archive.rs` opens, edits and saves it.
- `testDeleteHandler` holds two relationships ArchiMate 3.2 does not allow (an Access from an
  Artifact to a Contract, a Specialization between different types); `strata check` reports
  them, as Archi's validator does.
- `relationships.xml` at this commit allows exactly what it allows in Archi 5.5.0 (tag
  `release_5.5.0`, the Archi installed here): the two differ only in line endings (CRLF at this
  commit, after Archi's "Normalize line endings" commit `6d236081`; LF and no final newline in
  5.5.0). `ArchimateModelUtils` did change after 5.5.0: Grouping and Location may aggregate or
  compose a junction whatever its other relationships (issue #1229). strata follows master.

`archimatetool/ArchiModels` (ArchiMetal and others) was checked and is not vendored: the
repository is archived, has no licence, and its models are ArchiMate 2.1 era.

## Licence

```
The MIT License (MIT)

Copyright (c) 2013-2026 Phillip Beauvoir, Jean-Baptiste Sarrodie, The Open Group

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
