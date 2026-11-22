import { bytesToHex } from "@noble/hashes/utils.js";
import {
  INSTANCE_INVITATION_TOKEN_BYTES,
  type InstanceInvitationTokenMaterial,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { instanceInvitationTokenDigest } from "./instance-invitation-digest.js";

/** Capture the browser CSPRNG once; the caller owns the returned transient strings. */
export function createBrowserInstanceInvitationTokens(
  provider: Pick<
    typeof globalThis.crypto,
    "getRandomValues"
  > = globalThis.crypto,
) {
  let randomize: (typeof globalThis.crypto)["getRandomValues"];
  try {
    randomize = provider.getRandomValues.bind(provider);
  } catch {
    throw platformError("capability_unavailable");
  }
  return {
    generate(signal: AbortSignal): InstanceInvitationTokenMaterial {
      if (signal.aborted) throw platformError("cancelled");
      const bytes = new Uint8Array(INSTANCE_INVITATION_TOKEN_BYTES);
      try {
        randomize(bytes);
        if (signal.aborted) throw platformError("cancelled");
        const token = bytesToHex(bytes);
        return { token, tokenDigest: instanceInvitationTokenDigest(token) };
      } catch {
        throw platformError(
          signal.aborted ? "cancelled" : "capability_unavailable",
        );
      } finally {
        bytes.fill(0);
      }
    },
  };
}
