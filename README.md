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

Later builds run on pushes to `main`, daily at 04:17 UTC, and on manual dispatch. The bootstrap defaults require at least 40,000 routes and 2,500 connected airports. They can be changed through the ingestion CLI. For a first deployment from Actions, only a published metadata HTTP 404 qualifies as missing, and only with bootstrap explicitly enabled. Later builds require readable published metadata, reject a source date regression and reject a route-count reduction greater than 20%. The deploy job requires a successful build, so rejected ingestion leaves the current Pages deployment online.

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
