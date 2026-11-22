import {
  invitationBlocksSnapshot,
  invitationBlockCommandSchema,
  type InvitationBlock,
  type InvitationBlockCommand,
} from "./invitation-blocks.js";

/** An unconfirmed add has no server row identity; only exact removals hide rows. */
export function optimisticInvitationBlockRemovals(
  input: unknown,
  pending: readonly InvitationBlockCommand[],
): ReadonlyArray<Readonly<InvitationBlock>> {
  const listing = invitationBlocksSnapshot(input);
  const commands = pending.map((command) =>
    invitationBlockCommandSchema.parse(command),
  );
  return Object.freeze(
    listing.blocks.filter(
      (block) =>
        !commands.some(
          (command) =>
            command.command === "invitation-block.remove" &&
            command.blockId === block.id &&
            command.blockedUserId === block.blockedUserId &&
            command.expectedVersion === block.version,
        ),
    ),
  );
}
