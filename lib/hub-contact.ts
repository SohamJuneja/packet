/**
 * How someone else's Fiber node reaches our hub. Shown on /status and referred to by /how and the README.
 * The hub is not yet connected to the public testnet graph, so a node can only pay us, or be paid by us, over a
 * funded route to the hub: today that means a channel opened straight to it.
 * HUB_P2P_ADDRESS overrides the address (for example if the VM's IP changes).
 */
export const DEFAULT_HUB_P2P_ADDRESS = "/ip4/172.128.35.24/tcp/8228/p2p/QmWB9cxPw4mkoHNC4Bu2xP9x5nRJhGdpY1KswFP22xZAV4";

export function hubP2pAddress(): string {
  return process.env.HUB_P2P_ADDRESS?.trim() || DEFAULT_HUB_P2P_ADDRESS;
}

export const OPEN_CHANNEL_LINE = "Open a channel to our hub to pay or cash out from your own node.";
export const NOT_IN_GRAPH_LINE = "The hub is not yet connected to the public testnet graph.";
