import { LoadableButton } from "@/components/loadable-button.tsx";
import { Button } from "@/components/ui/button.tsx";
import { fetchGeocode, type GeocodeCandidate } from "@/features/map/geocode.ts";
import { toastApiError } from "@/utils/toast.ts";
import { Box } from "@chakra-ui/react";
import { useEffect, useRef, useState } from "react";

interface AddressGeocodeControlProps {
  address: string;
  /** Changes whenever coordinates are edited manually or via map click, cancelling in-flight geocodes. */
  coordsKey: string;
  onApply: (candidate: GeocodeCandidate) => void;
  canPickOnMap?: boolean;
}

export function AddressGeocodeControl({
  address,
  coordsKey,
  onApply,
  canPickOnMap = false,
}: AddressGeocodeControlProps) {
  const [result, setResult] = useState<{
    address: string;
    candidates: GeocodeCandidate[];
    selectedIndex: number;
  } | null>(null);
  const latestRequestRef = useRef(0);
  const trimmed = address.trim();

  // Any edit to the address or coordinates invalidates an in-flight geocode response.
  useEffect(() => {
    latestRequestRef.current += 1;
  }, [trimmed, coordsKey]);

  const activeResult = result?.address === trimmed ? result : null;

  const handleGeocode = async () => {
    if (!trimmed) {
      return;
    }
    const requestId = ++latestRequestRef.current;
    const res = await fetchGeocode(trimmed);
    if (requestId !== latestRequestRef.current) {
      return;
    }
    if (!res.ok) {
      toastApiError(res.error);
      return;
    }
    setResult({
      address: trimmed,
      candidates: res.data,
      selectedIndex: 0,
    });
    if (res.data[0]) {
      onApply(res.data[0]);
    }
  };

  const handlePickCandidate = (index: number) => {
    if (!activeResult) {
      return;
    }
    const candidate = activeResult.candidates[index];
    if (!candidate) {
      return;
    }
    setResult({ ...activeResult, selectedIndex: index });
    onApply(candidate);
  };

  const selected = activeResult?.candidates[activeResult.selectedIndex];

  return (
    <Box mt="6px" display="flex" flexDirection="column" gap="6px">
      <Box display="flex" alignItems="center" gap="8px" flexWrap="wrap">
        <LoadableButton
          type="button"
          variant="plain"
          px="10px"
          py="5px"
          h="auto"
          minH="auto"
          fontSize="12px"
          fontWeight={500}
          rounded="nmMd"
          bg="nm.paper"
          color="nm.ink"
          border="1px solid"
          borderColor="nm.line"
          _hover={{ borderColor: "nm.ink" }}
          disabled={!trimmed}
          onClick={handleGeocode}
        >
          住所から座標を取得
        </LoadableButton>
        {selected && (
          <Box fontSize="11px" color="nm.inkMuted">
            取得:{selected.title}(
            <a
              href="https://geocode.csis.u-tokyo.ac.jp/"
              target="_blank"
              rel="noreferrer"
            >
              CSISシンプルジオコーディング実験を利用
            </a>
            )
          </Box>
        )}
        {activeResult && activeResult.candidates.length === 0 && (
          <Box fontSize="11px" color="nm.shuDeep">
            {canPickOnMap
              ? "該当する住所が見つかりませんでした。番地を調整するか、右の地図をクリックして位置を指定してください。"
              : "該当する住所が見つかりませんでした。番地を調整するか、緯度･経度を直接入力してください。"}
          </Box>
        )}
      </Box>
      {activeResult && activeResult.candidates.length > 1 && (
        <Box display="flex" flexWrap="wrap" gap="4px">
          {activeResult.candidates.map((candidate, index) => {
            const isSelected = index === activeResult.selectedIndex;
            return (
              <Button
                key={`${candidate.title}-${candidate.lat}-${candidate.lng}`}
                type="button"
                variant="plain"
                px="8px"
                py="3px"
                h="auto"
                minH="auto"
                fontSize="11px"
                rounded="nmSm"
                bg={isSelected ? "nm.ink" : "nm.bg"}
                color={isSelected ? "nm.paper" : "nm.inkMuted"}
                border="1px solid"
                borderColor={isSelected ? "nm.ink" : "nm.line"}
                onClick={() => handlePickCandidate(index)}
              >
                {candidate.title}
              </Button>
            );
          })}
        </Box>
      )}
    </Box>
  );
}
