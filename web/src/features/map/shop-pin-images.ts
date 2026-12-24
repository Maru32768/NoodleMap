import type { Map as MapLibreMap } from "maplibre-gl";

type State = "eaten" | "wish" | "closed";

export const DRAFT_IMAGE_ID = "draft-shop-pin-image";
const PIN_IMAGE_PIXEL_RATIO = 2;
const PIN_IMAGE_WIDTH = 38;
const PIN_IMAGE_HEIGHT = 46;

export function getPinImageId(
  state: State,
  catType: string,
  accent: boolean,
  paused: boolean,
) {
  return `shop-pin-${state}-${catType}-${accent ? "accent" : "normal"}${paused ? "-paused" : ""}`;
}

function getPinStyle(state: State, catType: string) {
  switch (state) {
    case "closed": {
      return {
        bodyColor: "#1a1614",
        ringColor: "rgba(255,255,255,0.6)",
        glyphColor: "rgba(255,255,255,0.85)",
      };
    }
    case "eaten": {
      return {
        bodyColor: catType === "udon" ? "#b88947" : "#b54a3c",
        ringColor: "rgba(255,255,255,0.85)",
        glyphColor: "#faf6ec",
      };
    }
    case "wish": {
      return {
        bodyColor: "#faf6ec",
        ringColor: catType === "udon" ? "#b88947" : "#b54a3c",
        glyphColor: catType === "udon" ? "#8c6332" : "#8c2e21",
      };
    }
  }
}

function createPinCanvas() {
  const canvas = document.createElement("canvas");
  canvas.width = PIN_IMAGE_WIDTH * PIN_IMAGE_PIXEL_RATIO;
  canvas.height = PIN_IMAGE_HEIGHT * PIN_IMAGE_PIXEL_RATIO;
  // willReadFrequently keeps the 2D canvas CPU-backed so repeated getImageData
  // calls do not flush the GPU pipeline on startup.
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    throw new Error("Failed to create marker image");
  }
  return { canvas, ctx };
}

function createPinImage(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  state: State,
  catType: string,
  accent: boolean,
  paused: boolean,
  glyphImage: HTMLImageElement | null,
) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.scale(PIN_IMAGE_PIXEL_RATIO, PIN_IMAGE_PIXEL_RATIO);
  drawPinImage(ctx, state, catType, accent, paused, glyphImage);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

function createDraftPinImage(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.scale(PIN_IMAGE_PIXEL_RATIO, PIN_IMAGE_PIXEL_RATIO);
  const x = PIN_IMAGE_WIDTH / 2;
  const top = 2;

  ctx.save();
  ctx.shadowColor = "rgba(26, 22, 20, 0.32)";
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 3;
  ctx.beginPath();
  ctx.moveTo(x, top + 1);
  ctx.bezierCurveTo(x - 10, top + 1, x - 17, top + 8, x - 17, top + 16);
  ctx.bezierCurveTo(x - 17, top + 25, x, top + 43, x, top + 43);
  ctx.bezierCurveTo(x, top + 43, x + 17, top + 25, x + 17, top + 16);
  ctx.bezierCurveTo(x + 17, top + 8, x + 10, top + 1, x, top + 1);
  ctx.closePath();
  ctx.fillStyle = "#b54a3c";
  ctx.fill();

  ctx.shadowColor = "transparent";
  ctx.strokeStyle = "#fffaf0";
  ctx.lineWidth = 2.4;
  ctx.stroke();

  ctx.strokeStyle = "#fffaf0";
  ctx.lineWidth = 2.8;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x, top + 11);
  ctx.lineTo(x, top + 25);
  ctx.moveTo(x - 7, top + 18);
  ctx.lineTo(x + 7, top + 18);
  ctx.stroke();
  ctx.restore();

  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

