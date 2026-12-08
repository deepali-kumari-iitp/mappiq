
export type PlaceSource = "mapbox" | "openstreetmap";

export interface MapPlace {
  id: string;
  name: string;
  longitude: number;
  latitude: number;
  category: string;
  address?: string;
  source: PlaceSource;
}

export interface PlaceBounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

interface MapboxFeature {
  geometry?: {
    type?: string;
    coordinates?: [number, number];
  };
  properties?: {
    name?: string;
    name_preferred?: string;
    mapbox_id?: string;
    full_address?: string;
    place_formatted?: string;
    poi_category?: string[];
    poi_category_ids?: string[];
    coordinates?: {
      longitude?: number;
      latitude?: number;
    };
  };
}

interface MapboxResponse {
  features?: MapboxFeature[];
}

interface OSMElement {
  type: "node" | "way" | "relation";
  id: number;
  lat?: number;
  lon?: number;
  center?: {
    lat: number;
    lon: number;
  };
  tags?: Record<string, string>;
}

interface OSMResponse {
  elements?: OSMElement[];
}

const OVERPASS_URLS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];

const MAPBOX_CATEGORIES = [
  "food_and_drink",
  "gas_station",
];

// --------------------------------------------------
// CACHE AND REQUEST CONTROL
// --------------------------------------------------

const CACHE_DURATION = 60_000;
const OVERPASS_COOLDOWN = 60_000;
const REQUEST_TIMEOUT = 20_000;

const placesCache = new Map<
  string,
  { places: MapPlace[]; expiresAt: number }
>();

const inFlightRequests = new Map<string, Promise<MapPlace[]>>();

let overpassBlockedUntil = 0;
let preferredOverpassIndex = 0;

function getBoundsCacheKey(bounds: PlaceBounds): string {
  return [
    bounds.west,
    bounds.south,
    bounds.east,
    bounds.north,
  ]
    .map((value) => value.toFixed(3))
    .join(":");
}

function getCachedPlaces(key: string): MapPlace[] | null {
  const cached = placesCache.get(key);

  if (!cached) return null;

  if (Date.now() > cached.expiresAt) {
    placesCache.delete(key);
    return null;
  }

  return cached.places;
}

function savePlacesToCache(key: string, places: MapPlace[]) {
  placesCache.set(key, {
    places,
    expiresAt: Date.now() + CACHE_DURATION,
  });

  // Keep the cache bounded.
  if (placesCache.size > 50) {
    const oldestKey = placesCache.keys().next().value;

    if (oldestKey) {
      placesCache.delete(oldestKey);
    }
  }
}

// --------------------------------------------------
// VALIDATION
// --------------------------------------------------

function isValidCoordinate(
  longitude: number | undefined,
  latitude: number | undefined
): boolean {
  return (
    typeof longitude === "number" &&
    typeof latitude === "number" &&
    Number.isFinite(longitude) &&
    Number.isFinite(latitude) &&
    longitude >= -180 &&
    longitude <= 180 &&
    latitude >= -90 &&
    latitude <= 90
  );
}

// --------------------------------------------------
// MAPBOX PLACES
// --------------------------------------------------

async function fetchMapboxCategory(
  category: string,
  bounds: PlaceBounds,
  token: string
): Promise<MapPlace[]> {
  const params = new URLSearchParams({
    access_token: token,
    language: "en",
    country: "IN",
    limit: "25",
    bbox: [
      bounds.west,
      bounds.south,
      bounds.east,
      bounds.north,
    ].join(","),
  });

  const url =
    `https://api.mapbox.com/search/searchbox/v1/category/` +
    `${encodeURIComponent(category)}?${params.toString()}`;

  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(
      `Mapbox category ${category}: HTTP ${response.status}`
    );
  }

  const data: MapboxResponse = await response.json();

  return (data.features ?? [])
    .map((feature): MapPlace | null => {
      const properties = feature.properties ?? {};

      const longitude =
        feature.geometry?.coordinates?.[0] ??
        properties.coordinates?.longitude;

      const latitude =
        feature.geometry?.coordinates?.[1] ??
        properties.coordinates?.latitude;

      if (
        typeof longitude !== "number" ||
        typeof latitude !== "number" ||
        !isValidCoordinate(longitude, latitude)
      ) {
        return null;
      }

      const name =
        properties.name_preferred ||
        properties.name;

      if (!name?.trim()) {
        return null;
      }

      return {
        id:
          `mapbox-${properties.mapbox_id || `${longitude}-${latitude}`}`,
        name: name.trim(),
        longitude,
        latitude,
        category:
          properties.poi_category?.[0] ||
          properties.poi_category_ids?.[0] ||
          category,
        address:
          properties.full_address ||
          properties.place_formatted ||
          "",
        source: "mapbox",
      };
    })
    .filter((place): place is MapPlace => place !== null);
}

