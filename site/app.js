"use strict";

const byId = (id) => document.getElementById(id);
const format = new Intl.NumberFormat("en");
const regions = new Intl.DisplayNames(["en"], { type: "region" });
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const colors = { short: "#33d9d4", medium: "#538dff", long: "#f5ae45" };
const kilometers = (distance) => `${format.format(distance)} km`;
const normalize = (text) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();
const category = (distance) => distance < 1500 ? "short" : distance < 5000 ? "medium" : "long";
const airportLabel = (airport) => `${airport.code} — ${airport.city ? airport.city + " · " : ""}${airport.name}`;

let airports, routes, catalog, searchByCode, origin, selected, globe;
let visible = [];

// Remove marketing attribution without reloading or losing the selected airport.
function withoutTracking(value) {
  const url = new URL(value);
  for (const key of [...url.searchParams.keys()]) {
    if (/^utm_/i.test(key)) url.searchParams.delete(key);
  }
  return url;
}

function cleanCurrentUrl() {
  const url = withoutTracking(location.href);
  if (url.href !== location.href) history.replaceState(history.state, "", url);
  return url;
}

function shareAirportUrl(code) {
  const url = new URL(location.pathname, location.origin);
  url.searchParams.set("airport", code);
  return url;
}

async function readData(name) {
  const response = await fetch(`data/${name}.json`);
  if (!response.ok) throw new Error(`Could not load ${name} (HTTP ${response.status})`);
  return response.json();
}

function element(tag, value, className) {
  const node = document.createElement(tag);
  node.textContent = value;
  if (className) node.className = className;
  return node;
}

function viewAirport(airport, altitude = 2.25) {
  globe?.pointOfView({ lat: airport.lat, lng: airport.lng, altitude }, reducedMotion.matches ? 0 : 850);
}

function airportMarker(point) {
  const marker = element("span", "", "airport-marker");
  marker.style.setProperty("--marker-color", point.color);
  marker.classList.toggle("departure", point.distance == null);
  marker.classList.toggle("selected", point.code === selected);
  marker.setAttribute("aria-hidden", "true");
  point.marker = marker;
  return marker;
}

function airportTooltip(point) {
  const card = element("div", "", "airport-tooltip");
  const heading = element("div", "", "tooltip-heading");
  heading.append(element("strong", point.code), point.city || point.name);
  card.append(heading);
  if (point.city) card.append(element("small", point.name));
  if (point.distance == null) {
    card.append(element("div", "Current departure", "tooltip-action"));
  } else {
    card.append(element("div", `${kilometers(point.distance)} from ${origin.code}`, "tooltip-distance"),
      element("div", "Click to explore from here →", "tooltip-action"));
  }
  return card;
}

