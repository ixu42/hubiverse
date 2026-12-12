# Hubiverse

*Every airport is the center of its own universe.*

Explore published nonstop airport connections on an interactive 3D Earth. Search by city, airport name or IATA code, filter by great-circle distance, and select any destination as the next departure airport. Airport links use `?airport=HEL`.

## Run locally

Requires Python 3.10+, Bash and curl. From the project root:

```sh
python3 -m unittest discover -s tests -v
python3 scripts/update_data.py --bootstrap
bash scripts/fetch_assets.sh
python3 -m http.server 8000 --directory site
```

Open <http://localhost:8000>. To validate a later local refresh against the current local snapshot, use `python3 scripts/update_data.py --previous-metadata site/data/metadata.json`.

Generated data and downloaded assets are ignored by Git. GitHub Actions assembles the deployable `site/` artifact. The browser loads the data, pinned Globe.gl bundle and Earth texture from that artifact. The destination list remains available on browsers where the globe cannot initialize.

## Deploy on GitHub Pages

1. Push this project as the root of a public GitHub repository with `main` as its default branch.
2. In **Settings → Pages**, choose **GitHub Actions** as the publishing source.
3. In **Actions → Refresh and Deploy Hubiverse**, select **Run workflow** on `main` and enable **bootstrap** for the first deployment only. Check that the **Acquire and validate live data** step succeeds, then open the deployment URL from the workflow.
4. Check airport search, both distance controls, marker selection, changing departure airport, and a shared airport URL. Compare its source date and count with the acquisition log and published metadata. Dispatch the workflow again with bootstrap off to verify the published-baseline check.

One workflow owns verification and publishing. Pull requests run offline Python tests and JavaScript syntax checks without fetching data or deploying. Pushes to `main`, daily at 04:17 UTC, and manual dispatch run these checks, acquire live data and package the verified artifact. The deploy job requires a successful build; a failed check leaves the existing site online.

Every refresh enforces absolute minimums (40,000 routes and 2,500 connected airports). Subsequent refreshes reject a source date regression, a route-count drop greater than 20%, or a connected-airport drop greater than 10%. Hub connectivity losses greater than 30% for airports previously having at least 50 outbound routes produce warnings after the first deployment with outbound counts. Thresholds are adjustable in `scripts/update_data.py --help`. Previous metadata downloads retry transient failures. Bootstrap only bypasses the previous-snapshot comparison on a genuine missing metadata 404.

The pipeline also publishes a combined `data/network.json` snapshot for future frontend migration. Current browser code still uses the original split files. Visual assets still download during production builds; vendoring, browser testing, and frontend changes are deferred pending license and browser verification. GitHub Actions are pinned to commit SHAs; Dependabot checks them monthly.

GitHub may pause scheduled runs in inactive public repositories. Check Actions and GitHub notifications to diagnose failures. The website warns when a source snapshot is over seven days old or the last successful refresh is over two days old.

## Recover a dataset

The [route archive](https://github.com/whatflieswhere/flight-routes) and [airport archive](https://github.com/whatflieswhere/airport-data) come from WhatFliesWhere. For explicit recovery, obtain a matching pair with the supported CSV schema, then validate against published metadata:

```sh
python3 scripts/update_data.py \
  --airport-csv /path/to/airports.csv --route-csv /path/to/routes.csv \
  --previous-url https://OWNER.github.io/REPO/data/metadata.json
```

For offline validation, use `--previous-metadata` with a saved copy of the published metadata. The daily workflow always uses the primary feed and leaves the existing deployment in place on failure. Archive ingestion is an explicit CLI operation.

See [ATTRIBUTION.md](ATTRIBUTION.md) for asset credits and data licensing. Application code uses the [MIT license](LICENSE).