// --------------------------------------------------
// OPENSTREETMAP HELPERS
// --------------------------------------------------

function getOSMCategory(tags: Record<string, string>): string {
  return (
    tags.amenity ||
    tags.shop ||
    tags.tourism ||
    tags.healthcare ||
    tags.leisure ||
    tags.office ||
    tags.craft ||
    tags.historic ||
    tags.building ||
    "place"
  );
}

function getOSMAddress(tags: Record<string, string>): string {
  return [
    tags["addr:housenumber"],
    tags["addr:street"],
    tags["addr:suburb"],
    tags["addr:city"],
  ]
    .filter(Boolean)
    .join(", ");
}

function buildOverpassQuery(bounds: PlaceBounds): string {
  const { south, west, north, east } = bounds;

  return `
    [out:json][timeout:15];
    (
      nwr["name"]["amenity"](${south},${west},${north},${east});
      nwr["name"]["shop"](${south},${west},${north},${east});
      nwr["name"]["tourism"](${south},${west},${north},${east});
      nwr["name"]["healthcare"](${south},${west},${north},${east});
      nwr["name"]["leisure"](${south},${west},${north},${east});
      nwr["name"]["office"](${south},${west},${north},${east});
      nwr["name"]["craft"](${south},${west},${north},${east});
      nwr["name"]["historic"](${south},${west},${north},${east});
    );
    out center tags 100;
  `;
}

function parseOSMPlaces(data: OSMResponse): MapPlace[] {
  return (data.elements ?? [])
    .map((element): MapPlace | null => {
      const tags = element.tags ?? {};

      const longitude =
        element.lon ?? element.center?.lon;

      const latitude =
        element.lat ?? element.center?.lat;

      const name =
        tags["name:en"] ||
        tags.name ||
        tags.brand ||
        tags.operator;

      if (
        !name?.trim() ||
        typeof longitude !== "number" ||
        typeof latitude !== "number" ||
        !isValidCoordinate(longitude, latitude)
      ) {
        return null;
      }

      return {
        id: `osm-${element.type}-${element.id}`,
        name: name.trim(),
        longitude,
        latitude,
        category: getOSMCategory(tags),
        address: getOSMAddress(tags),
        source: "openstreetmap",
      };
    })
    .filter((place): place is MapPlace => place !== null);
}

// --------------------------------------------------
// OPENSTREETMAP REQUEST
// --------------------------------------------------

async function fetchOverpassEndpoint(
  endpoint: string,
  query: string
): Promise<MapPlace[]> {
  const controller = new AbortController();

  const timeoutId = window.setTimeout(() => {
    controller.abort();
  }, REQUEST_TIMEOUT);

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ data: query }),
      signal: controller.signal,
    });

    if (response.status === 429) {
      overpassBlockedUntil = Date.now() + OVERPASS_COOLDOWN;

      throw new Error(
        "Overpass rate limit reached. Requests paused temporarily."
      );
    }

    if (
  response.status === 502 ||
  response.status === 503 ||
  response.status === 504
) {
  overpassBlockedUntil = Date.now() + OVERPASS_COOLDOWN;

  throw new Error(
    `Overpass server temporarily unavailable: HTTP ${response.status}`
  );
}

    if (!response.ok) {
      throw new Error(
        `OpenStreetMap returned HTTP ${response.status}`
      );
    }

    const data: OSMResponse = await response.json();

    preferredOverpassIndex = OVERPASS_URLS.indexOf(endpoint);

    return parseOSMPlaces(data);
  } finally {
    window.clearTimeout(timeoutId);
  }
}

