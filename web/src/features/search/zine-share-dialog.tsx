import { ModalDialog } from "@/components/modal-dialog.tsx";
import { Button } from "@/components/ui/button.tsx";
import { toaster } from "@/components/ui/toaster.tsx";
import type { MapBounds } from "@/features/map/map-handle.ts";
import type { MapView } from "@/features/search/search-state-storage.ts";
import {
  buildZineUrl,
  suggestZineTitle,
} from "@/features/search/search-url.ts";
import type { SearchFilters } from "@/features/search/utils.ts";
import type { Shop } from "@/features/shops/api/use-shops.ts";
import { toastError } from "@/utils/toast.ts";
import { Box, chakra, Image, Input } from "@chakra-ui/react";
import { useMemo, useState } from "react";
import { LuBookOpen, LuCopy, LuExternalLink } from "react-icons/lu";

function compareZineCoverShop(a: Shop, b: Shop): number {
  const rateDiff = (b.rate ?? 0) - (a.rate ?? 0);
  if (rateDiff !== 0) {
    return rateDiff;
  }
  const countDiff = b.mealRecordCount - a.mealRecordCount;
  if (countDiff !== 0) {
    return countDiff;
  }
  return a.id.localeCompare(b.id);
}

function pickZinePreviewPhotos(listShops: readonly Shop[]): string[] {
  return [...listShops]
    .sort(compareZineCoverShop)
    .map((s) => s.coverThumbUrl ?? s.coverPhotoUrl)
    .filter((u): u is string => Boolean(u))
    .slice(0, 4);
}

