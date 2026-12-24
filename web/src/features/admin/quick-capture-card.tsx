import { LoadableButton } from "@/components/loadable-button.tsx";
import { Button } from "@/components/ui/button.tsx";
import { toaster } from "@/components/ui/toaster.tsx";
import { distanceM } from "@/features/map/lat-lng.ts";
import {
  type MealRecordInput,
  type MealRecordStatus,
  postMealRecord,
  putMealRecord,
  useRevalidateRecords,
} from "@/features/meal-records/api/use-meal-records.ts";
import { uploadMealRecordImage } from "@/features/meal-records/api/use-meal-record-images.ts";
import { japanDate } from "@/features/meal-records/eaten-date.ts";
import { prepareImageForUpload } from "@/features/meal-records/prepare-image.ts";
import { matchShop } from "@/features/photo-import/matching.ts";
import { readPhotos } from "@/features/photo-import/photos.ts";
import { createQueryMatcher } from "@/features/search/utils.ts";
import type { Shop } from "@/features/shops/api/use-shops.ts";
import { toastApiError, toastError } from "@/utils/toast.ts";
import { Box, chakra, Image, Input, Textarea } from "@chakra-ui/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { LuCamera, LuMapPin, LuSave, LuSend, LuX } from "react-icons/lu";

const QUICK_SCORES = [60, 70, 80, 90, 100] as const;
const MAX_QUICK_PHOTOS = 10;

interface SelectedPhoto {
  id: string;
  file: File;
  previewUrl: string;
}

interface ShopCandidate {
  shop: Shop;
  distanceMeters: number;
  source: "exif" | "gps";
}

function findShopCandidates(
  exifLoc: { lat: number; lng: number } | null,
  fallbackLoc: { lat: number; lng: number } | null,
  shops: readonly Shop[],
): ShopCandidate[] {
  if (exifLoc) {
    const matched = matchShop(exifLoc, shops);
    if (matched.kind === "auto" || matched.kind === "ambiguous") {
      return matched.candidates.slice(0, 4).map((c) => ({
        shop: c.shop,
        distanceMeters: Math.round(c.distanceM),
        source: "exif",
      }));
    }
  }
  const refLoc = exifLoc ?? fallbackLoc;
  if (!refLoc) {
    return [];
  }
  return shops
    .filter((s) => s.lifecycleStatus !== "closed")
    .map((shop) => ({
      shop,
      distanceMeters: Math.round(distanceM(refLoc, shop)),
      source: exifLoc ? ("exif" as const) : ("gps" as const),
    }))
    .filter((c) => c.distanceMeters <= 1000)
    .sort((a, b) => a.distanceMeters - b.distanceMeters)
    .slice(0, 4);
}

async function readFirstPhotoExif(
  files: readonly File[],
  signal: AbortSignal,
) {
  try {
    const { photos } = await readPhotos(files, {
      signal,
      onProgress: () => {},
    });
    return photos[0] ?? null;
  } catch {
    return null;
  }
}

async function uploadQuickPhotos(
  mealRecordId: string,
  photos: readonly SelectedPhoto[],
): Promise<SelectedPhoto[]> {
  const failed: SelectedPhoto[] = [];
  for (const item of photos) {
    const prepared = await prepareImageForUpload(item.file);
    if (!prepared.ok) {
      failed.push(item);
      continue;
    }
    const uploaded = await uploadMealRecordImage(mealRecordId, prepared.data);
    if (uploaded.kind !== "saved") {
      failed.push(item);
    }
  }
  return failed;
}

