import { describe, expect, it } from "vitest";
import { requireReceiptProposal } from "../src/receipt-proposal.js";
import {
  receiptProposalFixture,
  emptyReceiptProposal,
  proposalId,
  invalidReceiptProposals,
} from "./receipt-proposal-fixture.js";
describe("retained receipt proposal facts and internal references", () => {
  it("preserves complete proposals and empty results without interpreting them as authority", () => {
    const input = receiptProposalFixture();
    const output = requireReceiptProposal(1, input);
    expect(output).toEqual(input);
    expect(output).not.toBe(input);
    expect(output.flows[0]!.name).toBe("  Synthetic preserved  ");
    expect(output.flows[0]).not.toBe(input.flows[0]);
    expect(requireReceiptProposal(1, emptyReceiptProposal())).toEqual(
      emptyReceiptProposal(),
    );
  });
  it("keeps minor-unit amounts exact through the maximum safe value", () => {
    const input = receiptProposalFixture();
    input.flows[0]!.amount = Number.MAX_SAFE_INTEGER;
    input.flows[0]!.basis.periodTotals = [Number.MAX_SAFE_INTEGER];
    input.flows[0]!.basis.observedTotal = Number.MAX_SAFE_INTEGER;
    expect(requireReceiptProposal(1, input)).toEqual(input);
  });
  it("rejects unsupported versions, missing structure and unknown authority fields", () => {
    for (const input of [
      null,
      {},
      { ...emptyReceiptProposal(), actorId: proposalId(1) },
      { ...emptyReceiptProposal(), secret: "synthetic-private" },
    ])
      expect(() => requireReceiptProposal(1, input)).toThrow("invalid_input");
    for (const version of [null, "1", 0, 2])
      expect(() =>
        requireReceiptProposal(version, emptyReceiptProposal()),
      ).toThrow("invalid_input");
  });
  it.each(invalidReceiptProposals)(
    "rejects %s without changing its input",
    (_name, mutate) => {
      const input = receiptProposalFixture();
      mutate(input);
      const before = JSON.stringify(input);
      expect(() => requireReceiptProposal(1, input)).toThrow("invalid_input");
      expect(JSON.stringify(input)).toBe(before);
    },
  );
});
