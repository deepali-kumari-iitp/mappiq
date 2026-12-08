
import { useCallback, useEffect, useRef, useState } from "react";
import mapboxgl from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";

import {
  SearchBoxCore,
  SessionToken,
} from "@mapbox/search-js-core";
import type { SearchBoxSuggestion } from "@mapbox/search-js-core";

import {
  fetchPlacesInBounds,
  type MapPlace,
} from "./services/places";

const MAPBOX_TOKEN = import.meta.env.VITE_MAPBOX_ACCESS_TOKEN;

type Coordinates = [number, number];
type SearchField = "start" | "destination";

interface RouteIncident {
  type?: string;
  description?: string;
  impact?: string;
  closed?: boolean;
  affected_road_names?: string[];
}

interface Route {
  distance: number;
  duration: number;
  duration_typical?: number;
  geometry: {
    type: "LineString";
    coordinates: Coordinates[];
  };
  legs?: {
    annotation?: {
      congestion?: string[];
    };
    incidents?: RouteIncident[];
  }[];
}

interface RouteResponse {
  code: string;
  message?: string;
  routes?: Route[];
}

interface SavedPlace {
  id: string;
  name: string;
  category: string;
  coordinates: Coordinates;
}

interface WeatherData {
  temperature: number;
  apparentTemperature: number;
  humidity: number;
  windSpeed: number;
  precipitation: number;
  weatherCode: number;
}

const SAVED_PLACES_KEY = "mappiq-saved-places";

const WEATHER_CODES: Record<number, string> = {
  0: "Clear sky",
  1: "Mainly clear",
  2: "Partly cloudy",
  3: "Overcast",
  45: "Fog",
  48: "Rime fog",
  51: "Light drizzle",
  53: "Drizzle",
  55: "Heavy drizzle",
  61: "Light rain",
  63: "Rain",
  65: "Heavy rain",
  71: "Light snow",
  73: "Snow",
  75: "Heavy snow",
  80: "Rain showers",
  81: "Moderate showers",
  82: "Heavy showers",
  95: "Thunderstorm",
  96: "Thunderstorm with hail",
  99: "Severe thunderstorm",
};

