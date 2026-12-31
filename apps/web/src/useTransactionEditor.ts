import { useRef, useState } from "react";
import {
  applyTransactionEditorDraft,
  initialTransactionEditor,
  initialTransactionForm,
  pendingTransactionForm,
  platformError,
  removeTransactionEditorRow,
  transactionEditorOperations,
  transactionEditorTotal,
  transactionFormDirty,
  type TransactionEditorRow,
  type TransactionEditorTarget,
  type TransactionFormBaseline,
  type TransactionFormDraft,
} from "@essential-budget/platform";

interface InlineEditor {
  target: TransactionEditorTarget;
  initial: TransactionFormDraft;
  draft: TransactionFormDraft;
}

/** Drafts belong to the mounted occurrence editor, including failed saves and refreshes. */
export function useTransactionEditor(
  baseline: TransactionFormBaseline,
  currency: string,
  locale: string,
  currentDate: () => string,
  prefill: TransactionFormDraft | null = null,
) {
  const [rows, showRows] = useState(() =>
    initialTransactionEditor(baseline.transactions),
  );
  const [inline, showInline] = useState<InlineEditor | null>(() =>
    prefill === null
      ? null
      : {
          target: { kind: "new", operationId: crypto.randomUUID() },
          initial: { ...prefill },
          draft: { ...prefill },
        },
  );
  // Enter can arrive before the page renders the last typed value. Every action reads the
  // newest draft here, never the one its handler was rendered with.
  const latest = useRef({ rows, inline });
  const setRows = (next: typeof rows) => {
    latest.current.rows = next;
    showRows(next);
  };
  const setInline = (next: InlineEditor | null) => {
    latest.current.inline = next;
    showInline(next);
  };
  const [error, setError] = useState<unknown>(null);
  const [attempted, setAttempted] = useState(false);
  const capture = (ignoreBlank = true) => {
    const { rows, inline } = latest.current;
    if (!inline) return rows;
    const pending = pendingTransactionForm(
      inline.draft,
      inline.target.kind === "new",
      currency,
      locale,
    );
    if (pending.status === "blank" && ignoreBlank) return rows;
    if (pending.status !== "valid") {
      setAttempted(true);
      throw platformError("invalid_input");
    }
    const next = applyTransactionEditorDraft(
      rows,
      inline.target,
      inline.draft,
      currency,
      locale,
    );
    transactionEditorTotal(next);
    return next;
  };
  const cancel = () => {
    setInline(null);
    setError(null);
    setAttempted(false);
  };
  const stage = () => {
    try {
      setRows(capture(false));
      cancel();
    } catch (failure) {
      setError(failure);
    }
  };
  const open = (
    target: TransactionEditorTarget,
    value: TransactionFormDraft,
  ) => {
    setInline({ target, initial: value, draft: value });
    setError(null);
    setAttempted(false);
  };
  const edit = (row: TransactionEditorRow) =>
    open(
      row.kind === "new"
        ? { kind: "new", operationId: row.operationId }
        : { kind: "existing", transactionId: row.original.id },
      initialTransactionForm(row.value, currency, locale),
    );
  const remove = (target: TransactionEditorTarget) => {
    try {
      setRows(removeTransactionEditorRow(latest.current.rows, target));
      setError(null);
    } catch (failure) {
      setError(failure);
    }
  };
  return {
    rows,
    inline,
    error,
    attempted,
    capture,
    stage,
    cancel,
    edit,
    remove,
    dirty:
      transactionEditorOperations(baseline.transactions, rows).length > 0 ||
      (inline !== null && transactionFormDirty(inline.initial, inline.draft)),
    add: () =>
      open(
        { kind: "new", operationId: crypto.randomUUID() },
        {
          ...initialTransactionForm(null, currency, locale),
          date: currentDate(),
        },
      ),
    change: (typed: Partial<TransactionFormDraft>) => {
      const { inline } = latest.current;
      if (inline)
        setInline({ ...inline, draft: { ...inline.draft, ...typed } });
    },
  };
}
export type TransactionEditor = ReturnType<typeof useTransactionEditor>;
