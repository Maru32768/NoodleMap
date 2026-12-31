import { SegmentedPicker } from "@/components/segmented-picker.tsx";
import { selectTheme } from "@/components/select-theme.ts";
import { isValidLatLng } from "@/features/map/lat-lng.ts";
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
  responseList,
  withApiResult,
} from "@/utils/request.ts";
import { toastApiError } from "@/utils/toast.ts";
import { Box, VStack } from "@chakra-ui/react";
import { useEffect, useRef, useState } from "react";
import { components as selectComponents, type MenuProps } from "react-select";
import Select from "react-select/base";
import { useDebouncedCallback } from "use-debounce";

type PlaceSuggestion = components["schemas"]["PlaceSuggestion"];

const AUTOCOMPLETE = "/api/v1/auth/google-places/autocomplete";

const NO_SHOPS: Shop[] = [];
const noop = () => {};

// Google Maps Platform terms forbid showing Places content with or near a
// non-Google map, so the search and the MapLibre map never share the pane.
type View = "map" | "search";
const VIEW_OPTIONS = [
  { id: "map", label: "地図" },
  { id: "search", label: "Google Place ID検索" },
] as const;

interface PlaceOption {
  label: string;
  value: string;
}

// Autocomplete shown without a Google map must carry this text inside the list's container,
// above the list so a short pane cannot clip it.
// https://developers.google.com/maps/documentation/places/web-service/place-autocomplete
function MenuWithGoogleAttribution(props: MenuProps<PlaceOption, false>) {
  return (
    <selectComponents.Menu {...props}>
      <Box
        px="12px"
        py="6px"
        borderBottom="1px solid var(--nm-google-attribution-line, #e0e0e0)"
        textAlign="right"
        fontFamily="Roboto, sans-serif"
        fontSize="12px"
        fontWeight={400}
        letterSpacing="normal"
        whiteSpace="nowrap"
        color="var(--nm-google-attribution, #5e5e5e)"
      >
        {/* A plain element: Chakra reads a translate prop as the CSS property. */}
        <span translate="no">Google Maps</span>
      </Box>
      {props.children}
    </selectComponents.Menu>
  );
}

function fetchSuggestions(q: string, near?: { lat: number; lng: number }) {
  return withApiResult<
    PlaceSuggestion[],
    ApiErrorBodyFor<typeof AUTOCOMPLETE, "get">
  >(AUTOCOMPLETE, async () => {
    const res = await apiClient.GET(AUTOCOMPLETE, {
      params: { query: { q, lat: near?.lat, lng: near?.lng } },
      parseAs: "arrayBuffer",
    });
    if (res.error || !res.response.ok) {
      return apiError(AUTOCOMPLETE, res.response, res.error);
    }
    const suggestions = responseList(res.data, "suggestions");
    if (
      res.response.status !== 200 ||
      !Array.isArray(suggestions) ||
      !suggestions.every(
        (item) =>
          typeof item?.placeId === "string" &&
          item.placeId.trim() !== "" &&
          typeof item.mainText === "string" &&
          item.mainText.trim() !== "" &&
          (item.secondaryText === undefined ||
            typeof item.secondaryText === "string"),
      )
    ) {
      return apiError(AUTOCOMPLETE, res.response, undefined);
    }
    return apiOk(suggestions);
  });
}

interface Props {
  onSelect: (placeId: string) => void;
  /** Pin to show on the map (e.g. from geocoding or clicking the map). */
  pin?: { lat: number; lng: number } | null;
  /** Called when the admin clicks the map to set or fine-tune coordinates. */
  onMapClick?: (latlng: { lat: number; lng: number }) => void;
  /** Where to center the map and bias the Place ID search, e.g. where a photo was taken. */
  near?: { lat: number; lng: number };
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
  const [view, setView] = useState<View>("map");

  const validPin = isValidLatLng(pin) ? pin : null;
  const pinLat = validPin?.lat;
  const pinLng = validPin?.lng;
  useEffect(() => {
    if (pinLat !== undefined && pinLng !== undefined) {
      mapRef.current?.panTo([pinLat, pinLng], { animate: true });
    }
  }, [pinLat, pinLng]);

  const options: PlaceOption[] = suggestions.map((x) => ({
    label: x.secondaryText ? `${x.mainText} ${x.secondaryText}` : x.mainText,
    value: x.placeId,
  }));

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
      <Box px="12px" py="8px">
        <SegmentedPicker
          label="表示の切り替え"
          variant="segment"
          options={VIEW_OPTIONS}
          value={view}
          onChange={setView}
        />
      </Box>
      {view === "search" && notConfigured && (
        <Box p="16px" fontSize="12px" color="nm.inkMuted">
          Google Place ID検索を利用できません。Place
          IDはフォームに直接入力できます。
        </Box>
      )}
      {view === "search" && !notConfigured && (
        <Select
          aria-label="Google Place IDを検索"
          placeholder="店名や住所で検索"
          loadingMessage={() => "検索中"}
          noOptionsMessage={({ inputValue }) =>
            inputValue.trim() ? "該当する場所がありません" : "店名や住所を入力してください"
          }
          isLoading={isLoading}
          options={options}
          components={{ Menu: MenuWithGoogleAttribution }}
          theme={selectTheme}
          // Google already matched these; react-select's text filter would hide valid hits.
          filterOption={null}
          // The picked place lives on only as its Place ID: a kept value would show Google content outside the menu's attribution.
          value={null}
          onChange={(x) => {
            if (x) {
              querySuggestions.cancel();
              latestQueryRef.current += 1;
              setSuggestions([]);
              setInputText("");
              setIsLoading(false);
              onSelect(x.value);
              setView("map");
            }
          }}
          inputValue={inputText}
          onInputChange={(x) => {
            setInputText(x);
            setSuggestions([]);
            const query = ++latestQueryRef.current;
            const trimmed = x.trim();
            setIsLoading(trimmed !== "");
            if (trimmed) {
              void querySuggestions(trimmed, query);
            } else {
              querySuggestions.cancel();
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
      {view === "map" && (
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
      )}
    </VStack>
  );
}