function drawCompactEatenPin(
  ctx: CanvasRenderingContext2D,
  catType: string,
  accent: boolean,
  paused: boolean,
  glyphImage: HTMLImageElement | null,
) {
  const { bodyColor, ringColor } = getPinStyle("eaten", catType);
  const cx = PIN_IMAGE_WIDTH / 2;
  const size = accent ? 28 : 26;
  const cy = PIN_IMAGE_HEIGHT - size / 2 - 4;

  ctx.save();
  ctx.shadowColor = "rgba(26, 22, 20, 0.28)";
  ctx.shadowBlur = 5;
  ctx.shadowOffsetY = 2;

  ctx.beginPath();
  if (catType === "udon") {
    const half = size / 2;
    const r = 6;
    const left = cx - half;
    const top = cy - half;
    ctx.moveTo(left + r, top);
    ctx.lineTo(left + size - r, top);
    ctx.quadraticCurveTo(left + size, top, left + size, top + r);
    ctx.lineTo(left + size, top + size - r);
    ctx.quadraticCurveTo(left + size, top + size, left + size - r, top + size);
    ctx.lineTo(left + r, top + size);
    ctx.quadraticCurveTo(left, top + size, left, top + size - r);
    ctx.lineTo(left, top + r);
    ctx.quadraticCurveTo(left, top, left + r, top);
  } else {
    ctx.arc(cx, cy, size / 2, 0, Math.PI * 2);
  }
  ctx.closePath();
  ctx.fillStyle = bodyColor;
  ctx.fill();

  ctx.shadowColor = "transparent";
  ctx.lineWidth = 2;
  ctx.strokeStyle = ringColor;
  ctx.stroke();

  if (glyphImage) {
    const glyphSize = accent ? 18 : 16.5;
    ctx.drawImage(
      glyphImage,
      cx - glyphSize / 2,
      cy - glyphSize / 2,
      glyphSize,
      glyphSize,
    );
  }

  if (accent) {
    ctx.beginPath();
    ctx.arc(cx + size / 2 - 2, cy - size / 2 + 2, 4, 0, Math.PI * 2);
    ctx.fillStyle = "#f6b552";
    ctx.fill();
    ctx.strokeStyle = "#fffaf0";
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  if (paused) {
    ctx.beginPath();
    ctx.arc(cx - size / 2 + 2, cy - size / 2 + 2, 6, 0, Math.PI * 2);
    ctx.fillStyle = "#3f4c59";
    ctx.fill();
    ctx.strokeStyle = "#fffaf0";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = "#fffaf0";
    ctx.font = "bold 7.5px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("休", cx - size / 2 + 2, cy - size / 2 + 2.5);
  }

  ctx.restore();
}

function drawPinImage(
  ctx: CanvasRenderingContext2D,
  state: State,
  catType: string,
  accent: boolean,
  paused: boolean,
  glyphImage: HTMLImageElement | null,
) {
  if (state === "eaten") {
    drawCompactEatenPin(ctx, catType, accent, paused, glyphImage);
    return;
  }
  const { bodyColor, ringColor, glyphColor } = getPinStyle(state, catType);
  const x = PIN_IMAGE_WIDTH / 2;
  const top = 12;

  ctx.save();
  ctx.shadowColor = "rgba(26, 22, 20, 0.28)";
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 2;
  ctx.beginPath();
  ctx.moveTo(x, top);
  ctx.bezierCurveTo(x - 7.5, top, x - 12.5, top + 5, x - 12.5, top + 11.5);
  ctx.bezierCurveTo(x - 12.5, top + 18, x, top + 30, x, top + 30);
  ctx.bezierCurveTo(x, top + 30, x + 12.5, top + 18, x + 12.5, top + 11.5);
  ctx.bezierCurveTo(x + 12.5, top + 5, x + 7.5, top, x, top);
  ctx.closePath();
  ctx.fillStyle = bodyColor;
  ctx.fill();

  ctx.shadowColor = "transparent";
  ctx.lineWidth = 2;
  ctx.strokeStyle = ringColor;
  ctx.stroke();

  ctx.strokeStyle = glyphColor;
  ctx.fillStyle = glyphColor;
  ctx.lineWidth = 1.55;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (state === "closed") {
    ctx.lineWidth = 2.1;
    ctx.beginPath();
    ctx.moveTo(x - 4.5, top + 8);
    ctx.lineTo(x + 4.5, top + 17);
    ctx.moveTo(x + 4.5, top + 8);
    ctx.lineTo(x - 4.5, top + 17);
    ctx.stroke();
  } else if (glyphImage) {
    ctx.drawImage(
      glyphImage,
      x - GLYPH_SIZE / 2,
      top + 3.5,
      GLYPH_SIZE,
      GLYPH_SIZE,
    );
  }

  if (accent && state !== "closed") {
    ctx.beginPath();
    ctx.arc(x + 8.5, top + 6, 4.2, 0, Math.PI * 2);
    ctx.fillStyle = ringColor;
    ctx.fill();
    ctx.strokeStyle = "#fffaf0";
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  if (paused) {
    ctx.beginPath();
    ctx.arc(x - 8.5, top + 6, 5.8, 0, Math.PI * 2);
    ctx.fillStyle = "#3f4c59";
    ctx.fill();
    ctx.strokeStyle = "#fffaf0";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = "#fffaf0";
    ctx.font = "bold 7.5px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("休", x - 8.5, top + 6.5);
  }

  ctx.restore();
}

const GLYPH_SIZE = 16.5;

function buildGlyphSvg(catType: "ramen" | "udon", color: string): string {
  const sw = 1.6;
  if (catType === "udon") {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="3 2 18 16" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">
<path d="M3.5 11 H20.5 A8.5 5 0 0 1 3.5 11 Z" fill="${color}" fill-opacity="0.14"/>
<path d="M3.5 11 H20.5"/>
<path d="M6 8.4 Q9 6.6 12 8.4 T18 8.4"/>
<path d="M5.5 6.4 Q9 4.6 12.5 6.4 T18.5 6.4"/>
<path d="M2 14 H22" stroke-width="${sw * 0.75}" opacity="0.55"/>
</svg>`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">
<path d="M4 5 L20 1.5" stroke-width="${sw * 0.95}"/>
<path d="M4 7.5 L20 4" stroke-width="${sw * 0.95}"/>
<path d="M8.5 5.2 C7 8.2 9.5 11.5 8 14.5" stroke-width="${sw * 0.85}"/>
<path d="M12 4.5 C10.5 7.5 13 11 11.5 14" stroke-width="${sw * 0.85}"/>
<path d="M15.5 3.8 C14 7.5 16.5 11 15 14" stroke-width="${sw * 0.85}"/>
<path d="M2 15 C2 21 7 23 12 23 C17 23 22 21 22 15 Z" fill="${color}" fill-opacity="0.16"/>
<path d="M2 15 H22" stroke-width="${sw * 1.05}"/>
<g stroke-width="${sw * 0.75}" stroke-linecap="square" stroke-linejoin="miter">
<path d="M4.4 18.5 h1.7 v1.8 h1.7"/>
<path d="M10.3 18.5 h1.7 v1.8 h1.7"/>
<path d="M16.2 18.5 h1.7 v1.8 h1.7"/>
</g>
</svg>`;
}

async function loadGlyphImage(svg: string): Promise<HTMLImageElement> {
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  const img = new globalThis.Image();
  img.src = url;
  await img.decode();
  return img;
}

const PIN_IMAGE_BATCH_SIZE = 6;

function yieldToMain(): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, 0);
  });
}