async function setupGlobe() {
  const host = byId("globe");
  const status = byId("map-status");
  status.textContent = "Loading Earth…";
  status.hidden = false;
  try {
    const map = new window.Globe(host, {
      animateIn: !reducedMotion.matches,
      rendererConfig: { antialias: true, alpha: true },
    })
      .backgroundColor("#00000000")
      .atmosphereColor("#609aff")
      .atmosphereAltitude(0.085)
      .globeCurvatureResolution(2)
      // Keep native globe hit testing. The projected dots never capture gestures.
      .pointColor(() => "rgba(0,0,0,0.001)")
      .pointAltitude(0.002)
      .pointRadius(0.55)
      .pointsTransitionDuration(0)
      .htmlAltitude(0.002)
      .htmlTransitionDuration(0)
      .htmlElement(airportMarker)
      .pointLabel(airportTooltip)
      .onPointHover((point, previous) => {
        previous?.marker?.classList.remove("hovered");
        point?.marker?.classList.add("hovered");
      })
      .onZoom(({ altitude }) => {
        const zoom = altitude < 0.6 ? "near" : altitude < 1.4 ? "mid" : "far";
        if (host.dataset.zoom === zoom) return;
        host.dataset.zoom = zoom;
        map.pointRadius(zoom === "near" ? 0.18 : zoom === "mid" ? 0.35 : 0.55);
      })
      .onPointClick((point) => {
        if (point.code !== origin.code) selectOrigin(point.code, true, map.pointOfView().altitude);
      })
      .arcColor("color")
      .arcStroke("stroke")
      .arcCurveResolution(96)
      .arcAltitudeAutoScale(0.32)
      .arcsTransitionDuration(0)
      .arcDashLength(reducedMotion.matches ? 1 : 0.79)
      .arcDashGap(reducedMotion.matches ? 0 : 0.21)
      .arcDashInitialGap((arc) => arc.offset)
      .arcDashAnimateTime(reducedMotion.matches ? 0 : 3600);
    const renderer = map.renderer();
    const image = new Image();
    // Use HD only if the GPU can actually display it; retain the proven SD asset.
    let loaded = false;
    if (renderer.capabilities.maxTextureSize >= 5400) {
      try {
        image.src = "assets/earth-hd.jpg";
        await image.decode();
        loaded = image.naturalWidth >= 4096 && image.naturalWidth === image.naturalHeight * 2;
      } catch { /* Optional HD asset not available. */ }
    }
    if (!loaded) {
      image.src = "assets/earth.png";
      await image.decode();
    }
    // Globe readiness can precede the asynchronous texture load. Reveal only
    // after the renderer has drawn a frame with the Earth material populated.
    const scene = map.scene();
    const afterRender = scene.onAfterRender;
    scene.onAfterRender = function (...args) {
      afterRender.apply(this, args);
      const texture = map.globeMaterial().map;
      if (!texture) return;
      scene.onAfterRender = afterRender;
      texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      texture.needsUpdate = true;
      status.hidden = true;
      host.setAttribute("aria-busy", "false");
      byId("recenter").disabled = false;
    };
    map.globeMaterial().color.set("#dbe7f3");
    map.globeImageUrl(image.src);
    map.controls().enablePan = false;
    const resize = () => {
      const { clientWidth, clientHeight } = host;
      const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
      if (renderer.getPixelRatio() !== pixelRatio) {
        renderer.setPixelRatio(pixelRatio);
        map.postProcessingComposer().setPixelRatio(pixelRatio);
      }
      map.width(clientWidth).height(clientHeight);
    };
    new ResizeObserver(resize).observe(host);
    resize();
    globe = map;
    viewAirport(origin);
    renderGlobe();
  } catch (error) {
    console.error(error);
    host.dataset.failed = "";
    host.setAttribute("aria-busy", "false");
    status.textContent = "The 3D globe is unavailable. You can still explore routes in the destination list.";
    status.hidden = false;
  }
}

function renderGlobe() {
  if (!globe) return;
  const markers = [{ ...origin, color: colors.short }];
  const arcs = visible.map(({ destination, distance }, index) => {
    const color = colors[category(distance)];
    markers.push({ ...destination, distance, color });
    return { startLat: origin.lat, startLng: origin.lng, endLat: destination.lat,
      endLng: destination.lng, color: destination.code === selected ? ["#f0fcff", color] : color,
      stroke: destination.code === selected ? 0.44 : 0.20,
      offset: reducedMotion.matches ? 0 : (index % 13) / 13 };
  });
  globe.pointsData(markers).htmlElementsData(markers).arcsData(arcs);
}

function renderDetail() {
  const match = visible.find(({ destination }) => destination.code === selected);
  const detail = byId("detail");
  detail.hidden = !match;
  if (!match) return;
  const { destination, distance } = match;
  byId("detail-title").textContent = `${destination.code} · ${destination.name}`;
  byId("detail-meta").textContent = [destination.city, regions.of(destination.country),
    kilometers(distance)].filter(Boolean).join(" · ");
}

function inspect(code) {
  selected = code;
  renderDetail();
  for (const button of byId("destinations").querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.dataset.code === code));
  }
  renderGlobe();
}

