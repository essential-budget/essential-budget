/** Header checks supplement the streamed byte bound; missing length is allowed. */
export function responseLengthAllowed(
  value: string | null,
  maximum: number,
): boolean {
  if (!Number.isSafeInteger(maximum) || maximum < 0) return false;
  return (
    value === null ||
    (/^(?:0|[1-9][0-9]*)$/.test(value) &&
      value.length <= 10 &&
      Number(value) <= maximum)
  );
}