export function QuickCaptureCard({
  shops,
  userLocation,
}: {
  shops: readonly Shop[] | undefined;
  userLocation: { lat: number; lng: number } | null;
}) {
  const revalidate = useRevalidateRecords().all;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewUrlsRef = useRef<Set<string>>(new Set());
  const exifGenRef = useRef(0);
  const exifAbortRef = useRef<AbortController | null>(null);

  const [photos, setPhotos] = useState<SelectedPhoto[]>([]);
  const [exifLocation, setExifLocation] = useState<{
    lat: number;
    lng: number;
  } | null>(null);
  const [eatenOn, setEatenOn] = useState<string>(() => japanDate(new Date()));
  const [selectedShopId, setSelectedShopId] = useState<string | null>(null);
  const [shopSearch, setShopSearch] = useState("");
  const [rate, setRate] = useState<number | null>(null);
  const [menuName, setMenuName] = useState("");
  const [note, setNote] = useState("");
  const [readingExif, setReadingExif] = useState(false);
  const [saving, setSaving] = useState(false);
  // Kept when some photos fail upload so retrying appends to the same record instead of duplicating it.
  const [pendingRecordId, setPendingRecordId] = useState<string | null>(null);

  useEffect(() => {
    const urls = previewUrlsRef.current;
    return () => {
      exifAbortRef.current?.abort();
      for (const url of urls) {
        URL.revokeObjectURL(url);
      }
      urls.clear();
    };
  }, []);

  const candidates = useMemo(
    () => (shops ? findShopCandidates(exifLocation, userLocation, shops) : []),
    [exifLocation, userLocation, shops],
  );

  const searchResults = useMemo(() => {
    if (!shops || shopSearch.trim() === "") {
      return [];
    }
    const matches = createQueryMatcher(shopSearch);
    return shops.filter(matches).slice(0, 6);
  }, [shops, shopSearch]);

  const selectedShop = useMemo(
    () => shops?.find((s) => s.id === selectedShopId) ?? null,
    [shops, selectedShopId],
  );

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) {
      return;
    }
    const incoming = [...fileList].slice(0, MAX_QUICK_PHOTOS - photos.length);
    if (incoming.length === 0) {
      toastError({ title: `写真は最大${MAX_QUICK_PHOTOS}枚までです` });
      return;
    }

    const added: SelectedPhoto[] = incoming.map((file, idx) => {
      const previewUrl = URL.createObjectURL(file);
      previewUrlsRef.current.add(previewUrl);
      return { id: `${Date.now()}-${idx}-${file.name}`, file, previewUrl };
    });
    setPhotos((prev) => [...prev, ...added]);

    exifAbortRef.current?.abort();
    const controller = new AbortController();
    exifAbortRef.current = controller;
    const gen = ++exifGenRef.current;

    setReadingExif(true);
    const first = await readFirstPhotoExif(incoming, controller.signal);
    if (gen !== exifGenRef.current) {
      return;
    }
    if (first) {
      setEatenOn(japanDate(first.capturedAt));
      if (first.location) {
        setExifLocation(first.location);
        if (shops) {
          const matched = matchShop(first.location, shops);
          if (matched.kind === "auto") {
            const matchedId = matched.candidates[0].shop.id;
            setSelectedShopId((cur) => cur ?? matchedId);
          }
        }
      }
    }
    setReadingExif(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const removePhoto = (id: string) => {
    const target = photos.find((p) => p.id === id);
    if (target) {
      URL.revokeObjectURL(target.previewUrl);
      previewUrlsRef.current.delete(target.previewUrl);
    }
    setPhotos((prev) => prev.filter((p) => p.id !== id));
  };

  const resetForm = () => {
    exifGenRef.current++;
    exifAbortRef.current?.abort();
    setReadingExif(false);
    for (const p of photos) {
      URL.revokeObjectURL(p.previewUrl);
      previewUrlsRef.current.delete(p.previewUrl);
    }
    setPhotos([]);
    setExifLocation(null);
    setEatenOn(japanDate(new Date()));
    setSelectedShopId(null);
    setShopSearch("");
    setRate(null);
    setMenuName("");
    setNote("");
    setPendingRecordId(null);
  };

  const handleSubmit = async (status: MealRecordStatus) => {
    if (saving) {
      return;
    }
    if (status === "published" && !selectedShopId) {
      toastError({
        title: "店舗を選んでください",
        description: "店舗未選択のまま残す場合は｢下書き保存｣を使ってください",
      });
      return;
    }
    if (
      status === "draft" &&
      photos.length === 0 &&
      !selectedShopId &&
      menuName.trim() === "" &&
      note.trim() === ""
    ) {
      toastError({ title: "写真･店舗･メモのいずれかを入力してください" });
      return;
    }

    setSaving(true);
    const cleanMenu = menuName.trim();
    const cleanNote = note.trim();
    // Quick Capture memo always saves to privateNote so counter notes are never published accidentally.
    const input: MealRecordInput = {
      shopIds: selectedShopId ? [selectedShopId] : [],
      eatenOn: eatenOn || undefined,
      menuItems: cleanMenu ? [{ name: cleanMenu, isLimited: false }] : undefined,
      rate: rate ?? undefined,
      rateShopIds:
        status === "published" && selectedShopId && rate !== null
          ? [selectedShopId]
          : undefined,
      status,
      privateNote: cleanNote || undefined,
    };

    const res = pendingRecordId
      ? await putMealRecord(pendingRecordId, input)
      : await postMealRecord(input);
    if (!res.ok) {
      setSaving(false);
      toastApiError(res.error, { fallbackTitle: "記録を保存できませんでした" });
      return;
    }

    const failedPhotos = await uploadQuickPhotos(res.data.id, photos);
    await revalidate();

    if (failedPhotos.length > 0) {
      // Keep only the failed photos and record id so retrying finishes without duplicating the record.
      const failedIds = new Set(failedPhotos.map((p) => p.id));
      for (const p of photos) {
        if (!failedIds.has(p.id)) {
          URL.revokeObjectURL(p.previewUrl);
          previewUrlsRef.current.delete(p.previewUrl);
        }
      }
      setPhotos(failedPhotos);
      setPendingRecordId(res.data.id);
      setSaving(false);
      toastError({
        title:
          status === "draft"
            ? "下書きを保存しましたが、一部の画像をアップロードできませんでした"
            : "記録を保存しましたが、一部の画像をアップロードできませんでした",
        description: "そのままもう一度保存を押すと残りの画像を再送信します",
      });
      return;
    }

    resetForm();
    setSaving(false);
    toaster.success({
      description:
        status === "draft"
          ? "下書きを保存しました(あとで｢整理する｣から仕上げられます)"
          : "食べた記録を公開保存しました",
    });
  };

  return (
    <Box
      bg="nm.paper"
      border="1px solid"
      borderColor="nm.line"
      rounded="nmLg"
      p={{ base: "14px", md: "18px" }}
      display="flex"
      flexDirection="column"
      gap="12px"
    >
      <Box display="flex" alignItems="center" justifyContent="space-between">
        <Box>
          <Box
            fontFamily="mono"
            fontSize="10px"
            letterSpacing="0.16em"
            color="nm.shu"
            fontWeight={700}
          >
            QUICK CAPTURE
          </Box>
          <Box
            fontFamily="display"
            fontSize="17px"
            fontWeight={700}
            color="nm.ink"
          >
            写真EXIFから15秒記録
          </Box>
        </Box>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          style={{ display: "none" }}
          onChange={(e) => void handleFilesSelected(e.target.files)}
        />
        <Button
          variant="plain"
          px="12px"
          py="8px"
          h="auto"
          minH="auto"
          rounded="nmMd"
          bg="nm.shu"
          color="nm.paper"
          fontSize="12px"
          fontWeight={600}
          _hover={{ bg: "nm.shuDeep" }}
          disabled={saving || photos.length >= MAX_QUICK_PHOTOS}
          onClick={() => fileInputRef.current?.click()}
        >
          <LuCamera size={15} aria-hidden="true" />
          写真を選ぶ
        </Button>
      </Box>

      {photos.length > 0 && (
        <Box display="flex" gap="8px" overflowX="auto" pb="2px">
          {photos.map((p, index) => (
            <Box
              key={p.id}
              position="relative"
              w="72px"
              h="72px"
              flexShrink={0}
              rounded="nmSm"
              overflow="hidden"
              border="1px solid"
              borderColor="nm.line"
            >
              <Image
                src={p.previewUrl}
                alt=""
                w="full"
                h="full"
                objectFit="cover"
              />
              <Button
                variant="plain"
                position="absolute"
                top="2px"
                right="2px"
                w="24px"
                h="24px"
                minW="24px"
                minH="24px"
                p="0"
                rounded="full"
                bg="rgba(26,22,20,0.75)"
                color="white"
                aria-label={`写真${index + 1}を外す`}
                onClick={() => removePhoto(p.id)}
              >
                <LuX size={12} aria-hidden="true" />
              </Button>
            </Box>
          ))}
        </Box>
      )}

      {readingExif && (
        <Box fontSize="11px" color="nm.inkMuted">
          写真のEXIF日時･位置情報を読み取り中...
        </Box>
      )}

      {/* Shop selection: EXIF / GPS candidates + quick text picker */}
      <Box display="flex" flexDirection="column" gap="6px">
        <Box
          display="flex"
          alignItems="center"
          justifyContent="space-between"
          fontSize="11px"
          color="nm.inkMuted"
        >
          <span>店舗(下書きなら未選択でもOK)</span>
          <chakra.input
            type="date"
            aria-label="食べた日"
            value={eatenOn}
            onChange={(e) => setEatenOn(e.target.value)}
            fontFamily="mono"
            fontSize="11px"
            color="nm.inkSoft"
            bg="nm.bg"
            border="1px solid"
            borderColor="nm.line"
            rounded="nmSm"
            px="6px"
            py="2px"
          />
        </Box>

        {selectedShop ? (
          <Box
            display="flex"
            alignItems="center"
            justifyContent="space-between"
            px="10px"
            py="8px"
            bg="#fdf3f0"
            border="1px solid"
            borderColor="nm.shu"
            rounded="nmMd"
          >
            <Box fontSize="13px" fontWeight={700} color="nm.ink">
              {selectedShop.name}
            </Box>
            <Button
              variant="plain"
              minW="auto"
              minH="auto"
              h="auto"
              p="2px"
              fontSize="11px"
              color="nm.inkMuted"
              onClick={() => setSelectedShopId(null)}
            >
              変更
            </Button>
          </Box>
        ) : (
          <>
            {candidates.length > 0 && (
              <Box display="flex" flexWrap="wrap" gap="6px">
                {candidates.map((c) => (
                  <Button
                    key={c.shop.id}
                    variant="plain"
                    minW="auto"
                    minH="auto"
                    h="auto"
                    px="10px"
                    py="5px"
                    rounded="full"
                    bg="nm.bg"
                    border="1px solid"
                    borderColor="nm.lineStrong"
                    fontSize="12px"
                    color="nm.ink"
                    _hover={{ borderColor: "nm.shu", color: "nm.shu" }}
                    onClick={() => {
                      setSelectedShopId(c.shop.id);
                      setShopSearch("");
                    }}
                  >
                    <LuMapPin size={11} aria-hidden="true" />
                    {c.shop.name}
                    <Box
                      as="span"
                      fontFamily="mono"
                      fontSize="10px"
                      color="nm.inkMuted"
                    >
                      {c.distanceMeters}m
                    </Box>
                  </Button>
                ))}
              </Box>
            )}
            <Input
              size="sm"
              bg="nm.bg"
              borderColor="nm.line"
              aria-label="店舗を名前で検索"
              placeholder="店名で検索して選択..."
              value={shopSearch}
              onChange={(e) => setShopSearch(e.target.value)}
            />
            {searchResults.length > 0 && (
              <Box
                display="flex"
                flexDirection="column"
                border="1px solid"
                borderColor="nm.line"
                rounded="nmMd"
                overflow="hidden"
                bg="nm.paper"
              >
                {searchResults.map((s) => (
                  <Button
                    key={s.id}
                    variant="plain"
                    justifyContent="space-between"
                    px="10px"
                    py="7px"
                    h="auto"
                    minH="auto"
                    rounded="0"
                    borderBottom="1px solid"
                    borderBottomColor="nm.lineFaint"
                    _last={{ borderBottom: "0" }}
                    _hover={{ bg: "nm.bg" }}
                    fontSize="12px"
                    color="nm.ink"
                    onClick={() => {
                      setSelectedShopId(s.id);
                      setShopSearch("");
                    }}
                  >
                    <span>{s.name}</span>
                    <Box
                      as="span"
                      fontSize="10px"
                      color="nm.inkMuted"
                      fontFamily="mono"
                    >
                      {s.category === "udon" ? "うどん" : "ラーメン"}
                    </Box>
                  </Button>
                ))}
              </Box>
            )}
          </>
        )}
      </Box>

      {/* Score quick chips */}
      <Box display="flex" alignItems="center" gap="6px" flexWrap="wrap">
        <Box as="span" fontSize="11px" color="nm.inkMuted" mr="2px">
          お気に入り度
        </Box>
        {QUICK_SCORES.map((score) => {
          const active = rate === score;
          return (
            <Button
              key={score}
              variant="plain"
              minW="auto"
              minH="auto"
              h="auto"
              px="10px"
              py="4px"
              rounded="full"
              fontFamily="mono"
              fontSize="12px"
              fontWeight={active ? 700 : 500}
              bg={active ? "nm.shu" : "nm.bg"}
              color={active ? "nm.paper" : "nm.inkSoft"}
              border="1px solid"
              borderColor={active ? "nm.shu" : "nm.line"}
              aria-pressed={active}
              onClick={() => setRate(active ? null : score)}
            >
              {score}
            </Button>
          );
        })}
      </Box>

      {/* Quick 1-line menu + private memo */}
      <Box
        display="grid"
        gridTemplateColumns={{ base: "1fr", md: "1fr 1fr" }}
        gap="8px"
      >
        <Input
          size="sm"
          bg="nm.bg"
          borderColor="nm.line"
          aria-label="メニュー名"
          placeholder="メニュー名(任意･例: 特製醤油)"
          value={menuName}
          onChange={(e) => setMenuName(e.target.value)}
        />
        <Textarea
          size="sm"
          rows={1}
          bg="nm.bg"
          borderColor="nm.line"
          aria-label="自分用メモ(非公開)"
          placeholder="自分用メモ(非公開･任意)"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </Box>

      <Box display="flex" gap="8px" justifyContent="flex-end" flexWrap="wrap">
        <LoadableButton
          variant="plain"
          px="14px"
          py="8px"
          h="auto"
          minH="auto"
          rounded="nmMd"
          bg="nm.bg"
          color="nm.ink"
          border="1px solid"
          borderColor="nm.lineStrong"
          fontSize="12px"
          fontWeight={600}
          disabled={saving || readingExif}
          onClick={() => handleSubmit("draft")}
        >
          <LuSave size={13} aria-hidden="true" />
          下書き保存
        </LoadableButton>
        <LoadableButton
          variant="plain"
          px="16px"
          py="8px"
          h="auto"
          minH="auto"
          rounded="nmMd"
          bg="nm.ink"
          color="nm.paper"
          fontSize="12px"
          fontWeight={600}
          _hover={{ bg: "nm.inkSoft" }}
          disabled={saving || readingExif || !selectedShopId}
          onClick={() => handleSubmit("published")}
        >
          <LuSend size={13} aria-hidden="true" />
          今すぐ公開保存
        </LoadableButton>
      </Box>
    </Box>
  );
}