function renderNetwork() {
  const minimum = Number(byId("minimum").value);
  const maximum = Number(byId("maximum").value);
  const outbound = routes[origin.code] ?? [];
  visible = outbound.filter(([, distance]) => distance >= minimum && distance <= maximum)
    .map(([code, distance]) => ({ destination: airports[code], distance }))
    .sort((a, b) => a.distance - b.distance || a.destination.code.localeCompare(b.destination.code));
  if (!visible.some(({ destination }) => destination.code === selected)) selected = undefined;
  byId("minimum-value").value = kilometers(minimum);
  byId("maximum-value").value = kilometers(maximum);
  byId("route-count").textContent = format.format(visible.length);
  byId("longest").textContent = visible.length ? kilometers(visible.at(-1).distance) : "—";
  renderDestinations();
  renderDetail();
  renderGlobe();
}

// Search and ordering apply to the list only. The globe and metrics use the distance range.
function renderDestinations() {
  const term = normalize(byId("destination-search").value);
  const order = byId("destination-sort").value;
  const total = routes[origin.code]?.length ?? 0;
  let results = visible.filter(({ destination }) => {
    if (!term) return true;
    const { code, city, name, country } = destination;
    return [code, city, name, regions.of(country), ...(cityAliases[code] ?? [])]
      .some(field => normalize(field).includes(term));
  });
  let similar = false;
  if (shouldSuggest(term, results)) {
    const candidates = visible.map(({ destination }) => searchByCode.get(destination.code));
    const suggestions = new Set(similarAirports(term, candidates));
    results = visible.filter(({ destination }) => suggestions.has(destination));
    similar = results.length > 0;
  }
  if (order === "farthest") {
    results.sort((a, b) => b.distance - a.distance);
  } else if (order === "city") {
    const label = ({ destination }) => destination.city || destination.name;
    results.sort((a, b) => label(a).localeCompare(label(b), "en", { sensitivity: "base" }));
  }

  byId("visible-count").textContent = similar ? `${results.length} similar` : term ? `${results.length} of ${visible.length} shown` :
    `${visible.length} / ${total}`;
  byId("empty").hidden = results.length > 0;
  byId("empty").textContent = !total ? "This airport has no published departures in the current snapshot." :
    !visible.length ? "No published routes match this distance range." :
    "No matching destinations in this distance range. Try a city, country, airport name or code.";

  const items = results.map(({ destination, distance }) => {
    const item = document.createElement("li");
    const button = element("button", "", "destination");
    button.type = "button";
    button.dataset.code = destination.code;
    button.setAttribute("aria-pressed", String(destination.code === selected));
    const name = element("span", destination.city || destination.name, "destination-name");
    name.append(element("small", destination.city ? destination.name : regions.of(destination.country)));
    button.append(element("span", destination.code, `code ${category(distance)}`), name,
      element("span", kilometers(distance), "distance"));
    button.addEventListener("click", () => inspect(destination.code));
    item.append(button);
    return item;
  });
  byId("destinations").replaceChildren(...items);
  byId("destinations").scrollTop = 0;
}

const recentKey = "hubiverse.recentAirports";
let recentCodes = [];

function loadRecentAirports() {
  try {
    const saved = JSON.parse(localStorage.getItem(recentKey));
    if (Array.isArray(saved)) {
      recentCodes = [...new Set(saved)].filter(code =>
        typeof code === "string" && Object.hasOwn(airports, code)).slice(0, 5);
    }
  } catch {
    // Search also works with unavailable storage or invalid saved data.
  }
}

function rememberAirport(code) {
  recentCodes = [code, ...recentCodes.filter(item => item !== code)].slice(0, 5);
  try {
    localStorage.setItem(recentKey, JSON.stringify(recentCodes));
  } catch {
    // Keep the session history in memory.
  }
}

