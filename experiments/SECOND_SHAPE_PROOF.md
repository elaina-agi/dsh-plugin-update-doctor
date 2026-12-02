# Second package shape: owned HTML bundle

`dsh-owned-html-shape-proof` is an unpublished, private, **owned synthetic root package**, not Union Search and not a second third-party package. Its two archives are built in memory from the fixture declared in [the runner](./second-shape-proof.mjs). Only the root's two exact version metadata URLs and two exact archive URLs are served by the experiment's injected `RegistryStager` fetcher. No registry is replaced and no root archive is uploaded. The `UnionGenerationStager` uses its ordinary network fetcher for real public npm dependency metadata, SHA-512 integrity, archives and inventory checks. pnpm uses the real npm registry, with scripts disabled and cache/store in the owned fixture.

| Surface | Old `1.0.0` | New `1.1.0` |
|---|---|---|
| Host ESM main | `host/entry.js` | `dist/backend/runtime.mjs` |
| Root export | Direct path | Conditional `types`, `import`, `default` (the default is deliberately a different module) |
| Subpath export | None | Conditional `./format/*`, exercised by a package self-import |
| Declarative Host patch | `bundle.yml` | `config/releases/host.yml` |
| Command | None | `owned-html-shape` → `tools/html-shape.cjs` |
| Direct npm dependencies | `cheerio@1.0.0`, `turndown@7.2.0`, `@joplin/turndown-plugin-gfm@1.0.62` | Same HTML stack, with `turndown@^7.2.0` and new `escape-html@1.0.3` |

## Reproduce on the Windows Desktop installation

From the repository root in a DSH shell with the installation-provided runtime variables, run [the launcher](./run-second-shape-proof.ps1) with a new report path:

```powershell
./experiments/run-second-shape-proof.ps1 -Output ./experiments/second-shape-proof-result-local.json
```

The launcher starts the installed Electron in Node mode and uses the installation's provided Node and pnpm. It awaits and disposes its own child process; only on deadline can it terminate that process tree. Cleanup verifies that the root is an exact direct temp child with an owned name, matching marker and no reparse-point flag. It then removes that directory and prints `OWNED_FIXTURE_CLEANED=true` only after confirming the path is gone. The evidence JSON is the only intentionally retained run output.

## Observed result

The [retained Host report](./second-shape/host-result.json) is from stock Windows DSH `0.2.2-rc.5`, Electron `44.7.0` / embedded Node `24.21.0`; launcher exit code `0`. `1.0.0` was active at `host/entry.js`; its Loader namespace and live effect remained unchanged during staging. Read-only inspection returned `download-required` (exactly one archive); staging fetched `escape-html@1.0.3`, 1,917 compressed bytes, and verified 26 exact public dependency archives (including both `entities` versions in the graph) and 2,119 dependency files. The staged copy retained `turndown@7.2.0` under the new compatible range. The recovery archive reopened under a distinct token.

The official PluginManager reported `applied` for both removal and target installation. The old `apply` effect disposed and one new Host row was active. Installed inventory verified **2,129 files**. The production verifier and an independent identity check matched the Loader's actual namespace to `g/6e810e5239da49c8b1da6e0e49c1e1d2/dist/backend/runtime.mjs`, and that entry's SHA-256 matched the owned `1.1.0` source entry. The namespace returned `Owned HTML proof`, `~~old~~ [link](https://example.org/proof)`, and `new:&lt;tag&gt; &amp; &quot;quoted&quot;`. The bin target printed `owned HTML sample bin 1.1.0`. Package roots, dependencies, stage archives and inventory digests are preserved in the report; the report's SHA-256 is `d18a9e4f82371c03249285f51d8fd958f525351c638e04333e281604ce386e8c`.

Host disposal completed, the launcher printed `OWNED_FIXTURE_CLEANED=true`, and a separate check confirmed the recorded PID was absent and the temporary profile root no longer existed. Scratch reports were also removed.

## Scope and limits

- This checks the installed structural-selection predicate, read-only pair inspection, production generation stage/reopen and installed-archive verification, official PluginManager removal/installation, and the actual Loader namespace in a stock DSH Host. The module's live binding proves `apply` ran (and that the old effect was disposed); the new code converts local HTML via Cheerio, Turndown and GFM, escapes content with the newly added public package, and imports its own conditional wildcard subpath. All four dependency entries resolve inside the new generation's physical `node_modules`.
- The baseline is an official **local archive** installation, not a registry-origin install. The runner invokes the production stagers and PluginManager directly; it does not claim to verify Doctor's full scan/ticket/commit UI or registry-origin eligibility. The staged `previous` recovery archive is reopened and verified but is not installed in this experiment. No restart, GUI rendering, browser, user session or published-root provenance is measured.
- Bin manifest routing, installed bytes and direct execution with Node are verified. pnpm's generated command shim is not executed. Conditional types routing is inspected, not exercised by a TypeScript compiler. The synthetic Host-only fixture omits presentation resources (icon, locale and detail page) because it is not a distributable user bundle.
- No user profile, live service, current GUI or application installation file is changed. The owned Host disables the web listener, telemetry, model providers and agents; the functional check uses an in-memory HTML fixture. Public dependency transitive ranges may resolve to different versions in a future run; the report records the actual exact identities and digests from this run.
