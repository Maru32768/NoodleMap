import { Map, MapHandle } from "@/features/map/map.tsx";
import { DEFAULT_MAP_VIEW } from "@/features/search/search-state-storage.ts";
import type { Shop } from "@/features/shops/api/use-shops.ts";
import type { components } from "@/generated/api.ts";
import {
  ApiError,
  ApiErrorBodyFor,
  apiClient,
  apiError,
  apiOk,
  withApiResult,
} from "@/utils/request.ts";
import { toastApiError } from "@/utils/toast.ts";
import { Box, VStack } from "@chakra-ui/react";
import { useEffect, useRef, useState } from "react";
import Select from "react-select/base";
import { useDebouncedCallback } from "use-debounce";

export type PlaceIdSelection = components["schemas"]["PlaceSuggestion"];
type PlaceSuggestion = components["schemas"]["PlaceSuggestion"];

const AUTOCOMPLETE = "/api/v1/auth/google-places/autocomplete";

const NO_SHOPS: Shop[] = [];
const noop = () => {};

function fetchSuggestions(q: string, near?: { lat: number; lng: number }) {
  return withApiResult<
    PlaceSuggestion[],
    ApiErrorBodyFor<typeof AUTOCOMPLETE, "get">
  >(AUTOCOMPLETE, async () => {
    const res = await apiClient.GET(AUTOCOMPLETE, {
      params: { query: { q, lat: near?.lat, lng: near?.lng } },
    });
    if (res.error || !res.response.ok) {
      return apiError(AUTOCOMPLETE, res.response, res.error);
    }
    return apiOk(res.data.suggestions);
  });
}

interface Props {
  onSelect: (res: PlaceIdSelection) => void;
  /** Pin to show on the map (e.g. from geocoding or clicking the map). */
  pin?: { lat: number; lng: number } | null;
  /** Called when the admin clicks the map to set or fine-tune coordinates. */
  onMapClick?: (latlng: { lat: number; lng: number }) => void;
  /** Where to center the map and bias the Place ID search, e.g. where a photo was taken. */
  near?: { lat: number; lng: number };
}

function isValidLatLng(
  point: { lat: number; lng: number } | null | undefined,
): point is { lat: number; lng: number } {
  return (
    !!point &&
    Number.isFinite(point.lat) &&
    Number.isFinite(point.lng) &&
    point.lat >= -90 &&
    point.lat <= 90 &&
    point.lng >= -180 &&
    point.lng <= 180
  );
}

export function GooglePlaceFinder({ onSelect, pin, onMapClick, near }: Props) {
  // Only the latest input may update suggestions, so slow stale responses are dropped.
  const latestQueryRef = useRef(0);
  const mapRef = useRef<MapHandle>(null);
  const [inputText, setInputText] = useState("");
  const [isSelectMenuOpen, setIsSelectMenuOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [notConfigured, setNotConfigured] = useState(false);
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [selectedPlaceId, setSelectedPlaceId] = useState<string>();

  const validPin = isValidLatLng(pin) ? pin : null;
  const pinLat = validPin?.lat;
  const pinLng = validPin?.lng;
  useEffect(() => {
    if (pinLat !== undefined && pinLng !== undefined) {
      mapRef.current?.panTo([pinLat, pinLng], { animate: true });
    }
  }, [pinLat, pinLng]);

  const options = suggestions.map((x) => ({
    label: x.secondaryText ? `${x.mainText} ${x.secondaryText}` : x.mainText,
    value: x.placeId,
    suggestion: x,
  }));
  const selectedOption = options.find((x) => x.value === selectedPlaceId);

  const handleError = (error: ApiError) => {
    if (error.type === "google_places_not_configured") {
      setNotConfigured(true);
      return;
    }
    toastApiError(error);
  };

  const querySuggestions = useDebouncedCallback(
    async (input: string, query: number) => {
      const res = await fetchSuggestions(input, near);
      if (query !== latestQueryRef.current) {
        return;
      }
      setIsLoading(false);
      if (!res.ok) {
        handleError(res.error);
        return;
      }
      setSuggestions(res.data);
    },
    200,
  );

  return (
    <VStack alignItems="stretch" boxSize="full" gap="0">
      {notConfigured ? (
        <Box p="16px" fontSize="12px" color="nm.inkMuted">
          Google Place
          ID検索を利用できません。Place IDはフォームに直接入力できます。
        </Box>
      ) : (
        <Select
          aria-label="Google Place IDを検索"
          isLoading={isLoading}
          options={options}
          // Google already matched these; react-select's text filter would hide valid hits.
          filterOption={null}
          value={selectedOption}
          onChange={(x) => {
            setSelectedPlaceId(x?.value);
            if (x) {
              querySuggestions.cancel();
              onSelect(x.suggestion);
            }
          }}
          inputValue={inputText}
          onInputChange={(x) => {
            setInputText(x);
            const query = ++latestQueryRef.current;
            setIsLoading(x !== "");
            if (x !== "") {
              void querySuggestions(x, query);
            }
          }}
          menuIsOpen={isSelectMenuOpen}
          onMenuOpen={() => {
            setIsSelectMenuOpen(true);
          }}
          onMenuClose={() => {
            setIsSelectMenuOpen(false);
          }}
        />
      )}
      <Box flex="1" minH="200px">
        <Map
          ref={mapRef}
          initialCenter={
            validPin
              ? [validPin.lat, validPin.lng]
              : isValidLatLng(near)
                ? [near.lat, near.lng]
                : DEFAULT_MAP_VIEW.center
          }
          initialZoom={16}
          shops={NO_SHOPS}
          selectedId={null}
          onSelect={noop}
          onMoveEnd={noop}
          onMapClick={onMapClick}
          draftLatLng={validPin}
        />
      </Box>
    </VStack>
  );
}