function selectOrigin(code, updateUrl = true, altitude) {
  origin = airports[code];
  if (updateUrl) rememberAirport(code);
  byId("airport-clear").hidden = false;
  selected = undefined;
  const input = byId("airport");
  input.value = airportLabel(origin);
  if (document.activeElement === input) input.select();
  byId("origin-code").textContent = code;
  byId("origin-city").textContent = origin.city || origin.name;
  byId("origin-name").textContent = [origin.city && origin.name, regions.of(origin.country)]
    .filter(Boolean).join(" · ");
  if (updateUrl) {
    const url = withoutTracking(location.href);
    url.searchParams.set("airport", code);
    history.replaceState(history.state, "", url);
  }
  byId("status").textContent = "";
  byId("destination-search").value = "";
  renderNetwork();
  viewAirport(origin, altitude);
}

// Key aliases by IATA so they never expand to unrelated cities with the same name.
const cityAliases = {
  MUC: ["München", "Muenchen"], VIE: ["Wien"],
  PEK: ["Peking"], PKX: ["Peking"], PRG: ["Praha"],
  FCO: ["Roma"], CIA: ["Roma"], FLR: ["Florence"],
  CPH: ["København", "Kobenhavn"], CGN: ["Koeln"],
  ZRH: ["Zuerich"], HEL: ["Helsingfors"],
  BOM: ["Bombay"], CCU: ["Calcutta"], MAA: ["Madras"],
  SGN: ["Saigon"], BKK: ["Krung Thep"], DMK: ["Krung Thep"],
};

function withinOneEdit(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length < b.length) return a.slice(i) === b.slice(i + 1);
  if (a.length > b.length) return a.slice(i + 1) === b.slice(i);
  return a.slice(i + 1) === b.slice(i + 1) ||
    (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
}

function findAirports(query) {
  const term = normalize(query);
  if (!term) return { matches: [] };
  const ranks = Array.from({ length: 8 }, () => []);
  for (const { airport, code, city, name, country, aliases } of catalog) {
    const rank = code === term ? 0 : city === term || aliases.includes(term) ? 1 :
      name === term ? 2 : city.startsWith(term) ||
      (term.length >= 3 && aliases.some(alias => alias.startsWith(term))) ? 3 :
      code.startsWith(term) ? 4 : city.includes(term) ? 5 :
      name.includes(term) ? 6 : country.includes(term) ? 7 : -1;
    if (rank >= 0) ranks[rank].push(airport);
  }
  const matches = ranks.flat().slice(0, 25);
  if (!shouldSuggest(term, matches)) return { matches };
  return { matches: similarAirports(term, catalog).slice(0, 25), similar: true };
}

// Never guess a short code or displace a direct match.
function shouldSuggest(term, matches) {
  return term.length >= 5 && matches.length === 0;
}

function similarAirports(term, candidates) {
  const cities = [], names = [];
  for (const { airport, cityTerms, nameTerms } of candidates) {
    if (cityTerms.some(word => withinOneEdit(term, word))) cities.push(airport);
    else if (nameTerms.some(word => withinOneEdit(term, word))) names.push(airport);
  }
  return cities.concat(names);
}

function searchEntry(airport) {
  const city = normalize(airport.city);
  const name = normalize(airport.name);
  const aliases = (cityAliases[airport.code] ?? []).map(normalize);
  const words = text => text.split(/[^\p{L}\p{N}]+/u).filter(word => word.length >= 4);
  return {
    airport, code: normalize(airport.code), city, name, aliases,
    country: normalize(regions.of(airport.country)),
    cityTerms: [city.split(" (")[0], ...words(city), ...aliases],
    nameTerms: words(name),
  };
}

function highlighted(text, term) {
  const fragment = document.createDocumentFragment();
  const label = text.normalize("NFC");
  const folded = normalize(label);
  let start = 0;
  let index = term ? folded.indexOf(term) : -1;
  while (index >= 0) {
    fragment.append(label.slice(start, index), element("mark", label.slice(index, index + term.length)));
    start = index + term.length;
    index = folded.indexOf(term, start);
  }
  fragment.append(label.slice(start));
  return fragment;
}