let cachedPinImagesPromise: Promise<globalThis.Map<string, ImageData>> | null =
  null;

function getPinImages(): Promise<globalThis.Map<string, ImageData>> {
  if (!cachedPinImagesPromise) {
    cachedPinImagesPromise = (async () => {
      const glyphs: Record<string, HTMLImageElement> = {};

      await Promise.all(
        (["eaten", "wish"] as const).flatMap((state) =>
          (["ramen", "udon"] as const).map(async (catType) => {
            const { glyphColor } = getPinStyle(state, catType);
            const key = `${catType}:${glyphColor}`;
            if (key in glyphs) {
              return;
            }
            glyphs[key] = await loadGlyphImage(
              buildGlyphSvg(catType, glyphColor),
            );
          }),
        ),
      );

      const { canvas, ctx } = createPinCanvas();
      const images = new globalThis.Map<string, ImageData>();
      let drawn = 0;

      for (const state of ["closed", "eaten", "wish"] as const) {
        for (const catType of ["ramen", "udon"]) {
          for (const accent of [false, true]) {
            for (const paused of [false, true]) {
              const id = getPinImageId(state, catType, accent, paused);
              const { glyphColor } = getPinStyle(state, catType);
              const glyphImage = glyphs[`${catType}:${glyphColor}`] ?? null;
              images.set(
                id,
                createPinImage(
                  canvas,
                  ctx,
                  state,
                  catType,
                  accent,
                  paused,
                  glyphImage,
                ),
              );
              drawn++;
              if (drawn % PIN_IMAGE_BATCH_SIZE === 0) {
                await yieldToMain();
              }
            }
          }
        }
      }

      images.set(DRAFT_IMAGE_ID, createDraftPinImage(canvas, ctx));
      return images;
    })().catch((err) => {
      cachedPinImagesPromise = null;
      throw err;
    });
  }
  return cachedPinImagesPromise;
}

export async function ensurePinImages(
  map: MapLibreMap,
  isDisposed: () => boolean,
): Promise<boolean> {
  const images = await getPinImages();
  if (isDisposed()) {
    return false;
  }
  for (const [id, image] of images) {
    if (map.hasImage(id)) {
      map.updateImage(id, image);
    } else {
      map.addImage(id, image, {
        pixelRatio: PIN_IMAGE_PIXEL_RATIO,
      });
    }
  }
  return true;
}