async function fetchOpenStreetMapPlaces(
  bounds: PlaceBounds
): Promise<MapPlace[]> {
  if (Date.now() < overpassBlockedUntil) {
    console.info(
      "OpenStreetMap requests paused because of rate limiting."
    );
    return [];
  }

  const query = buildOverpassQuery(bounds);

  const firstIndex = preferredOverpassIndex;
  const firstEndpoint = OVERPASS_URLS[firstIndex];

  try {
    return await fetchOverpassEndpoint(firstEndpoint, query);
  } catch (firstError) {
    console.warn(
      "Primary OpenStreetMap endpoint failed:",
      firstError
    );

    // Do not hit another endpoint after a rate limit response.
    if (Date.now() < overpassBlockedUntil) {
      return [];
    }

    const fallbackIndex = (firstIndex + 1) % OVERPASS_URLS.length;
    const fallbackEndpoint = OVERPASS_URLS[fallbackIndex];

    try {
      return await fetchOverpassEndpoint(
        fallbackEndpoint,
        query
      );
    } catch (fallbackError) {
      console.warn(
        "Fallback OpenStreetMap endpoint failed:",
        fallbackError
      );

      return [];
    }
  }
}

// --------------------------------------------------
// REMOVE DUPLICATES
// --------------------------------------------------

function removeDuplicatePlaces(
  places: MapPlace[]
): MapPlace[] {
  const uniquePlaces = new Map<string, MapPlace>();

  for (const place of places) {
    const key = [
      place.name.toLowerCase().trim(),
      place.longitude.toFixed(5),
      place.latitude.toFixed(5),
    ].join("-");

    const existing = uniquePlaces.get(key);

    if (
      !existing ||
      (existing.source === "openstreetmap" &&
        place.source === "mapbox")
    ) {
      uniquePlaces.set(key, place);
    }
  }

  return Array.from(uniquePlaces.values());
}

// --------------------------------------------------
// MAIN PUBLIC FUNCTION
// --------------------------------------------------

export async function fetchPlacesInBounds(
  bounds: PlaceBounds,
  mapboxToken: string
): Promise<MapPlace[]> {
  const { west, south, east, north } = bounds;

  if (
    !Number.isFinite(west) ||
    !Number.isFinite(south) ||
    !Number.isFinite(east) ||
    !Number.isFinite(north) ||
    west >= east ||
    south >= north
  ) {
    throw new Error("Invalid map boundaries.");
  }

  // Avoid huge requests when zoomed out.
  if (east - west > 0.3 || north - south > 0.3) {
    return [];
  }

  const cacheKey = getBoundsCacheKey(bounds);

  const cached = getCachedPlaces(cacheKey);

  if (cached) {
    return cached;
  }

  // Reuse an already-running request for the same area.
  const existingRequest = inFlightRequests.get(cacheKey);

  if (existingRequest) {
    return existingRequest;
  }

  const request = (async (): Promise<MapPlace[]> => {
    const requests: Promise<MapPlace[]>[] = [
      fetchOpenStreetMapPlaces(bounds),
    ];

    if (mapboxToken) {
      requests.push(
        ...MAPBOX_CATEGORIES.map((category) =>
          fetchMapboxCategory(category, bounds, mapboxToken)
        )
      );
    }

    const results = await Promise.allSettled(requests);

    const places: MapPlace[] = [];

    results.forEach((result, index) => {
      if (result.status === "fulfilled") {
        places.push(...result.value);
      } else {
        console.warn(
          `Place source ${index + 1} failed:`,
          result.reason
        );
      }
    });

    const uniquePlaces = removeDuplicatePlaces(places);

    // Cache successful results, including empty results,
    // to avoid repeatedly hitting unavailable services.
    savePlacesToCache(cacheKey, uniquePlaces);

    return uniquePlaces;
  })();

  inFlightRequests.set(cacheKey, request);

  try {
    return await request;
  } finally {
    inFlightRequests.delete(cacheKey);
  }
}
