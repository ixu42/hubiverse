# Hubiverse

*Every airport is the center of its own universe.*

**[Open Hubiverse](https://ixu42.github.io/hubiverse/)**

Choose a departure airport to see its published nonstop routes on a 3D globe. Hover over a destination to see the distance, then click its marker to explore the next airport at the same zoom level.

[![Hubiverse showing nonstop routes from Helsinki, distance sliders and the nearest destinations](docs/hubiverse.jpg)](https://ixu42.github.io/hubiverse/)

## Explore the network

- **Find a departure.** Search by IATA code, airport name, city or country. Exact codes come first. The browser remembers up to five recent airports locally.
- **Try another spelling.** Both search fields ignore case and accents and recognize selected alternative names such as München and Wien. If a query of at least five characters has no direct match, Hubiverse checks for a single typo, including swapped letters. Try `Shangai`.
- **Trace a route.** Drag to rotate and scroll or pinch to zoom. Select a row in **Destinations** to highlight the route and inspect the airport without changing departure. Choose **Explore from this airport** to continue from there.
- **Narrow the range.** The distance sliders update the globe, route totals and list together. Filtering destinations or sorting by nearest, farthest or city A–Z changes only the list.
- **Share a starting point.** Use **Copy airport link** to share the departure airport without your filters or zoom settings.

Routes include current, upcoming and seasonal services. Check availability separately for your travel dates. Arcs show geographic connections rather than aircraft tracks.

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| `/` | Focus departure search and select its text when outside a form control. |
| `↑` / `↓` | Navigate departure suggestions. |
| `Enter` | Choose the highlighted departure or the first search result. |
| `Tab` | Accept a highlighted departure and move focus forward. With no highlight, move focus only. |
| `Esc` | Restore the current departure or clear the destination filter, depending on focus. |

## How it works

The site uses HTML, CSS and vanilla JavaScript. [Globe.gl](https://github.com/vasturiano/globe.gl) renders Earth and the flight network with WebGL. If WebGL is unavailable, the destination list still works.

Python converts matching airport and route snapshots into static JSON. The browser searches those files locally. GitHub Actions builds and publishes the contents of `site/` to GitHub Pages.

## Run locally

From the repository root, use Python 3.10+, Bash and curl. The first two commands download the dataset, Globe.gl and Earth imagery. Git ignores these generated and downloaded files.

```sh
python3 scripts/update_data.py --bootstrap
bash scripts/fetch_assets.sh
python3 -m http.server 8000 --directory site
```

Open [localhost:8000](http://localhost:8000). Press `Ctrl+C` to stop the server. On later visits, only the server command is needed.

To refresh the local dataset while checking it against the previous snapshot, run:

```sh
python3 scripts/update_data.py --previous-metadata site/data/metadata.json
```

## Testing

Run the data tests with Python and check JavaScript syntax with Node.js.

```sh
python3 -m unittest discover -s tests -v
node --check site/app.js
```

The browser tests cover airport search, keyboard and pointer input, destination filters and sorting, globe loading, tooltips and marker navigation. Build the local data and assets first. The tests serve the files through Playwright, so a separate HTTP server is unnecessary.

With Node.js 22 and npm, install the test tools in a temporary directory and run both suites in the same shell.

```sh
test_dir=$(mktemp -d)
npm install --prefix "$test_dir" playwright@1.51.1
"$test_dir/node_modules/.bin/playwright" install chromium webkit
NODE_PATH="$test_dir/node_modules" node --test tests/autocomplete.cjs tests/globe.cjs
```

The globe tests require WebGL in WebKit. The [verification workflow](.github/workflows/verify.yml) runs the Python tests, checks JavaScript syntax, fetches data and assets, and uploads a preview build. Run the browser tests locally.

## Deploy on GitHub Pages

1. Push the project to the root of a public GitHub repository with `main` as its default branch.
2. In **Settings → Pages**, choose **GitHub Actions** as the publishing source.
3. In **Actions → Refresh and Deploy Hubiverse**, run the workflow on `main` with **bootstrap** enabled for the first deployment only. Check that **Acquire and validate live data** succeeds and open the deployment URL.
4. Test airport search, both distance controls, marker navigation and a shared airport link. Compare the source date and route count with the acquisition log and published metadata. Run the workflow again with **bootstrap** disabled to verify the published baseline.

The [deployment workflow](.github/workflows/deploy.yml) runs on pushes to `main`, daily at 04:17 UTC and on manual dispatch. The existing site stays online if validation fails.

- **First deployment.** Only an HTTP 404 for published metadata qualifies as a missing baseline, and only with bootstrap enabled. The defaults require at least 40,000 routes and 2,500 connected airports. The ingestion CLI accepts `--min-routes` and `--min-airports` overrides.
- **Later deployments.** Published metadata must be readable. Validation rejects older source dates and route-count decreases greater than 20%.
- **Freshness.** The footer warns when the source snapshot is over seven days old or the last successful refresh is over two days old. Check Actions and GitHub notifications if scheduled runs stop.

## Recover a dataset

Obtain matching CSV snapshots from the WhatFliesWhere [airport archive](https://github.com/whatflieswhere/airport-data) and [route archive](https://github.com/whatflieswhere/flight-routes). Check the column names against [the ingestion script](scripts/update_data.py). Replace `OWNER` and `REPO` with the published site's owner and repository.

```sh
python3 scripts/update_data.py \
  --airport-csv /path/to/airports.csv --route-csv /path/to/routes.csv \
  --previous-url https://OWNER.github.io/REPO/data/metadata.json
```

For offline validation, replace `--previous-url` and its URL with `--previous-metadata /path/to/metadata.json` using a saved copy of the published metadata. This writes a local dataset. Scheduled deployments always fetch the primary feed.

## Data sources and license

Flight data comes from [WhatFliesWhere](https://whatflieswhere.com/data) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Earth imagery comes from NASA Blue Marble. See [Attribution](ATTRIBUTION.md) for source credits, transformations and asset licenses. Application code is available under the [MIT license](LICENSE).
