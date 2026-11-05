import {
  ConfigurationFiles,
  initializeImageMagick,
  MagickImage,
  MagickReadSettings,
  ResourceLimits,
} from "@imagemagick/magick-wasm";
import { DomainError } from "@essential-budget/core/primitives";
import {
  IMAGE_MAX_BYTES,
  IMAGE_MAX_DIMENSION,
  IMAGE_MAX_PIXELS,
  imageContainerFormat,
  imageDigestHex,
  imageDimensionsSchema,
  imageMetadataSchema,
  type ImageMetadata,
} from "@essential-budget/core/images";

// Only the trusted runtime entry loads this module and supplies bundled WASM.
// There is no network/file-name decoder input and no decoder in the UI entry.
export async function initializeImageValidator(
  wasm: Uint8Array,
): Promise<void> {
  const configuration = ConfigurationFiles.default;
  configuration.policy.data = `<policymap>
    <policy domain="delegate" rights="none" pattern="*"/>
    <policy domain="filter" rights="none" pattern="*"/>
    <policy domain="path" rights="none" pattern="*"/>
    <policy domain="coder" rights="none" pattern="*"/>
    <policy domain="coder" rights="read" pattern="{PNG,JPEG,WEBP}"/>
    <policy domain="resource" name="memory" value="128MiB"/>
    <policy domain="resource" name="map" value="0"/>
    <policy domain="resource" name="disk" value="0"/>
    <policy domain="resource" name="thread" value="1"/>
    <!-- The decoder compares frame count strictly below this limit. -->
    <policy domain="resource" name="list-length" value="2"/>
  </policymap>`;
  await initializeImageMagick(wasm, configuration);
  ResourceLimits.width = BigInt(IMAGE_MAX_DIMENSION);
  ResourceLimits.height = BigInt(IMAGE_MAX_DIMENSION);
  // The library resource comparison is exclusive; the shared bound is inclusive.
  ResourceLimits.area = BigInt(IMAGE_MAX_PIXELS) + 1n;
  ResourceLimits.maxMemoryRequest = 128n * 1024n * 1024n;
  ResourceLimits.maxProfileSize = 2n * 1024n * 1024n;
}

export async function validateImageBytes(
  input: Uint8Array,
  declaredMime: string,
): Promise<{ bytes: Uint8Array<ArrayBuffer>; metadata: ImageMetadata }> {
  // Snapshot indexed bytes before every check. A caller's iterator must not
  // substitute content after preflight, and oversized input cannot force an
  // unbounded copy. All checks, decoding and hashing use this same snapshot.
  const bytes = new Uint8Array(
    input.buffer,
    input.byteOffset,
    Math.min(input.byteLength, IMAGE_MAX_BYTES + 1),
  ).slice();
  const format = imageContainerFormat(bytes, declaredMime);
  const image = MagickImage.create();
  let dimensions: { width: number; height: number };
  try {
    image.onWarning = () => {
      throw new DomainError("invalid_image");
    };
    const settings = new MagickReadSettings({ format });
    image.ping(bytes, settings);
    imageDimensionsSchema.parse({ width: image.width, height: image.height });
    image.read(bytes, settings);
    dimensions = imageDimensionsSchema.parse({
      width: image.width,
      height: image.height,
    });
  } catch {
    // Decoder diagnostics can contain profiles, filenames or input data.
    throw new DomainError("invalid_image");
  } finally {
    image.dispose();
  }
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return {
    bytes,
    metadata: imageMetadataSchema.parse({
      mimeType: declaredMime,
      byteSize: bytes.length,
      sha256: imageDigestHex(new Uint8Array(digest)),
      ...dimensions,
    }),
  };
}