function airportOption(airport, term) {
  const { code, city, country, name } = airport;
  const count = routes[code]?.length ?? 0;
  const option = document.createElement("div");
  option.id = `airport-${code}`;
  option.setAttribute("role", "option");
  option.setAttribute("aria-selected", "false");
  const details = document.createElement("span");
  const location = document.createElement("small");
  location.append(highlighted([city, regions.of(country)].filter(Boolean).join(", "), term));
  details.append(highlighted(name, term), location);
  option.append(element("strong", code), details,
    element("small", `${format.format(count)} destination${count === 1 ? "" : "s"}`));
  option.addEventListener("click", () => selectOrigin(code));
  return option;
}

function setupAirportSearch(input) {
  const popup = byId("airport-popup");
  const list = byId("suggestions");
  const clear = byId("airport-clear");
  let matches = [];
  let active = -1;

  function close() {
    popup.hidden = true;
    active = -1;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
  }

  function show() {
    close();
    clear.hidden = !input.value;
    const term = input.value === airportLabel(origin) ? "" : normalize(input.value);
    const result = term ? findAirports(term) : { matches: recentCodes.map(code => airports[code]) };
    matches = result.matches;
    if (!term && !matches.length) return;
    const heading = byId("airport-heading");
    heading.textContent = !term ? "Recent airports" : result.similar ? "Similar matches" : "";
    heading.hidden = !heading.textContent || !matches.length;
    list.setAttribute("aria-label", heading.hidden ? "Departure airports" : heading.textContent);
    byId("airport-hints").hidden = !matches.length;
    list.replaceChildren(...matches.map(airport => airportOption(airport, term)));
    byId("airport-empty").hidden = matches.length > 0;
    popup.hidden = false;
    list.scrollTop = 0;
    input.setAttribute("aria-expanded", "true");
  }

  clear.addEventListener("click", () => {
    input.value = "";
    input.focus();
    show();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey || event.isComposing ||
        event.target.isContentEditable || event.target.matches("input, textarea, select")) return;
    event.preventDefault();
    input.focus();
    input.select();
  });

  // Only select the committed airport. Preserve unfinished searches and caret edits.
  let firstClick = false;
  input.addEventListener("pointerdown", () => {
    firstClick = document.activeElement !== input;
  });
  input.addEventListener("focus", () => {
    if (input.value === airportLabel(origin)) input.select();
    show();
  });
  input.addEventListener("click", () => {
    // Some browsers place the caret after focus, on pointer release.
    if (firstClick && input.selectionStart === input.selectionEnd &&
        input.value === airportLabel(origin)) input.select();
    if (popup.hidden) show();
    firstClick = false;
  });
  input.addEventListener("input", show);
  input.addEventListener("blur", close);
  input.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (event.key === "Escape") {
      input.value = airportLabel(origin);
      clear.hidden = false;
      input.select();
      return close();
    }
    if (event.key === "Tab" && !event.shiftKey && active >= 0) {
      selectOrigin(matches[active].code);
      return close(); // Let the browser move focus normally.
    }
    if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
    event.preventDefault();
    if (popup.hidden) show();
    if (popup.hidden || !matches.length) return;
    list.children[active]?.setAttribute("aria-selected", "false");
    const last = matches.length - 1;
    active = event.key === "ArrowDown" ? (active === last ? 0 : active + 1) :
      (active <= 0 ? last : active - 1);
    const option = list.children[active];
    option.setAttribute("aria-selected", "true");
    input.setAttribute("aria-activedescendant", option.id);
    option.scrollIntoView({ block: "nearest" });
  });

  // Keep focus through click, while leaving touch gestures free to scroll.
  popup.addEventListener("mousedown", (event) => event.preventDefault());
  popup.addEventListener("click", close);
  document.addEventListener("pointerdown", (event) => {
    if (event.target !== input && !popup.contains(event.target)) close();
  });
  byId("search-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const value = input.value.trim();
    const match = matches[active] ?? (value === airportLabel(origin) ? origin : findAirports(value).matches[0]);
    if (match) {
      close();
      selectOrigin(match.code);
    } else {
      input.focus();
      show();
    }
  });
}

