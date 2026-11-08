/** The same native port surface in dedicated Workers, service workers and tests. */
export type ArchiveDeliveryPort = Pick<
  InstanceType<typeof MessagePort>,
  "postMessage" | "addEventListener" | "removeEventListener" | "start" | "close"
>;
