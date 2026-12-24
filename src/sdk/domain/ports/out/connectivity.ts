/** Whether the machine is on a network, as the runtime reports it. */
export interface IConnectivity {
  /** Calls the listener each time the machine comes back online, until the answer is called. */
  onOnline(listener: () => void): () => void;
}
