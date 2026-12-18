// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { maxPhotoBytes } from "../../../utils/lib/crm/photos";
import { fitPhoto } from "./fitPhoto";

afterEach(() => vi.unstubAllGlobals());

function stubDevice(sizes: number[]) {
  const close = vi.fn();
  vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width: 4032, height: 3024, close })));
  const drawn: [number, number][] = [];
  const qualities: number[] = [];
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    return { drawImage: () => drawn.push([this.width, this.height]) } as unknown as CanvasRenderingContext2D;
  });
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done, _type, quality) => {
    qualities.push(quality as number);
    done(new Blob([new Uint8Array(sizes.shift() ?? 1)], { type: "image/jpeg" }));
  });
  return { close, drawn, qualities };
}

it("returns a photo that already fits untouched", async () => {
  const photo = new File([new Uint8Array(1000)], "small.jpg", { type: "image/jpeg" });
  expect(await fitPhoto(photo)).toBe(photo);
});

it("keeps a large phone photo at full resolution and the best quality that fits", async () => {
  const device = stubDevice([maxPhotoBytes + 1, 2_000_000]);
  const fitted = await fitPhoto(new File([new Uint8Array(maxPhotoBytes + 1)], "phone.jpg", { type: "image/jpeg" }));
  expect(fitted?.size).toBe(2_000_000);
  expect(fitted?.type).toBe("image/jpeg");
  expect(device.drawn[0]).toEqual([4032, 3024]);
  expect(device.qualities).toEqual([0.92, 0.85]);
  expect(device.close).toHaveBeenCalledOnce();
});

it("steps down the size before giving up", async () => {
  const device = stubDevice(Array(6).fill(maxPhotoBytes + 1));
  expect(await fitPhoto(new File([new Uint8Array(maxPhotoBytes + 1)], "huge.png", { type: "image/png" }))).toBeNull();
  expect(device.drawn.map(([w]) => w)).toEqual([4032, 3200, 2400]);
});

it("reports a photo the device can't decode", async () => {
  vi.stubGlobal("createImageBitmap", vi.fn(async () => Promise.reject(Error("decode"))));
  expect(await fitPhoto(new File([new Uint8Array(maxPhotoBytes + 1)], "bad.jpg", { type: "image/jpeg" }))).toBeNull();
});
