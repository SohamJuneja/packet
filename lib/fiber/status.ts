import "server-only";
import type { FiberClient } from "./client";
import { shannonsToCkb } from "./hex";
import { NODE_NAMES, fiberMode, getNode, type FiberMode, type NodeName } from "./nodes";

/** JSON-safe snapshot of every node, shared by /api/status and the /status page. Amounts are CKB strings. */

export interface ChannelStatus {
  channelId: string;
  peerPubkey: string;
  /** "hub" / "sender" / "receiver" when the peer is one of our own nodes. */
  peerName: NodeName | null;
  state: string;
  enabled: boolean;
  localCkb: string;
  remoteCkb: string;
  peerOnline: boolean;
  /** ChannelReady AND the peer is in list_peers. */
  payable: boolean;
}

export type NodeStatus =
  | {
      name: NodeName;
      ok: true;
      version: string;
      pubkey: string;
      peersCount: number;
      channels: ChannelStatus[];
    }
  | { name: NodeName; ok: false; error: string };

export interface FiberStatus {
  mode: FiberMode;
  fetchedAt: string;
  nodes: NodeStatus[];
}

export async function getFiberStatus(): Promise<FiberStatus> {
  const mode = fiberMode();
  const nodes = await Promise.all(NODE_NAMES.map((name) => nodeStatus(name, getNode(name))));
  const ownNodes = new Map(nodes.flatMap((n) => (n.ok ? [[n.pubkey, n.name] as const] : [])));
  for (const node of nodes) {
    if (!node.ok) continue;
    for (const channel of node.channels) channel.peerName = ownNodes.get(channel.peerPubkey) ?? null;
  }
  return { mode, fetchedAt: new Date().toISOString(), nodes };
}

export async function nodeStatus(name: NodeName, client: FiberClient): Promise<NodeStatus> {
  try {
    const [info, peers, channels] = await Promise.all([client.nodeInfo(), client.listPeers(), client.listChannels()]);
    const online = new Set(peers.map((p) => p.pubkey));
    return {
      name,
      ok: true,
      version: info.version,
      pubkey: info.pubkey,
      peersCount: peers.length,
      channels: channels.map((c) => {
        const peerOnline = online.has(c.pubkey);
        return {
          channelId: c.channelId,
          peerPubkey: c.pubkey,
          peerName: null,
          state: c.stateName,
          enabled: c.enabled,
          localCkb: shannonsToCkb(c.localBalance),
          remoteCkb: shannonsToCkb(c.remoteBalance),
          peerOnline,
          payable: c.stateName === "ChannelReady" && peerOnline,
        };
      }),
    };
  } catch (err) {
    return { name, ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