function formatDistance(meters: number): string {
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}
function formatArrivalTime(durationSeconds: number): string {
  const arrivalTime = new Date(
    Date.now() + durationSeconds * 1000
  );

  return new Intl.DateTimeFormat("en-IN", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(arrivalTime);
}

function formatDuration(seconds: number): string {
  const minutes = Math.ceil(seconds / 60);

  if (minutes < 60) return `${minutes} min`;

  return `${Math.floor(minutes / 60)} hr ${minutes % 60} min`;
}

type CongestionLevel = "low" | "moderate" | "heavy" | "severe" | "unknown";

interface TrafficStats {
  low: number;
  moderate: number;
  heavy: number;
  severe: number;
  closed: number;
  total: number;
}

interface SelectedTrafficRoad {
  congestion: CongestionLevel;
  roadClass: string;
  closed: boolean;
}

const EMPTY_TRAFFIC_STATS: TrafficStats = {
  low: 0,
  moderate: 0,
  heavy: 0,
  severe: 0,
  closed: 0,
  total: 0,
};

function readableRoadClass(value: unknown): string {
  if (typeof value !== "string" || !value) return "Road";
  return value
    .replace(/_/g, " ")
    .replace(/\\b\\w/g, (letter) => letter.toUpperCase());
}

function getRouteCongestion(route: Route): {
  level: string;
  counts: Record<string, number>;
  incidents: RouteIncident[];
} {
  const values =
    route.legs?.flatMap(
      (leg) => leg.annotation?.congestion ?? []
    ) ?? [];

  const counts: Record<string, number> = {
    low: 0,
    moderate: 0,
    heavy: 0,
    severe: 0,
    unknown: 0,
  };

  values.forEach((value) => {
    const key = value in counts ? value : "unknown";
    counts[key] += 1;
  });

  const incidents =
    route.legs?.flatMap((leg) => leg.incidents ?? []) ?? [];

  const knownCount =
    counts.low +
    counts.moderate +
    counts.heavy +
    counts.severe;

  let level = "Not available";

  if (knownCount === 0 && counts.unknown > 0) {
    level = "No traffic data";
  } else if (knownCount > 0) {
    level =
      counts.severe > 0
        ? "Severe"
        : counts.heavy > 0
          ? "Heavy"
          : counts.moderate > 0
            ? "Moderate"
            : "Low";

    if (counts.unknown > 0) {
      level += " (partial coverage)";
    }
  }

  return { level, counts, incidents };
}

function getSavedPlaces(): SavedPlace[] {
  try {
    const stored = localStorage.getItem(SAVED_PLACES_KEY);
    if (!stored) return [];

    const parsed: unknown = JSON.parse(stored);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function getPlaceIcon(category: string): string {
  const value = category.toLowerCase();

  if (/restaurant|food|cafe|fast_food/.test(value)) return "🍽";
  if (/hospital|clinic|healthcare/.test(value)) return "✚";
  if (/pharmacy/.test(value)) return "✚";
  if (/school|college|university/.test(value)) return "🎓";
  if (/fuel|gas/.test(value)) return "⛽";
  if (/bank|atm/.test(value)) return "₹";
  if (/hotel|guest/.test(value)) return "⌂";
  if (/shop|retail/.test(value)) return "▣";

  return "●";
}

export default function MapPage() {
  // --------------------------------------------------
  // REFERENCES
  // --------------------------------------------------

  const mapContainer = useRef<HTMLDivElement>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);

  const startMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const destinationMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const liveLocationMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const navigationWatchIdRef = useRef<number | null>(null);
  const lastNavigationPositionRef = useRef<{ coordinates: Coordinates; timestamp: number } | null>(null);
  const travelledDistanceRef = useRef(0);

  const placeMarkersRef = useRef(
    new Map<string, mapboxgl.Marker>()
  );

  const searchBoxRef = useRef<SearchBoxCore | null>(null);

  const startSessionRef = useRef(new SessionToken());
  const destinationSessionRef = useRef(new SessionToken());

  const searchRequestRef = useRef({
    start: 0,
    destination: 0,
  });

  const placesRequestRef = useRef(0);
  const placesTimerRef = useRef<number | null>(null);
  const weatherTimerRef = useRef<number | null>(null);

  const weatherRequestRef = useRef(0);

  // --------------------------------------------------
  // MAP STATE
  // --------------------------------------------------

  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState("");

  // --------------------------------------------------
  // SEARCH STATE
  // --------------------------------------------------

  const [location, setLocation] = useState("");
  const [destination, setDestination] = useState("");

  const [startCoordinates, setStartCoordinates] =
    useState<Coordinates | null>(null);

  const [destinationCoordinates, setDestinationCoordinates] =
    useState<Coordinates | null>(null);

  const [startSuggestions, setStartSuggestions] =
    useState<SearchBoxSuggestion[]>([]);

  const [destinationSuggestions, setDestinationSuggestions] =
    useState<SearchBoxSuggestion[]>([]);

  const [showStartSuggestions, setShowStartSuggestions] =
    useState(false);

  const [showDestinationSuggestions, setShowDestinationSuggestions] =
    useState(false);

  const [searchingStart, setSearchingStart] = useState(false);
  const [searchingDestination, setSearchingDestination] =
    useState(false);

  const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(null);
  const [navigationActive, setNavigationActive] = useState(false);
  const [navigationStatus, setNavigationStatus] = useState("Not navigating");
  const [navigationAccuracy, setNavigationAccuracy] = useState<number | null>(null);
  const [navigationOffRoute, setNavigationOffRoute] = useState(false);
  const [navigationRerouting, setNavigationRerouting] = useState(false);
  const [navigationSpeed, setNavigationSpeed] = useState(0);
  const [distanceTravelled, setDistanceTravelled] = useState(0);
  const [distanceToDestination, setDistanceToDestination] = useState<number | null>(null);

  // --------------------------------------------------
  // ROUTE STATE
  // --------------------------------------------------

  const [routing, setRouting] = useState(false);
  const [routes, setRoutes] = useState<Route[]>([]);
  const [selectedRouteIndex, setSelectedRouteIndex] = useState(0);

  const [error, setError] = useState("");

  // --------------------------------------------------
  // PLACES STATE
  // --------------------------------------------------

  const [placesLoading, setPlacesLoading] = useState(false);
  const [placesCount, setPlacesCount] = useState(0);
  const [placesError, setPlacesError] = useState("");
  const [placesZoomHint, setPlacesZoomHint] = useState(false);

  // --------------------------------------------------
  // TRAFFIC STATE
  // --------------------------------------------------

  const [trafficEnabled, setTrafficEnabled] = useState(false);
  const [trafficAvailable, setTrafficAvailable] = useState(true);
  const [trafficStats, setTrafficStats] =
    useState<TrafficStats>(EMPTY_TRAFFIC_STATS);
  const [selectedTrafficRoad, setSelectedTrafficRoad] =
    useState<SelectedTrafficRoad | null>(null);

  // --------------------------------------------------
  // WEATHER STATE
  // --------------------------------------------------

  const [weather, setWeather] = useState<WeatherData | null>(null);
  const [weatherLoading, setWeatherLoading] = useState(false);
  const [weatherError, setWeatherError] = useState("");

  // --------------------------------------------------
  // SAVED PLACES STATE
  // --------------------------------------------------

  const [savedPlaces, setSavedPlaces] = useState<SavedPlace[]>(
    getSavedPlaces
  );

  const [savePlaceName, setSavePlaceName] = useState("");
  const [savePlaceCategory, setSavePlaceCategory] = useState("Favourite");
  const [showSavePlace, setShowSavePlace] = useState(false);

  // --------------------------------------------------
  // SEARCH INITIALIZATION
  // --------------------------------------------------

  useEffect(() => {
    if (!MAPBOX_TOKEN) {
      setMapError("Mapbox token missing. Check your .env file.");
      return;
    }

    searchBoxRef.current = new SearchBoxCore({
      accessToken: MAPBOX_TOKEN,
    });

    return () => {
      searchBoxRef.current = null;
    };
  }, []);

  // --------------------------------------------------
  // ROUTE LAYER HELPERS
  // --------------------------------------------------

  const clearRouteLayers = useCallback(() => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;

    for (let index = 0; index < 3; index++) {
      const lineId = `mappiq-route-line-${index}`;
      const glowId = `mappiq-route-glow-${index}`;
      const sourceId = `mappiq-route-${index}`;

      if (map.getLayer(lineId)) map.removeLayer(lineId);
      if (map.getLayer(glowId)) map.removeLayer(glowId);
      if (map.getSource(sourceId)) map.removeSource(sourceId);
    }
  }, []);

  const drawRoutes = useCallback(
    (routeList: Route[], selectedIndex: number) => {
      const map = mapRef.current;

      if (!map || !map.isStyleLoaded()) return;

      clearRouteLayers();

      routeList.forEach((route, index) => {
        const sourceId = `mappiq-route-${index}`;
        const glowId = `mappiq-route-glow-${index}`;
        const lineId = `mappiq-route-line-${index}`;

        map.addSource(sourceId, {
          type: "geojson",
          data: {
            type: "Feature",
            properties: {},
            geometry: route.geometry,
          },
        });

        const isSelected = index === selectedIndex;

        map.addLayer({
          id: glowId,
          type: "line",
          source: sourceId,
          layout: {
            "line-join": "round",
            "line-cap": "round",
          },
          paint: {
            "line-color": isSelected ? "#168bff" : "#9bb8d5",
            "line-width": isSelected ? 14 : 8,
            "line-opacity": isSelected ? 0.25 : 0.12,
            "line-blur": 3,
          },
        });

        map.addLayer({
          id: lineId,
          type: "line",
          source: sourceId,
          layout: {
            "line-join": "round",
            "line-cap": "round",
          },
          paint: {
            "line-color": isSelected ? "#299cff" : "#9bb8d5",
            "line-width": isSelected ? 6 : 3,
            "line-opacity": isSelected ? 1 : 0.65,
            "line-dasharray": isSelected ? [1, 0] : [2, 2],
          },
        });
      });
    },
    [clearRouteLayers]
  );

  const clearRoute = useCallback(() => {
    clearRouteLayers();
    setRoutes([]);
    setSelectedRouteIndex(0);
  }, [clearRouteLayers]);

  // --------------------------------------------------
  // MAP INITIALIZATION
  // --------------------------------------------------

  useEffect(() => {
    if (!mapContainer.current || mapRef.current || !MAPBOX_TOKEN) {
      return;
    }

    mapboxgl.accessToken = MAPBOX_TOKEN;

    const map = new mapboxgl.Map({
      container: mapContainer.current,
     style: "mapbox://styles/mapbox/dark-v11",
      center: [85.1376, 25.5941],
      zoom: 12,
      pitch: 45,
      bearing: -15,
      antialias: true,
    });

    mapRef.current = map;

    map.addControl(
      new mapboxgl.NavigationControl({
        visualizePitch: true,
      }),
      "bottom-right"
    );

    map.addControl(
      new mapboxgl.ScaleControl({
        unit: "metric",
      }),
      "bottom-left"
    );

    map.on("load", () => {
      try {
        const styleLayers = map.getStyle().layers ?? [];

        const firstSymbolLayer = styleLayers.find(
          (layer) => layer.type === "symbol"
        );

        // 3D BUILDINGS
        if (
          map.getSource("composite") &&
          !map.getLayer("mappiq-3d-buildings")
        ) {
          map.addLayer(
            {
              id: "mappiq-3d-buildings",
              source: "composite",
              "source-layer": "building",
              filter: ["==", "extrude", "true"],
              type: "fill-extrusion",
              minzoom: 13,
              paint: {
                "fill-extrusion-color": [
                  "interpolate",
                  ["linear"],
                  ["get", "height"],
                  0,
                  "#173653",
                  30,
                  "#28638d",
                  80,
                  "#3985b5",
                ],
                "fill-extrusion-height": [
                  "interpolate",
                  ["linear"],
                  ["zoom"],
                  13,
                  0,
                  16,
                  ["coalesce", ["get", "height"], 10],
                ],
                "fill-extrusion-base": [
                  "coalesce",
                  ["get", "min_height"],
                  0,
                ],
                "fill-extrusion-opacity": 0.92,
              },
            },
            firstSymbolLayer?.id
          );
        }

        // NATIVE POI LABELS
        [
          "poi-label",
          "settlement-minor-label",
          "settlement-major-label",
          "airport-label",
          "natural-point-label",
          "water-point-label",
        ].forEach((layerId) => {
          if (map.getLayer(layerId)) {
            map.setLayoutProperty(
              layerId,
              "visibility",
              "visible"
            );
          }
        });

        // CUSTOM BUILDING NAME LABELS
        if (
          map.getSource("composite") &&
          !map.getLayer("mappiq-building-name-labels")
        ) {
          map.addLayer({
            id: "mappiq-building-name-labels",
            type: "symbol",
            source: "composite",
            "source-layer": "building",
            minzoom: 15,
            filter: [
              "any",
              ["has", "name"],
              ["has", "name_en"],
            ],
            layout: {
              "text-field": [
                "coalesce",
                ["get", "name_en"],
                ["get", "name"],
              ],
              "text-size": [
                "interpolate",
                ["linear"],
                ["zoom"],
                15,
                10,
                18,
                14,
              ],
              "text-anchor": "center",
              "text-allow-overlap": false,
            },
            paint: {
              "text-color": "#ffffff",
              "text-halo-color": "#10243b",
              "text-halo-width": 2,
            },
          });
        }

        // TRAFFIC SOURCE
        try {
          if (!map.getSource("mappiq-traffic")) {
            map.addSource("mappiq-traffic", {
              type: "vector",
              url: "mapbox://mapbox.mapbox-traffic-v1",
            });
          }

          if (!map.getLayer("mappiq-traffic-layer")) {
            map.addLayer({
              id: "mappiq-traffic-layer",
              type: "line",
              source: "mappiq-traffic",
              "source-layer": "traffic",
              minzoom: 10,
              layout: {
                visibility: "none",
                "line-cap": "round",
                "line-join": "round",
              },
              paint: {
                "line-width": ["interpolate", ["linear"], ["zoom"], 10, 1, 13, 1.5, 16, 3, 18, 4],
                "line-color": [
                  "case",
                  ["==", ["get", "closed"], "yes"], "#ff1744",
                  ["match", ["get", "congestion"], "low", "#27c98b", "moderate", "#f4d03f", "heavy", "#ff8c42", "severe", "#ff405f", "#9aa7b5"],
                ],
                "line-opacity": ["match", ["get", "congestion"], "low", 0.30, "moderate", 0.65, "heavy", 0.82, "severe", 0.95, 0.45],
                "line-offset": 0,
              },
            });
          }
        } catch (trafficError) {
          console.warn("Traffic layer could not be initialized:", trafficError);
          setTrafficAvailable(false);
        }

        setMapReady(true);
      } catch (initializationError) {
        console.error("Map initialization error:", initializationError);
        setMapError("Map layers could not be initialized.");
        setMapReady(true);
      }
    });

    map.on("error", (event) => {
      console.error("Mapbox error:", event.error);
    });

    return () => {
      if (placesTimerRef.current !== null) {
        window.clearTimeout(placesTimerRef.current);
      }

      if (weatherTimerRef.current !== null) {
        window.clearTimeout(weatherTimerRef.current);
      }

      placesRequestRef.current++;
      weatherRequestRef.current++;

      placeMarkersRef.current.forEach((marker) => marker.remove());
      placeMarkersRef.current.clear();

      startMarkerRef.current?.remove();
      destinationMarkerRef.current?.remove();
      liveLocationMarkerRef.current?.remove();
      if (navigationWatchIdRef.current !== null) {
        navigator.geolocation?.clearWatch(navigationWatchIdRef.current);
        navigationWatchIdRef.current = null;
      }

      map.remove();
      mapRef.current = null;
    };
  }, []);

  // --------------------------------------------------
  // SEARCH AUTOCOMPLETE
  // --------------------------------------------------

  const searchPlaces = useCallback(
    async (query: string, field: SearchField) => {
      const searchBox = searchBoxRef.current;
      const requestNumber = ++searchRequestRef.current[field];

      if (!searchBox || query.trim().length < 2) {
        if (field === "start") {
          setStartSuggestions([]);
          setSearchingStart(false);
        } else {
          setDestinationSuggestions([]);
          setSearchingDestination(false);
        }
        return;
      }

      if (field === "start") {
        setSearchingStart(true);
      } else {
        setSearchingDestination(true);
      }

      try {
        const center = mapRef.current?.getCenter();

        const sessionToken =
          field === "start"
            ? startSessionRef.current
            : destinationSessionRef.current;

        const result = await searchBox.suggest(query.trim(), {
          sessionToken,
          country: "IN",
          language: "en",
          limit: 8,
          proximity: center
            ? [center.lng, center.lat]
            : [85.1376, 25.5941],
        });

        if (requestNumber !== searchRequestRef.current[field]) {
          return;
        }

        if (field === "start") {
          setStartSuggestions(result.suggestions);
          setShowStartSuggestions(true);
        } else {
          setDestinationSuggestions(result.suggestions);
          setShowDestinationSuggestions(true);
        }

        setError("");
      } catch (searchError) {
        if (requestNumber !== searchRequestRef.current[field]) {
          return;
        }

        console.error("Location search failed:", searchError);
        setError("Location search failed. Check your internet connection.");
      } finally {
        if (requestNumber === searchRequestRef.current[field]) {
          if (field === "start") {
            setSearchingStart(false);
          } else {
            setSearchingDestination(false);
          }
        }
      }
    },
    []
  );

  useEffect(() => {
    if (location.trim().length < 2 || startCoordinates) {
      setStartSuggestions([]);
      return;
    }

    const timer = window.setTimeout(() => {
      void searchPlaces(location, "start");
    }, 400);

    return () => window.clearTimeout(timer);
  }, [location, startCoordinates, searchPlaces]);

  useEffect(() => {
    if (destination.trim().length < 2 || destinationCoordinates) {
      setDestinationSuggestions([]);
      return;
    }

    const timer = window.setTimeout(() => {
      void searchPlaces(destination, "destination");
    }, 400);

    return () => window.clearTimeout(timer);
  }, [destination, destinationCoordinates, searchPlaces]);

  // --------------------------------------------------
  // LOCATION MARKERS
  // --------------------------------------------------

  const addLocationMarker = useCallback(
    (
      coordinates: Coordinates,
      label: string,
      field: SearchField
    ) => {
      const map = mapRef.current;
      if (!map) return;

      if (field === "start") {
        startMarkerRef.current?.remove();

        startMarkerRef.current = new mapboxgl.Marker({
          color: "#36bfff",
        })
          .setLngLat(coordinates)
          .setPopup(
            new mapboxgl.Popup({ offset: 25 }).setText(label)
          )
          .addTo(map);
      } else {
        destinationMarkerRef.current?.remove();

        destinationMarkerRef.current = new mapboxgl.Marker({
          color: "#ff526d",
        })
          .setLngLat(coordinates)
          .setPopup(
            new mapboxgl.Popup({ offset: 25 }).setText(label)
          )
          .addTo(map);
      }
    },
    []
  );

  // --------------------------------------------------
  // SELECT SEARCH RESULT
  // --------------------------------------------------

  const selectPlace = async (
    suggestion: SearchBoxSuggestion,
    field: SearchField
  ) => {
    const searchBox = searchBoxRef.current;
    if (!searchBox) return;

    setError("");

    try {
      const sessionToken =
        field === "start"
          ? startSessionRef.current
          : destinationSessionRef.current;

      const result = await searchBox.retrieve(suggestion, {
        sessionToken,
      });

      const feature = result.features?.[0];

      if (!feature || feature.geometry.type !== "Point") {
        throw new Error("Location coordinates were not returned.");
      }

      const coordinates = feature.geometry.coordinates as Coordinates;

      const label =
        suggestion.full_address ||
        [suggestion.name, suggestion.place_formatted]
          .filter(Boolean)
          .join(", ");

      if (field === "start") {
        setLocation(label);
        setStartCoordinates(coordinates);
        setStartSuggestions([]);
        setShowStartSuggestions(false);
        startSessionRef.current = new SessionToken();
      } else {
        setDestination(label);
        setDestinationCoordinates(coordinates);
        setDestinationSuggestions([]);
        setShowDestinationSuggestions(false);
        destinationSessionRef.current = new SessionToken();
      }

      addLocationMarker(coordinates, label, field);
      clearRoute();

      mapRef.current?.flyTo({
        center: coordinates,
        zoom: 16,
        pitch: 55,
        duration: 1400,
        essential: true,
      });
    } catch (selectionError) {
      console.error("Place selection error:", selectionError);
      setError(
        selectionError instanceof Error
          ? selectionError.message
          : "Could not select this location."
      );
    }
  };

  // --------------------------------------------------
  // INPUT CHANGE HANDLERS
  // --------------------------------------------------

  const handleStartChange = (value: string) => {
    setLocation(value);
    setStartCoordinates(null);
    setStartSuggestions([]);
    setShowStartSuggestions(true);

    startMarkerRef.current?.remove();
    startMarkerRef.current = null;

    clearRoute();
    setError("");
  };

  const handleDestinationChange = (value: string) => {
    setDestination(value);
    setDestinationCoordinates(null);
    setDestinationSuggestions([]);
    setShowDestinationSuggestions(true);

    destinationMarkerRef.current?.remove();
    destinationMarkerRef.current = null;

    clearRoute();
    setError("");
  };

  // --------------------------------------------------
  // GPS LOCATION
  // --------------------------------------------------

  const useCurrentLocation = () => {
    setError("");

    if (!navigator.geolocation) {
      setError("Your browser does not support GPS location.");
      return;
    }

    setSearchingStart(true);

    navigator.geolocation.getCurrentPosition(
      (position) => {
        const {
          latitude,
          longitude,
          accuracy,
        } = position.coords;

        const coordinates: Coordinates = [longitude, latitude];
        const label = `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`;

        setLocation(label);
        setStartCoordinates(coordinates);
        setGpsAccuracy(Math.round(accuracy));
        setStartSuggestions([]);
        setShowStartSuggestions(false);
        setSearchingStart(false);

        addLocationMarker(
          coordinates,
          "Your current GPS location",
          "start"
        );

        mapRef.current?.flyTo({
          center: coordinates,
          zoom: 17,
          pitch: 55,
          duration: 1600,
          essential: true,
        });

        clearRoute();
      },
      (geoError) => {
        setSearchingStart(false);

        if (geoError.code === 1) {
          setError("Location permission denied. Allow browser location access.");
        } else if (geoError.code === 2) {
          setError("Your current location is unavailable.");
        } else {
          setError("Location request timed out. Please try again.");
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 25000,
        maximumAge: 0,
      }
    );
  };

  // --------------------------------------------------
  // NEARBY PLACES
  // --------------------------------------------------

  const loadNearbyPlaces = useCallback(async () => {
    const map = mapRef.current;

    if (!map || !mapReady || !map.isStyleLoaded()) return;

    if (map.getZoom() < 13) {
      setPlacesZoomHint(true);
      setPlacesCount(0);

      placeMarkersRef.current.forEach((marker) => marker.remove());
      placeMarkersRef.current.clear();

      return;
    }

    setPlacesZoomHint(false);

    const bounds = map.getBounds();
    if (!bounds) return;

    const requestId = ++placesRequestRef.current;

    setPlacesLoading(true);
    setPlacesError("");

    try {
      const places = await fetchPlacesInBounds(
        {
          west: bounds.getWest(),
          south: bounds.getSouth(),
          east: bounds.getEast(),
          north: bounds.getNorth(),
        },
        MAPBOX_TOKEN
      );

      if (requestId !== placesRequestRef.current) return;

      const activeIds = new Set(places.map((place) => place.id));

      placeMarkersRef.current.forEach((marker, id) => {
        if (!activeIds.has(id)) {
          marker.remove();
          placeMarkersRef.current.delete(id);
        }
      });

      places.forEach((place: MapPlace) => {
        const existing = placeMarkersRef.current.get(place.id);

        if (existing) {
          existing.setLngLat([place.longitude, place.latitude]);
          return;
        }

        const markerElement = document.createElement("button");
        markerElement.type = "button";
        markerElement.className = "mappiq-place-marker";
        markerElement.textContent = getPlaceIcon(place.category);
        markerElement.title = place.name;
        markerElement.setAttribute(
          "aria-label",
          `${place.name}, ${place.category}`
        );

        Object.assign(markerElement.style, {
          width: "27px",
          height: "27px",
          borderRadius: "50%",
          border: "2px solid white",
          background:
            place.source === "mapbox" ? "#168bff" : "#12a982",
          color: "white",
          cursor: "pointer",
          fontSize: "12px",
          boxShadow: "0 0 12px rgba(53,186,255,0.6)",
        });

        const popupContent = document.createElement("div");

        const nameElement = document.createElement("strong");
        nameElement.textContent = place.name;

        const categoryElement = document.createElement("div");
        categoryElement.textContent = place.category;

        const addressElement = document.createElement("div");
        addressElement.textContent = place.address || "";

        const sourceElement = document.createElement("small");
        sourceElement.textContent =
          place.source === "mapbox"
            ? "Mapbox"
            : "© OpenStreetMap contributors";

        popupContent.append(
          nameElement,
          categoryElement,
          addressElement,
          sourceElement
        );

        const popup = new mapboxgl.Popup({
          offset: 18,
          closeButton: true,
        }).setDOMContent(popupContent);

        const marker = new mapboxgl.Marker({
          element: markerElement,
          anchor: "center",
        })
          .setLngLat([place.longitude, place.latitude])
          .setPopup(popup)
          .addTo(map);

        placeMarkersRef.current.set(place.id, marker);
      });

      setPlacesCount(places.length);
    } catch (placesLoadError) {
      console.error("Nearby places error:", placesLoadError);

      if (requestId === placesRequestRef.current) {
        setPlacesError(
          "Nearby places could not be loaded. Try moving or zooming the map."
        );
      }
    } finally {
      if (requestId === placesRequestRef.current) {
        setPlacesLoading(false);
      }
    }
  }, [mapReady]);

  // --------------------------------------------------
  // WEATHER
  // --------------------------------------------------

  const loadWeather = useCallback(async () => {
    const map = mapRef.current;
    if (!map) return;

    const center = map.getCenter();
    const requestId = ++weatherRequestRef.current;

    setWeatherLoading(true);
    setWeatherError("");

    try {
      const params = new URLSearchParams({
        latitude: String(center.lat),
        longitude: String(center.lng),
        current:
          "temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m",
        timezone: "auto",
      });

      const response = await fetch(
        `https://api.open-meteo.com/v1/forecast?${params.toString()}`
      );

      if (!response.ok) {
        throw new Error(`Weather API returned ${response.status}`);
      }

      const data = await response.json();
      const current = data.current;

      if (!current) {
        throw new Error("Weather data is unavailable.");
      }

      if (requestId !== weatherRequestRef.current) return;

      setWeather({
        temperature: current.temperature_2m,
        apparentTemperature: current.apparent_temperature,
        humidity: current.relative_humidity_2m,
        windSpeed: current.wind_speed_10m,
        precipitation: current.precipitation,
        weatherCode: current.weather_code,
      });
    } catch (weatherLoadError) {
      console.error("Weather error:", weatherLoadError);

      if (requestId === weatherRequestRef.current) {
        setWeatherError("Weather information is temporarily unavailable.");
      }
    } finally {
      if (requestId === weatherRequestRef.current) {
        setWeatherLoading(false);
      }
    }
  }, []);

  // --------------------------------------------------
  // MAP MOVEMENT LISTENERS
  // --------------------------------------------------

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const scheduleDataLoad = () => {
      if (placesTimerRef.current !== null) {
        window.clearTimeout(placesTimerRef.current);
      }

      if (weatherTimerRef.current !== null) {
        window.clearTimeout(weatherTimerRef.current);
      }

      placesTimerRef.current = window.setTimeout(() => {
        void loadNearbyPlaces();
      }, 900);

      weatherTimerRef.current = window.setTimeout(() => {
        void loadWeather();
      }, 700);
    };

    map.on("moveend", scheduleDataLoad);

    scheduleDataLoad();

    return () => {
      map.off("moveend", scheduleDataLoad);

      if (placesTimerRef.current !== null) {
        window.clearTimeout(placesTimerRef.current);
        placesTimerRef.current = null;
      }

      if (weatherTimerRef.current !== null) {
        window.clearTimeout(weatherTimerRef.current);
        weatherTimerRef.current = null;
      }

      placesRequestRef.current++;
      weatherRequestRef.current++;
    };
  }, [mapReady, loadNearbyPlaces, loadWeather]);

  // --------------------------------------------------
  // TRAFFIC INTELLIGENCE
  // --------------------------------------------------

  const refreshTrafficStats = useCallback(() => {
    const map = mapRef.current;

    if (!map || !map.isStyleLoaded() || !trafficEnabled ||
        !map.getLayer("mappiq-traffic-layer")) {
      setTrafficStats(EMPTY_TRAFFIC_STATS);
      return;
    }

    try {
      const features = map.queryRenderedFeatures({
        layers: ["mappiq-traffic-layer"],
      });

      const next: TrafficStats = { ...EMPTY_TRAFFIC_STATS };
      const seen = new Set<string>();

      features.forEach((feature, index) => {
        // Mapbox GL's rendered-feature type can vary by package version.
        // Narrow the runtime feature shape before reading GeoJSON fields.
        const trafficFeature = feature as unknown as {
          id?: string | number;
          properties?: Record<string, unknown>;
        };
        const properties = trafficFeature.properties ?? {};
        const congestion = properties.congestion;
        const closed = properties.closed === "yes" ||
          properties.closed === true;
        const id = String(
          trafficFeature.id ??
          `${properties.class ?? "road"}-${congestion ?? "unknown"}-${index}`
        );

        if (seen.has(id)) return;
        seen.add(id);

        next.total += 1;
        if (closed) next.closed += 1;

        if (congestion === "low") next.low += 1;
        else if (congestion === "moderate") next.moderate += 1;
        else if (congestion === "heavy") next.heavy += 1;
        else if (congestion === "severe") next.severe += 1;
      });

      setTrafficStats(next);
    } catch (trafficQueryError) {
      console.warn("Could not inspect rendered traffic features:", trafficQueryError);
    }
  }, [trafficEnabled]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !trafficEnabled) return;

    const handleTrafficClick = (event: mapboxgl.MapLayerMouseEvent) => {
      const feature = event.features?.[0];
      if (!feature) return;

      // Keep the event feature compatible across Mapbox GL type versions.
      const trafficFeature = feature as unknown as {
        id?: string | number;
        properties?: Record<string, unknown>;
      };
      const properties = trafficFeature.properties ?? {};
      const rawCongestion = properties.congestion;
      const congestion: CongestionLevel =
        rawCongestion === "low" ||
        rawCongestion === "moderate" ||
        rawCongestion === "heavy" ||
        rawCongestion === "severe"
          ? rawCongestion
          : "unknown";

      setSelectedTrafficRoad({
        congestion,
        roadClass: readableRoadClass(properties.class),
        closed: properties.closed === "yes" || properties.closed === true,
      });
    };

    const setPointer = () => {
      map.getCanvas().style.cursor = "pointer";
    };
    const resetPointer = () => {
      map.getCanvas().style.cursor = "";
    };

    map.on("click", "mappiq-traffic-layer", handleTrafficClick);
    map.on("mouseenter", "mappiq-traffic-layer", setPointer);
    map.on("mouseleave", "mappiq-traffic-layer", resetPointer);
    map.on("moveend", refreshTrafficStats);
    map.on("idle", refreshTrafficStats);

    const timer = window.setTimeout(refreshTrafficStats, 250);

    return () => {
      window.clearTimeout(timer);
      map.off("click", "mappiq-traffic-layer", handleTrafficClick);
      map.off("mouseenter", "mappiq-traffic-layer", setPointer);
      map.off("mouseleave", "mappiq-traffic-layer", resetPointer);
      map.off("moveend", refreshTrafficStats);
      map.off("idle", refreshTrafficStats);
      map.getCanvas().style.cursor = "";
    };
  }, [mapReady, trafficEnabled, refreshTrafficStats]);

  // --------------------------------------------------
  // TRAFFIC TOGGLE
  // --------------------------------------------------

  const toggleTraffic = () => {
    const map = mapRef.current;

    if (!map || !map.isStyleLoaded()) return;

    const nextValue = !trafficEnabled;

    if (!map.getLayer("mappiq-traffic-layer")) {
      setTrafficAvailable(false);
      setTrafficEnabled(false);
      return;
    }

    map.setLayoutProperty(
      "mappiq-traffic-layer",
      "visibility",
      nextValue ? "visible" : "none"
    );

    setTrafficEnabled(nextValue);
    setSelectedTrafficRoad(null);
    if (!nextValue) setTrafficStats(EMPTY_TRAFFIC_STATS);
  };

  // --------------------------------------------------
  // SAVE CURRENT LOCATION
  // --------------------------------------------------

  const saveCurrentPlace = () => {
    const coordinates =
      destinationCoordinates || startCoordinates;

    const name = savePlaceName.trim();

    if (!coordinates) {
      setError("Select a location before saving it.");
      return;
    }

    if (!name) {
      setError("Enter a name for this saved place.");
      return;
    }

    const newPlace: SavedPlace = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name,
      category: savePlaceCategory,
      coordinates,
    };

    const updated = [...savedPlaces, newPlace];

    setSavedPlaces(updated);
    localStorage.setItem(SAVED_PLACES_KEY, JSON.stringify(updated));

    setSavePlaceName("");
    setShowSavePlace(false);
    setError("");
  };

  const removeSavedPlace = (id: string) => {
    const updated = savedPlaces.filter((place) => place.id !== id);

    setSavedPlaces(updated);
    localStorage.setItem(SAVED_PLACES_KEY, JSON.stringify(updated));
  };

  // --------------------------------------------------
  // LIVE WALKING NAVIGATION
  // --------------------------------------------------

  const stopWalkingNavigation = () => {
    if (navigationWatchIdRef.current !== null) {
      navigator.geolocation.clearWatch(navigationWatchIdRef.current);
      navigationWatchIdRef.current = null;
    }
    liveLocationMarkerRef.current?.remove();
    liveLocationMarkerRef.current = null;
    setNavigationActive(false);
    setNavigationOffRoute(false);
    setNavigationRerouting(false);
    setNavigationStatus("Navigation stopped");
  };

  const startWalkingNavigation = async () => {
    setError("");

    if (!destinationCoordinates) {
      setError("Please select a destination before starting walking navigation.");
      return;
    }
    if (!navigator.geolocation) {
      setError("This browser does not support live GPS tracking.");
      return;
    }
    if (!mapRef.current || !mapReady) {
      setError("Map is still loading. Please wait.");
      return;
    }

    if (navigationWatchIdRef.current !== null) {
      navigator.geolocation.clearWatch(navigationWatchIdRef.current);
      navigationWatchIdRef.current = null;
    }

    setNavigationStatus("Waiting for GPS signal...");
    setNavigationAccuracy(null);
    setNavigationOffRoute(false);
    setNavigationRerouting(false);
    setNavigationSpeed(0);
    setDistanceTravelled(0);
    setDistanceToDestination(null);
    travelledDistanceRef.current = 0;
    lastNavigationPositionRef.current = null;

    const updateWalkingRoute = async (origin: Coordinates) => {
      const coords = `${origin[0]},${origin[1]};${destinationCoordinates[0]},${destinationCoordinates[1]}`;
      const params = new URLSearchParams({
        access_token: MAPBOX_TOKEN,
        geometries: "geojson",
        overview: "full",
        steps: "true",
        alternatives: "false",
      });
      const response = await fetch(
        `https://api.mapbox.com/directions/v5/mapbox/walking/${coords}?${params.toString()}`
      );
      if (!response.ok) throw new Error(`Walking directions failed (${response.status}).`);
      const data: RouteResponse = await response.json();
      if (data.code !== "Ok" || !data.routes?.length) {
        throw new Error(data.message || "No walking route is available for this destination.");
      }
      setRoutes(data.routes);
      setSelectedRouteIndex(0);
      drawRoutes(data.routes, 0);
      setNavigationOffRoute(false);
      setNavigationRerouting(false);
      setNavigationStatus("Walking route ready — GPS tracking is on");
      return data.routes[0].geometry.coordinates;
    };

    // Measure the GPS fix against the nearest point on the active walking route.
    const distanceToRouteMeters = (point: Coordinates, line: Coordinates[]) => {
      if (line.length < 2) return Number.POSITIVE_INFINITY;
      const latScale = 111320;
      const lngScale = 111320 * Math.cos((point[1] * Math.PI) / 180);
      const px = point[0] * lngScale;
      const py = point[1] * latScale;
      let minimum = Number.POSITIVE_INFINITY;

      for (let index = 0; index < line.length - 1; index++) {
        const ax = line[index][0] * lngScale;
        const ay = line[index][1] * latScale;
        const bx = line[index + 1][0] * lngScale;
        const by = line[index + 1][1] * latScale;
        const dx = bx - ax;
        const dy = by - ay;
        const lengthSquared = dx * dx + dy * dy;
        const projection = lengthSquared === 0
          ? 0
          : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSquared));
        const nearestX = ax + projection * dx;
        const nearestY = ay + projection * dy;
        minimum = Math.min(minimum, Math.hypot(px - nearestX, py - nearestY));
      }
      return minimum;
    };

    let activeWalkingGeometry: Coordinates[] = [];
    let consecutiveOffRouteFixes = 0;
    let lastRerouteAt = 0;
    let rerouteInProgress = false;

    const onPosition = (position: GeolocationPosition) => {
      const { latitude, longitude, accuracy, speed } = position.coords;
      const current: Coordinates = [longitude, latitude];
      const previous = lastNavigationPositionRef.current;
      let calculatedSpeed = 0;

      const toRadians = (value: number) => (value * Math.PI) / 180;
      const distanceBetween = (a: Coordinates, b: Coordinates) => {
        const earthRadius = 6371000;
        const lat1 = toRadians(a[1]);
        const lat2 = toRadians(b[1]);
        const deltaLat = toRadians(b[1] - a[1]);
        const deltaLng = toRadians(b[0] - a[0]);
        const haversine =
          Math.sin(deltaLat / 2) ** 2 +
          Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLng / 2) ** 2;
        return 2 * earthRadius * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
      };

      if (previous) {
        const elapsedSeconds = Math.max((position.timestamp - previous.timestamp) / 1000, 0.1);
        const movedMeters = distanceBetween(previous.coordinates, current);
        // Ignore small GPS jitter when the device is effectively stationary.
        if (movedMeters > Math.max(accuracy, 8)) {
          travelledDistanceRef.current += movedMeters;
        }
        calculatedSpeed = speed !== null && Number.isFinite(speed)
          ? speed * 3.6
          : (movedMeters / elapsedSeconds) * 3.6;
      } else if (speed !== null && Number.isFinite(speed)) {
        calculatedSpeed = speed * 3.6;
      }

      lastNavigationPositionRef.current = { coordinates: current, timestamp: position.timestamp };
      setDistanceTravelled(travelledDistanceRef.current);
      setNavigationSpeed(accuracy > 50 && speed === null ? 0 : Math.max(0, calculatedSpeed));
      setDistanceToDestination(distanceBetween(current, destinationCoordinates));
      setStartCoordinates(current);
      setLocation(`${latitude.toFixed(6)}, ${longitude.toFixed(6)}`);
      setNavigationAccuracy(Math.round(accuracy));
      setGpsAccuracy(Math.round(accuracy));

      if (!liveLocationMarkerRef.current) {
        const dot = document.createElement("div");
        dot.style.width = "22px";
        dot.style.height = "22px";
        dot.style.borderRadius = "50%";
        dot.style.background = "#168cff";
        dot.style.border = "4px solid #ffffff";
        dot.style.boxShadow = "0 0 0 8px rgba(22,140,255,.22), 0 2px 12px rgba(0,0,0,.45)";
        liveLocationMarkerRef.current = new mapboxgl.Marker({ element: dot, anchor: "center" })
          .setLngLat(current)
          .setPopup(new mapboxgl.Popup({ offset: 18 }).setText("Your live location"))
          .addTo(mapRef.current!);
      } else {
        liveLocationMarkerRef.current.setLngLat(current);
      }

      mapRef.current?.easeTo({ center: current, duration: 650, essential: true });

      if (activeWalkingGeometry.length >= 2 && accuracy <= 150 && !rerouteInProgress) {
        const deviation = distanceToRouteMeters(current, activeWalkingGeometry);
        const offRouteThreshold = Math.max(45, Math.min(accuracy * 1.25, 150));

        if (deviation > offRouteThreshold) {
          consecutiveOffRouteFixes += 1;
          setNavigationOffRoute(true);
          setNavigationStatus(`Off route — ${Math.round(deviation)} m from walking route`);

          // Require repeated GPS fixes and a cooldown to avoid rerouting on GPS drift.
          if (consecutiveOffRouteFixes >= 2 && Date.now() - lastRerouteAt > 20000) {
            rerouteInProgress = true;
            lastRerouteAt = Date.now();
            setNavigationRerouting(true);
            setNavigationStatus("You are off route — finding a new walking route...");
            void updateWalkingRoute(current)
              .then((geometry) => {
                activeWalkingGeometry = geometry;
                consecutiveOffRouteFixes = 0;
                setNavigationOffRoute(false);
                setNavigationStatus("New walking route ready — continue your journey");
              })
              .catch((rerouteError) => {
                setNavigationStatus("Off route — automatic rerouting failed");
                setError(rerouteError instanceof Error ? rerouteError.message : "Could not recalculate walking route.");
              })
              .finally(() => {
                rerouteInProgress = false;
                setNavigationRerouting(false);
              });
          }
        } else {
          consecutiveOffRouteFixes = 0;
          setNavigationOffRoute(false);
          if (!rerouteInProgress) setNavigationStatus("On route — GPS tracking is active");
        }
      } else if (accuracy > 150 && activeWalkingGeometry.length >= 2) {
        setNavigationStatus("GPS accuracy is low — checking route when signal improves");
      }
    };

    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const firstPosition: Coordinates = [position.coords.longitude, position.coords.latitude];
        onPosition(position);
        setNavigationActive(true);
        try {
          activeWalkingGeometry = await updateWalkingRoute(firstPosition);
        } catch (routeError) {
          setNavigationStatus("GPS tracking active — walking route unavailable");
          setError(routeError instanceof Error ? routeError.message : "Could not create walking route.");
        }
        navigationWatchIdRef.current = navigator.geolocation.watchPosition(
          onPosition,
          (gpsError) => {
            setNavigationStatus("GPS signal interrupted");
            setError(gpsError.code === 1
              ? "Location permission was denied. Allow location access in your browser."
              : "GPS signal lost. Move to an open area and retry.");
          },
          { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 }
        );
      },
      (gpsError) => {
        setNavigationStatus("Could not start navigation");
        setError(gpsError.code === 1
          ? "Location permission denied. Allow location access for live navigation."
          : "Could not get your GPS location. Please retry outdoors.");
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 25000 }
    );
  };

  const goToSavedPlace = (place: SavedPlace) => {
    const map = mapRef.current;
    if (!map) return;

    map.flyTo({
      center: place.coordinates,
      zoom: 16,
      pitch: 55,
      duration: 1400,
    });

    addLocationMarker(
      place.coordinates,
      place.name,
      "destination"
    );

    setDestination(place.name);
    setDestinationCoordinates(place.coordinates);
    setDestinationSuggestions([]);
    setShowDestinationSuggestions(false);
    clearRoute();
  };

  // --------------------------------------------------
  // GET ALTERNATIVE DIRECTIONS
  // --------------------------------------------------

  const getDirections = async () => {
    setError("");

    if (!startCoordinates) {
      setError(
        "Select a starting location from suggestions or use GPS."
      );
      return;
    }

    if (!destinationCoordinates) {
      setError("Select a destination from suggestions.");
      return;
    }

    const map = mapRef.current;

    if (!map || !mapReady) {
      setError("Map is still loading. Please wait.");
      return;
    }

    setRouting(true);
    clearRoute();

    try {
      const coordinates =
        `${startCoordinates[0]},${startCoordinates[1]};` +
        `${destinationCoordinates[0]},${destinationCoordinates[1]}`;

      const params = new URLSearchParams({
        access_token: MAPBOX_TOKEN,
        geometries: "geojson",
        overview: "full",
        steps: "true",
        alternatives: "true",
        annotations: "congestion,distance,duration",
      });

      const url =
        `https://api.mapbox.com/directions/v5/mapbox/driving-traffic/` +
        `${coordinates}?${params.toString()}`;

      const response = await fetch(url);

      if (!response.ok) {
        throw new Error(
          `Directions API returned ${response.status}.`
        );
      }

      const data: RouteResponse = await response.json();

      if (data.code !== "Ok" || !data.routes?.length) {
        throw new Error(
          data.message || "No driving route could be found."
        );
      }

      setRoutes(data.routes);
      setSelectedRouteIndex(0);

      drawRoutes(data.routes, 0);

      const bounds = new mapboxgl.LngLatBounds();

      data.routes[0].geometry.coordinates.forEach((point) => {
        bounds.extend(point);
      });

      map.fitBounds(bounds, {
        padding: {
          top: 100,
          bottom: 100,
          left: 100,
          right: 100,
        },
        maxZoom: 16,
        duration: 1600,
        pitch: 45,
      });
    } catch (routeError) {
      console.error("Directions error:", routeError);

      setError(
        routeError instanceof Error
          ? routeError.message
          : "Unable to calculate your route."
      );
    } finally {
      setRouting(false);
    }
  };

  const selectRoute = (index: number) => {
    if (!routes[index]) return;

    setSelectedRouteIndex(index);
    drawRoutes(routes, index);
  };

  // --------------------------------------------------
  // ROUTE COMPARISON METRICS
  // --------------------------------------------------

  const fastestRouteIndex =
    routes.length > 0
      ? routes.reduce(
          (bestIndex, route, index) =>
            route.duration < routes[bestIndex].duration
              ? index
              : bestIndex,
          0
        )
      : -1;

  const shortestRouteIndex =
    routes.length > 0
      ? routes.reduce(
          (bestIndex, route, index) =>
            route.distance < routes[bestIndex].distance
              ? index
              : bestIndex,
          0
        )
      : -1;

  // --------------------------------------------------
  // UI
  // --------------------------------------------------

  return (
    <main className="map-page">
      <header className="map-navbar">
        <a href="/" className="map-brand">
          <span className="map-brand-icon">M</span>
          <span>mappiq<span>.</span></span>
        </a>

        <div className="map-navbar-status">
          <span className="map-live-dot" />
          MAP EXPERIENCE
        </div>

        <a href="/" className="map-back-link">
          ← Home
        </a>
      </header>

      <section className="map-workspace">
        <aside className="map-sidebar">
          <div className="map-sidebar-heading">
            <span className="map-eyebrow">YOUR JOURNEY</span>
            <h1>Where to?</h1>
            <p>Explore places, routes and your surroundings.</p>
          </div>

          <div className="journey-form">
            {/* START LOCATION */}

            <div className="destination-search-wrapper">
              <label className="map-field">
                <span className="field-icon current-icon">●</span>

                <span className="field-content">
                  <small>STARTING POINT</small>
                  <input
                    value={location}
                    onChange={(event) =>
                      handleStartChange(event.target.value)
                    }
                    onFocus={() => {
                      if (startSuggestions.length > 0) {
                        setShowStartSuggestions(true);
                      }
                    }}
                    placeholder="Enter starting location"
                    autoComplete="off"
                  />
                </span>

                {searchingStart && (
                  <span className="destination-search-loader" />
                )}
              </label>

              {showStartSuggestions &&
                startSuggestions.length > 0 && (
                  <div className="destination-suggestions">
                    <div className="suggestions-heading">
                      STARTING LOCATIONS
                    </div>

                    {startSuggestions.map((item) => (
                      <button
                        key={item.mapbox_id}
                        type="button"
                        className="destination-suggestion"
                        onClick={() =>
                          void selectPlace(item, "start")
                        }
                      >
                        <span className="suggestion-pin">⌖</span>
                        <span className="suggestion-text">
                          <strong>{item.name}</strong>
                          <small>
                            {item.full_address || item.place_formatted}
                          </small>
                        </span>
                      </button>
                    ))}
                  </div>
                )}
            </div>

            <button
              className="current-location-button"
              onClick={useCurrentLocation}
              type="button"
              disabled={searchingStart}
            >
              <span>⌖</span>
              {searchingStart
                ? "Detecting location..."
                : "Use my current location"}
            </button>

            {gpsAccuracy !== null && (
              <p className="gps-accuracy">
                GPS accuracy: approximately {gpsAccuracy} metres
              </p>
            )}

            <div className="journey-connector" />

            {/* DESTINATION */}

            <div className="destination-search-wrapper">
              <label className="map-field">
                <span className="field-icon destination-icon">◆</span>

                <span className="field-content">
                  <small>DESTINATION</small>
                  <input
                    value={destination}
                    onChange={(event) =>
                      handleDestinationChange(event.target.value)
                    }
                    onFocus={() => {
                      if (destinationSuggestions.length > 0) {
                        setShowDestinationSuggestions(true);
                      }
                    }}
                    placeholder="Where do you want to go?"
                    autoComplete="off"
                  />
                </span>

                {searchingDestination && (
                  <span className="destination-search-loader" />
                )}
              </label>

              {showDestinationSuggestions &&
                destinationSuggestions.length > 0 && (
                  <div className="destination-suggestions">
                    <div className="suggestions-heading">
                      DESTINATION LOCATIONS
                    </div>

                    {destinationSuggestions.map((item) => (
                      <button
                        key={item.mapbox_id}
                        type="button"
                        className="destination-suggestion"
                        onClick={() =>
                          void selectPlace(item, "destination")
                        }
                      >
                        <span className="suggestion-pin">◆</span>
                        <span className="suggestion-text">
                          <strong>{item.name}</strong>
                          <small>
                            {item.full_address || item.place_formatted}
                          </small>
                        </span>
                      </button>
                    ))}
                  </div>
                )}
            </div>

            <button
              className="map-search-button"
              type="button"
              disabled={!mapReady || routing}
              onClick={() => void getDirections()}
            >
              {routing ? "Finding routes..." : "Compare Routes"}
              <span>↗</span>
            </button>

            <button
              type="button"
              className="map-search-button"
              style={{ marginTop: 9, background: navigationActive ? "#173c35" : "linear-gradient(100deg,#25c6b7,#168cff)", color: "#ffffff" }}
              disabled={!mapReady || !destinationCoordinates}
              onClick={() => void startWalkingNavigation()}
            >
              {navigationActive ? "Restart Walking Navigation" : "Start Live Walking Navigation"}
              <span>➤</span>
            </button>

            {navigationActive && (
              <div className="mappiq-feature-panel" style={{ borderColor: "rgba(39,201,139,.5)" }}>
                <strong>● Live navigation active</strong>
                <p className="mappiq-muted">{navigationStatus}</p>
                <p className="mappiq-muted">GPS accuracy: {navigationAccuracy === null ? "Getting GPS..." : `about ${navigationAccuracy} m`}</p>
                {navigationOffRoute && (
                  <p role="status" style={{ color: "#ffb454", fontWeight: 700, margin: "8px 0" }}>
                    {navigationRerouting ? "↻ Recalculating walking route..." : "⚠ You appear to be off route"}
                  </p>
                )}
                <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8, margin: "12px 0" }}>
                  <div style={{ padding: 10, borderRadius: 10, background: "rgba(255,255,255,.06)" }}>
                    <strong style={{ display: "block", fontSize: 19 }}>{navigationSpeed.toFixed(1)} km/h</strong>
                    <span className="mappiq-muted">Current speed</span>
                  </div>
                  <div style={{ padding: 10, borderRadius: 10, background: "rgba(255,255,255,.06)" }}>
                    <strong style={{ display: "block", fontSize: 19 }}>{distanceTravelled >= 1000 ? `${(distanceTravelled / 1000).toFixed(2)} km` : `${Math.round(distanceTravelled)} m`}</strong>
                    <span className="mappiq-muted">Distance travelled</span>
                  </div>
                  <div style={{ padding: 10, borderRadius: 10, background: "rgba(255,255,255,.06)", gridColumn: "1 / -1" }}>
                    <strong style={{ display: "block", fontSize: 17 }}>{distanceToDestination === null ? "Calculating..." : distanceToDestination >= 1000 ? `${(distanceToDestination / 1000).toFixed(2)} km` : `${Math.round(distanceToDestination)} m`}</strong>
                    <span className="mappiq-muted">Approx. straight-line distance to destination</span>
                  </div>
                </div>
                <button type="button" className="mappiq-feature-button" onClick={stopWalkingNavigation}>
                  Stop navigation
                </button>
              </div>
            )}

            {error && (
              <p className="map-error" role="alert">
                {error}
              </p>
            )}

            {/* ROUTE COMPARISON */}

            {routes.length > 0 && (
              <div className="mappiq-feature-panel">
                <strong>Route comparison</strong>
                <p className="mappiq-muted">
                  {routes.length} route option(s) returned
                </p>

                {routes.map((route, index) => (
                  <button
                    type="button"
                    key={`route-${index}`}
                    onClick={() => selectRoute(index)}
                    className="mappiq-route-option"
                    style={{
                      borderColor:
                        selectedRouteIndex === index
                          ? "#45bdff"
                          : "rgba(140,180,220,.2)",
                      background:
                        selectedRouteIndex === index
                          ? "rgba(35,135,220,.2)"
                          : "rgba(8,20,38,.45)",
                    }}
                  >
                    <span>
                      <strong>
                        {index === fastestRouteIndex
                          ? "⚡ Fastest Route"
                          : index === shortestRouteIndex
                            ? "📍 Shortest Route"
                            : `Alternative ${index + 1}`}
                      </strong>

                      <small>
                        Distance: {formatDistance(route.distance)}
                      </small>

                      <small>
                        Travel time: {formatDuration(route.duration)}
                      </small>

                      <small>
                        Arrival: {formatArrivalTime(route.duration)}
                      </small>

                      <small>
                        Traffic: {getRouteCongestion(route).level}
                      </small>

                      {index !== fastestRouteIndex && fastestRouteIndex >= 0 && (
                        <small className="mappiq-route-comparison-info">
                          +{formatDuration(
                            Math.max(
                              0,
                              route.duration - routes[fastestRouteIndex].duration
                            )
                          )} slower than fastest route
                        </small>
                      )}

                      {index !== shortestRouteIndex && shortestRouteIndex >= 0 && (
                        <small className="mappiq-route-comparison-info">
                          +{formatDistance(
                            Math.max(
                              0,
                              route.distance - routes[shortestRouteIndex].distance
                            )
                          )} longer than shortest route
                        </small>
                      )}

                      {getRouteCongestion(route).incidents.length > 0 && (
                        <small className="mappiq-route-incidents">
                          {getRouteCongestion(route).incidents.length} reported
                          incident(s)
                        </small>
                      )}
                    </span>

                    {selectedRouteIndex === index && (
                      <span>✓</span>
                    )}
                  </button>
                ))}
              </div>
            )}

            {/* SAVE LOCATION */}

            <div className="mappiq-feature-panel">
              <strong>My Places</strong>
              <p className="mappiq-muted">
                Save locations on this device.
              </p>

              <button
                type="button"
                className="mappiq-feature-button"
                onClick={() => setShowSavePlace((value) => !value)}
              >
                + Save selected location
              </button>

              {showSavePlace && (
                <div className="mappiq-save-form">
                  <input
                    value={savePlaceName}
                    onChange={(event) =>
                      setSavePlaceName(event.target.value)
                    }
                    placeholder="e.g. My College"
                  />

                  <select
                    value={savePlaceCategory}
                    onChange={(event) =>
                      setSavePlaceCategory(event.target.value)
                    }
                  >
                    <option>Favourite</option>
                    <option>Home</option>
                    <option>College</option>
                    <option>Office</option>
                  </select>

                  <button
                    type="button"
                    className="mappiq-feature-button"
                    onClick={saveCurrentPlace}
                  >
                    Save place
                  </button>
                </div>
              )}

              {savedPlaces.length === 0 && (
                <p className="mappiq-muted">
                  No saved places yet.
                </p>
              )}

              {savedPlaces.map((place) => (
                <div className="mappiq-saved-place" key={place.id}>
                  <button
                    type="button"
                    onClick={() => goToSavedPlace(place)}
                  >
                    <strong>{place.name}</strong>
                    <small>{place.category}</small>
                  </button>

                  <button
                    type="button"
                    aria-label={`Remove ${place.name}`}
                    onClick={() => removeSavedPlace(place.id)}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>

            {/* NEARBY PLACES */}

            <div className="mappiq-feature-panel">
              <strong>Nearby Places</strong>

              <p className="mappiq-muted">
                {placesLoading
                  ? "Discovering nearby places..."
                  : `${placesCount} places found`}
              </p>

              {placesZoomHint && (
                <p className="mappiq-muted">
                  Zoom in to level 13 or closer to discover places.
                </p>
              )}

              {placesError && (
                <p className="map-error">{placesError}</p>
              )}

              <small className="mappiq-attribution">
                Place data: Mapbox and © OpenStreetMap contributors
              </small>
            </div>
          </div>

          {/* SIDEBAR TIP */}

          <div className="map-sidebar-tip">
            <span>✦</span>
            <div>
              <strong>Your journey, your way.</strong>
              <p>Explore, save and compare your routes.</p>
            </div>
          </div>

          <div className="map-sidebar-footer">
            <span className="map-live-dot" />
            {mapReady ? "Map is ready" : "Connecting to map..."}
          </div>
        </aside>

        {/* MAP AREA */}

        <section className="map-view-section">
          <div className="map-top-label">
            <span>⌖</span>
            <div>
              <strong>Explore your surroundings</strong>
              <small>Interactive 3D map</small>
            </div>
          </div>

          <div className="mappiq-map-controls">
            <button
              type="button"
              className={trafficEnabled ? "active" : ""}
              onClick={toggleTraffic}
              disabled={!mapReady || !trafficAvailable}
            >
              {trafficEnabled ? "● Traffic ON" : "Traffic OFF"}
            </button>
          </div>

          {trafficEnabled && (
            <div className="mappiq-traffic-panel">
              <div className="mappiq-traffic-panel-heading">
                <strong>Live Traffic Intelligence</strong>
                <span className="mappiq-traffic-live">● LIVE DATA</span>
              </div>

              <div className="mappiq-traffic-legend">
                <span><i className="traffic-dot traffic-low" /> Low</span>
                <span><i className="traffic-dot traffic-moderate" /> Moderate</span>
                <span><i className="traffic-dot traffic-heavy" /> Heavy</span>
                <span><i className="traffic-dot traffic-severe" /> Severe</span>
                <span><i className="traffic-dot traffic-closed" /> Closed</span>
              </div>

              <div className="mappiq-traffic-counts">
                <div><strong>{trafficStats.total}</strong><small>Road segments</small></div>
                <div><strong>{trafficStats.heavy + trafficStats.severe}</strong><small>Heavy / severe</small></div>
                <div><strong>{trafficStats.closed}</strong><small>Closed roads</small></div>
              </div>

              <div className="mappiq-traffic-breakdown">
                <span>Low <b>{trafficStats.low}</b></span>
                <span>Moderate <b>{trafficStats.moderate}</b></span>
                <span>Heavy <b>{trafficStats.heavy}</b></span>
                <span>Severe <b>{trafficStats.severe}</b></span>
              </div>

              {selectedTrafficRoad && (
                <div className="mappiq-selected-road">
                  <strong>{selectedTrafficRoad.roadClass}</strong>
                  <span>
                    {selectedTrafficRoad.closed
                      ? "Road closed"
                      : `Congestion: ${
                          selectedTrafficRoad.congestion === "unknown"
                            ? "No level reported"
                            : selectedTrafficRoad.congestion
                        }`}
                  </span>
                  <small>Click another colored road segment to inspect it.</small>
                </div>
              )}

              {!selectedTrafficRoad && (
                <p className="mappiq-muted">
                  Click a colored road on the map to inspect its congestion.
                </p>
              )}

              <small className="mappiq-traffic-disclaimer">
                Counts are visible road segments in the current map view, not
                vehicle counts. Traffic coverage varies by road and area.
              </small>
            </div>
          )}

          <div className="mappiq-weather-card">
            <div className="mappiq-weather-heading">
              <strong>Weather near map</strong>
              <span>{weatherLoading ? "Updating..." : "Current"}</span>
            </div>

            {weather && (
              <>
                <div className="mappiq-weather-temperature">
                  {Math.round(weather.temperature)}°C
                </div>
                <div className="mappiq-weather-description">
                  {WEATHER_CODES[weather.weatherCode] || "Weather conditions"}
                </div>
                <div className="mappiq-weather-details">
                  <span>Feels {Math.round(weather.apparentTemperature)}°C</span>
                  <span>Humidity {weather.humidity}%</span>
                  <span>Wind {weather.windSpeed} km/h</span>
                  <span>Rain {weather.precipitation} mm</span>
                </div>
              </>
            )}

            {!weather && weatherLoading && (
              <p>Loading weather information...</p>
            )}

            {weatherError && (
              <p>{weatherError}</p>
            )}

            <small>Weather data: Open-Meteo</small>
          </div>

          {!trafficAvailable && (
            <div className="mappiq-traffic-warning">
              Traffic layer is unavailable. Check Mapbox token access.
            </div>
          )}

          <div
            className="map-container"
            ref={mapContainer}
          />

          {!mapReady && (
            <div className="map-loading">
              <div className="map-loader" />
              <span>Preparing your map...</span>
            </div>
          )}

          {mapError && (
            <div className="map-error" role="alert">
              {mapError}
            </div>
          )}

          <div className="map-bottom-label">
            <span className="map-live-dot" />
            MAPBOX MAP ENGINE
          </div>
        </section>
      </section>
    </main>
  );
}