function setupControls() {
  const input = byId("airport");
  setupAirportSearch(input);
  const search = byId("destination-search");
  search.addEventListener("input", renderDestinations);
  search.addEventListener("keydown", event => {
    if (event.key === "Escape" && !event.isComposing) {
      event.preventDefault();
      search.value = "";
      renderDestinations();
    }
  });
  byId("destination-sort").addEventListener("change", renderDestinations);
  for (const id of ["minimum", "maximum"]) {
    byId(id).addEventListener("input", () => {
      const minimum = byId("minimum");
      const maximum = byId("maximum");
      if (Number(minimum.value) > Number(maximum.value)) {
        if (id === "minimum") maximum.value = minimum.value;
        else minimum.value = maximum.value;
      }
      renderNetwork();
    });
  }
  byId("close-detail").addEventListener("click", () => {
    const button = byId("destinations").querySelector(`[data-code="${selected}"]`);
    inspect(undefined);
    button?.focus();
  });
  byId("depart").addEventListener("click", () => {
    selectOrigin(selected);
    input.focus();
  });
  byId("recenter").addEventListener("click", () => viewAirport(origin));
  byId("share").addEventListener("click", async () => {
    const url = shareAirportUrl(origin.code);
    try {
      await navigator.clipboard.writeText(url.href);
      byId("status").textContent = "Airport link copied.";
    } catch {
      byId("status").replaceChildren("Copy this link ",
        Object.assign(document.createElement("a"), { href: url.href, textContent: url.href }));
    }
  });
  for (const id of ["airport", "go", "filters", "share", "destination-search", "destination-sort"]) byId(id).disabled = false;
}

function showFreshness(metadata) {
  const snapshot = new Date(`${metadata.sourceAsOf}T00:00:00Z`);
  const refresh = new Date(metadata.fetchedAt);
  const display = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" });
  const timestamp = new Intl.DateTimeFormat("en", {
    dateStyle: "medium", timeStyle: "short", timeZone: "UTC",
  });
  byId("snapshot").dateTime = metadata.sourceAsOf;
  byId("snapshot").textContent = display.format(snapshot);
  byId("refresh").dateTime = metadata.fetchedAt;
  byId("refresh").textContent = `${timestamp.format(refresh)} UTC`;
  const update = () => {
    const now = Date.now();
    const day = 86400000;
    const warnings = [];
    if (now - snapshot > 7 * day) warnings.push("Source snapshot is over 7 days old.");
    if (now - refresh > 2 * day) warnings.push("Data refresh is overdue.");
    byId("freshness-warning").textContent = warnings.join(" ");
    byId("freshness-warning").hidden = warnings.length === 0;
  };
  update();
  setInterval(update, 60000);
}

async function start() {
  cleanCurrentUrl();
  try {
    const [airportData, routeData, metadata] = await Promise.all(
      ["airports", "routes", "metadata"].map(readData),
    );
    airports = Object.fromEntries(Object.entries(airportData)
      .map(([code, airport]) => [code, { ...airport, code }]));
    routes = routeData;
    loadRecentAirports();
    // Stable ordering within each search rank favors the busiest hubs.
    const outboundCount = airport => routes[airport.code]?.length ?? 0;
    catalog = Object.values(airports).sort((a, b) => outboundCount(b) - outboundCount(a)).map(searchEntry);
    searchByCode = new Map(catalog.map(entry => [entry.airport.code, entry]));
    const requested = new URLSearchParams(location.search).get("airport")?.toUpperCase();
    const code = Object.hasOwn(airports, requested) ? requested :
      Object.hasOwn(airports, "HEL") ? "HEL" : Object.keys(routes)[0];
    showFreshness(metadata);
    byId("network-summary").textContent = `${format.format(metadata.connectedAirportCount)} airports · ${format.format(metadata.routeCount)} routes`;
    byId("network-summary").hidden = false;
    selectOrigin(code, Boolean(requested));
    setupControls();
    await setupGlobe();
  } catch (error) {
    console.error(error);
    byId("status").textContent = "Flight data is unavailable. Check that the Hubiverse dataset has been built.";
  }
}

start();
