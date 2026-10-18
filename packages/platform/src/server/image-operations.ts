import { DomainError } from "@essential-budget/core/primitives";
import {
  IMAGE_SIGNED_URL_SECONDS,
  imageObjectInput,
  confirmedImageFor,
  imagePinFor,
  signedImageReadFor,
} from "@essential-budget/core/file-access";
import {
  imageVerificationResultSchema,
  imageCleanupClaimsSchema,
  imageCleanupAcknowledgementSchema,
  imageCleanupReconciliationSchema,
  imageUploadAllowedSchema,
  type ImageObjectRequest,
  type ImageVerification,
  type ImageCleanupFinish,
} from "@essential-budget/core/files";
import { validateImageBytes } from "./image-validation.js";

// A currentUser capability is scoped to one verified token and instance.
// Effect ports never accept a caller-selected origin, bucket, actor or path.
export type ImageConfirmationPorts = {
  currentUser: {
    uploadAllowed(objectId: string): Promise<unknown>;
    confirm(request: ImageObjectRequest): Promise<unknown>;
  };
  storage: {
    download(
      objectId: string,
    ): Promise<{ bytes: Uint8Array; mimeType: string }>;
  };
  attest(request: ImageVerification): Promise<unknown>;
};
export type SignedImageReadPorts = {
  currentUser: {
    read(request: ImageObjectRequest): Promise<unknown>;
    pin(request: ImageObjectRequest): Promise<unknown>;
  };
  sign(objectId: string, expiresIn: number): Promise<unknown>;
  projectReference: string;
  now(): number;
};
export type ImageCleanupPorts = {
  reconcile(): Promise<unknown>;
  claim(): Promise<unknown>;
  remove(objectId: string): Promise<void>;
  finish(request: ImageCleanupFinish): Promise<unknown>;
};

export async function confirmStoredImage(
  input: unknown,
  ports: ImageConfirmationPorts,
) {
  const request = imageObjectInput(input);
  const allowed = imageUploadAllowedSchema.safeParse(
    await ports.currentUser.uploadAllowed(request.objectId),
  );
  if (!allowed.success) throw new DomainError("file_unavailable");
  if (allowed.data) {
    const stored = await ports.storage.download(request.objectId);
    const validated = await validateImageBytes(stored.bytes, stored.mimeType);
    try {
      imageVerificationResultSchema.parse(
        await ports.attest({ ...request, metadata: validated.metadata }),
      );
    } catch (error) {
      // A concurrent confirmation or lost successful attestation response may
      // already have committed. Only an authorized committed reply can recover.
      try {
        return confirmedImageFor(
          request.objectId,
          await ports.currentUser.confirm(request),
        );
      } catch {
        throw error;
      }
    }
  }
  return confirmedImageFor(
    request.objectId,
    await ports.currentUser.confirm(request),
  );
}
export async function readSignedImage(
  input: unknown,
  ports: SignedImageReadPorts,
) {
  const request = imageObjectInput(input);
  const pin = imagePinFor(
    request.objectId,
    await ports.currentUser.pin(request),
  );
  const signed = await ports.sign(request.objectId, IMAGE_SIGNED_URL_SECONDS);
  signedImageReadFor(ports.projectReference, pin, signed, ports.now());
  // Recheck after issuance so a request delayed across revocation does not hand
  // out a fresh capability based only on its earlier pin authorization.
  confirmedImageFor(request.objectId, await ports.currentUser.read(request));
  return signedImageReadFor(ports.projectReference, pin, signed, ports.now());
}
export async function cleanImages(ports: ImageCleanupPorts) {
  imageCleanupReconciliationSchema.parse(await ports.reconcile());
  const claims = imageCleanupClaimsSchema.parse(await ports.claim());
  let removed = 0;
  let retrying = 0;
  for (const claim of claims) {
    let result: ImageCleanupFinish["result"] = "deleted";
    try {
      await ports.remove(claim.objectId);
    } catch {
      result = "retry";
    }
    const accepted = imageCleanupAcknowledgementSchema.parse(
      await ports.finish({ ...claim, result }),
    );
    if (accepted && result === "deleted") removed++;
    if (accepted && result === "retry") retrying++;
  }
  return { claimed: claims.length, removed, retrying };
}