export function ZineShareDialog({
  open,
  onOpenChange,
  query,
  filters,
  mapView,
  mapBounds,
  inViewport,
  listShops,
  onPreviewZine,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  query: string;
  filters: SearchFilters;
  mapView: MapView;
  mapBounds: MapBounds | null;
  inViewport: boolean;
  listShops: readonly Shop[];
  onPreviewZine: (url: string) => void;
}) {
  const defaultTitle = useMemo(
    () => suggestZineTitle({ query, filters, listShops }),
    [query, filters, listShops],
  );
  const [title, setTitle] = useState(defaultTitle);
  const [note, setNote] = useState("");

  const previewPhotos = useMemo(
    () => pickZinePreviewPhotos(listShops),
    [listShops],
  );

  const shareUrl = useMemo(
    () =>
      buildZineUrl({
        origin: typeof window === "undefined" ? "" : window.location.origin,
        title,
        note,
        query,
        filters,
        mapView,
        bounds: inViewport ? mapBounds : null,
        inViewport,
      }),
    [title, note, query, filters, mapView, mapBounds, inViewport],
  );

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      toaster.success({ description: "特集ZineのURLをコピーしました" });
    } catch {
      toastError({ title: "URLをコピーできませんでした" });
    }
  };

  return (
    <ModalDialog
      open={open}
      onOpenChange={onOpenChange}
      width="520px"
      title="今の地図を特集Zineとして共有"
    >
      <Box display="flex" flexDirection="column" gap="0.875rem">
        <Box fontSize="0.75rem" color="nm.inkMuted" lineHeight="1.5">
          現在の絞り込み条件と地図範囲を1本のURLにまとめます。SNS等で共有すると、上位4軒の丼写真を並べた特集OGPカードが生成されます。
        </Box>

        {/* 4-split bowl collage OGP preview */}
        <Box
          position="relative"
          aspectRatio="1200 / 630"
          w="full"
          borderRadius="nmMd"
          overflow="hidden"
          bg="nm.bgSoft"
          border="1px solid"
          borderColor="nm.line"
        >
          {previewPhotos.length > 0 ? (
            <Box
              display="grid"
              w="full"
              h="full"
              gap="2px"
              bg="nm.paper"
              gridTemplateColumns={
                previewPhotos.length === 1
                  ? "minmax(0, 1fr)"
                  : previewPhotos.length === 3
                    ? "repeat(3, minmax(0, 1fr))"
                    : "repeat(2, minmax(0, 1fr))"
              }
              gridTemplateRows={
                previewPhotos.length >= 4
                  ? "repeat(2, minmax(0, 1fr))"
                  : "minmax(0, 1fr)"
              }
            >
              {previewPhotos.map((src, i) => (
                <Image
                  key={`${src}-${i}`}
                  src={src}
                  alt=""
                  w="full"
                  h="full"
                  minW="0"
                  minH="0"
                  objectFit="cover"
                />
              ))}
            </Box>
          ) : (
            <Box
              w="full"
              h="full"
              display="grid"
              placeItems="center"
              color="nm.inkFaint"
              fontSize="0.75rem"
            >
              写真付きの店舗が無い場合は和紙カードで表示されます
            </Box>
          )}
          <Box
            position="absolute"
            inset="0"
            background={
              previewPhotos.length > 0
                ? "linear-gradient(180deg, rgba(0,0,0,0.06) 0%, rgba(0,0,0,0.68) 62%, rgba(0,0,0,0.88) 100%)"
                : "none"
            }
            display="flex"
            flexDirection="column"
            justifyContent="flex-end"
            p="0.875rem"
          >
            <Box display="flex" alignItems="center" gap="0.375rem" mb="0.25rem">
              <Box
                as="span"
                px="0.375rem"
                py="0.0625rem"
                borderRadius="3px"
                bg="nm.shu"
                color="nm.paper"
                fontFamily="mono"
                fontSize="0.5625rem"
                fontWeight={700}
              >
                特集ZINE
              </Box>
              <Box
                as="span"
                px="0.375rem"
                py="0.0625rem"
                borderRadius="3px"
                bg={
                  previewPhotos.length > 0
                    ? "rgba(250,246,236,0.22)"
                    : "nm.paper"
                }
                color={previewPhotos.length > 0 ? "nm.paper" : "nm.ink"}
                fontFamily="mono"
                fontSize="0.5625rem"
                fontWeight={700}
              >
                {listShops.length}軒収録
              </Box>
            </Box>
            <Box
              fontFamily="display"
              fontSize="1rem"
              fontWeight={700}
              color={previewPhotos.length > 0 ? "nm.paper" : "nm.ink"}
              lineHeight="1.3"
            >
              {title.trim() || "Maru's Noodle Map特集"}
            </Box>
            {note.trim() && (
              <Box
                fontSize="0.6875rem"
                color={
                  previewPhotos.length > 0
                    ? "rgba(250,246,236,0.86)"
                    : "nm.inkMuted"
                }
                mt="0.125rem"
                whiteSpace="nowrap"
                overflow="hidden"
                textOverflow="ellipsis"
              >
                {note.trim()}
              </Box>
            )}
          </Box>
        </Box>

        <Box>
          <chakra.label
            htmlFor="zine-title-input"
            display="block"
            fontSize="0.75rem"
            fontWeight={600}
            color="nm.inkSoft"
            mb="0.25rem"
          >
            特集タイトル
          </chakra.label>
          <Input
            id="zine-title-input"
            value={title}
            maxLength={60}
            onChange={(e) => setTitle(e.target.value)}
            bg="nm.bg"
            borderColor="nm.line"
            size="sm"
          />
        </Box>

        <Box>
          <chakra.label
            htmlFor="zine-note-input"
            display="block"
            fontSize="0.75rem"
            fontWeight={600}
            color="nm.inkSoft"
            mb="0.25rem"
          >
            ひとことメモ(任意)
          </chakra.label>
          <Input
            id="zine-note-input"
            value={note}
            maxLength={140}
            placeholder="例: 週末に巡りたい手打ち麺の推し4軒"
            onChange={(e) => setNote(e.target.value)}
            bg="nm.bg"
            borderColor="nm.line"
            size="sm"
          />
        </Box>

        <Box display="flex" gap="0.5rem" justifyContent="flex-end" pt="0.25rem">
          <Button
            variant="outline"
            size="sm"
            borderColor="nm.lineStrong"
            color="nm.ink"
            onClick={() => {
              onOpenChange(false);
              onPreviewZine(shareUrl);
            }}
          >
            <LuBookOpen size={14} aria-hidden="true" />
            特集表示を試す
          </Button>
          <Button
            size="sm"
            bg="nm.shu"
            color="nm.paper"
            _hover={{ bg: "nm.shuDeep" }}
            onClick={handleCopy}
          >
            <LuCopy size={14} aria-hidden="true" />
            特集URLをコピー
          </Button>
        </Box>

        <Box
          display="flex"
          alignItems="center"
          gap="0.375rem"
          px="0.625rem"
          py="0.375rem"
          bg="nm.bg"
          borderRadius="nmSm"
          fontSize="0.6875rem"
          fontFamily="mono"
          color="nm.inkMuted"
          overflow="hidden"
        >
          <LuExternalLink size={12} style={{ flexShrink: 0 }} aria-hidden="true" />
          <Box
            as="span"
            whiteSpace="nowrap"
            overflow="hidden"
            textOverflow="ellipsis"
          >
            {shareUrl}
          </Box>
        </Box>
      </Box>
    </ModalDialog>
  );
}
