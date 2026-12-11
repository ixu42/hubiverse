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

let airports, routes, catalog, origin, selected, globe;
let visible = [];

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

function viewAirport(airport, altitude = 2.45) {
  globe?.pointOfView({ lat: airport.lat, lng: airport.lng, altitude }, reducedMotion.matches ? 0 : 850);
}

async function setupGlobe() {
  const host = byId("globe");
  try {
    const texture = new Image();
    texture.src = "assets/earth.png";
    await texture.decode();
    const map = new window.Globe(host, { animateIn: !reducedMotion.matches })
      .backgroundColor("#00000000")
      .globeImageUrl(texture.src)
      .atmosphereColor("#568dce")
      .atmosphereAltitude(0.13)
      .pointColor("color")
      .pointAltitude("altitude")
      .pointRadius("radius")
      .pointsTransitionDuration(0)
      .pointLabel((point) => element("span", `${point.code} · ${point.city || point.name}`))
      .onPointClick((point) => {
        if (point.code !== origin.code) inspect(point.code);
      })
      .arcColor("color")
      .arcAltitudeAutoScale(0.36)
      .arcsTransitionDuration(0)
      .arcDashLength(reducedMotion.matches ? 1 : 0.79)
      .arcDashGap(reducedMotion.matches ? 0 : 0.21)
      .arcDashInitialGap((arc) => arc.offset)
      .arcDashAnimateTime(reducedMotion.matches ? 0 : 3600);
    map.globeMaterial().color.set("#a1bbd9");
    map.controls().enablePan = false;
    const resize = () => {
      const { clientWidth, clientHeight } = host;
      map.width(clientWidth).height(clientHeight);
    };
    new ResizeObserver(resize).observe(host);
    resize();
    globe = map;
    byId("recenter").disabled = false;
    viewAirport(origin);
    renderGlobe();
  } catch (error) {
    console.error(error);
    byId("map-status").textContent = "The 3D globe is unavailable. You can still explore routes in the destination list.";
    byId("map-status").hidden = false;
  }
}

function renderGlobe() {
  if (!globe) return;
  const markers = [{ ...origin, color: "#ffffff", altitude: 0.028, radius: 0.32 }];
  const arcs = visible.map(({ destination, distance }, index) => {
    const color = colors[category(distance)];
    markers.push({ ...destination, color, altitude: 0.014,
      radius: destination.code === selected ? 0.39 : 0.21 });
    return { startLat: origin.lat, startLng: origin.lng, endLat: destination.lat,
      endLng: destination.lng, color, offset: reducedMotion.matches ? 0 : (index % 13) / 13 };
  });
  globe.pointsData(markers).arcsData(arcs);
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
  byId("visible-count").textContent = `${visible.length} / ${outbound.length}`;
  byId("route-count").textContent = format.format(visible.length);
  byId("longest").textContent = visible.length ? kilometers(visible.at(-1).distance) : "—";
  byId("empty").hidden = visible.length > 0;
  byId("empty").textContent = outbound.length ? "No published routes match this distance range." :
    "This airport has no published departures in the current snapshot.";

  const items = visible.map(({ destination, distance }) => {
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
  renderDetail();
  renderGlobe();
}

function selectOrigin(code, updateUrl = true) {
  origin = airports[code];
  selected = undefined;
  byId("airport").value = airportLabel(origin);
  byId("origin-code").textContent = code;
  byId("origin-city").textContent = origin.city || origin.name;
  byId("origin-name").textContent = [origin.city && origin.name, regions.of(origin.country)]
    .filter(Boolean).join(" · ");
  if (updateUrl) {
    const url = new URL(location.href);
    url.searchParams.set("airport", code);
    history.replaceState(null, "", url);
  }
  byId("status").textContent = "";
  byId("destinations").scrollTop = 0;
  renderNetwork();
  viewAirport(origin);
}

function findAirports(query) {
  const term = normalize(query);
  if (!term) return [];
  const matches = catalog.filter((airport) => airport.search.includes(term));
  return matches.sort((a, b) => {
    const rank = ({ code, city, name }) => normalize(code) === term ? 0 :
      normalize(city) === term ? 1 : normalize(name) === term ? 2 : 3;
    return rank(a) - rank(b);
  });
}

function setupControls() {
  const input = byId("airport");
  input.addEventListener("input", () => {
    const options = findAirports(input.value).slice(0, 25).map((airport) => {
      const option = document.createElement("option");
      option.value = airportLabel(airport);
      return option;
    });
    byId("suggestions").replaceChildren(...options);
  });
  byId("search-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const value = input.value.trim();
    const match = catalog.find((airport) => airportLabel(airport) === value) ?? findAirports(value)[0];
    if (match) selectOrigin(match.code);
    else byId("status").textContent = "No matching airport. Try a city, airport name or IATA code.";
  });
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
    const url = new URL(location.href);
    url.searchParams.set("airport", origin.code);
    try {
      await navigator.clipboard.writeText(url.href);
      byId("status").textContent = "Airport link copied.";
    } catch {
      byId("status").replaceChildren("Copy this link ",
        Object.assign(document.createElement("a"), { href: url.href, textContent: url.href }));
    }
  });
  for (const id of ["airport", "go", "filters", "share"]) byId(id).disabled = false;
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
  try {
    const [airportData, routeData, metadata] = await Promise.all(
      ["airports", "routes", "metadata"].map(readData),
    );
    airports = Object.fromEntries(Object.entries(airportData)
      .map(([code, airport]) => [code, { ...airport, code }]));
    routes = routeData;
    catalog = Object.values(airports).map((airport) => ({
      ...airport, search: normalize(`${airport.code} ${airport.city} ${airport.name}`),
    }));
    const requested = new URLSearchParams(location.search).get("airport")?.toUpperCase();
    const code = Object.hasOwn(airports, requested) ? requested :
      Object.hasOwn(airports, "HEL") ? "HEL" : Object.keys(routes)[0];
    showFreshness(metadata);
    selectOrigin(code, Boolean(requested));
    setupControls();
    await setupGlobe();
  } catch (error) {
    console.error(error);
    byId("status").textContent = "Flight data is unavailable. Check that the Hubiverse dataset has been built.";
  }
}

start();
