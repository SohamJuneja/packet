import "server-only";
import { createHash } from "node:crypto";
import type { Channel, Hash256, Invoice, InvoiceStatus, Payment, Peer, Pubkey } from "./client";

/** Shared in-memory state behind every MockFiberClient: nodes, their peers and channels, and all invoices. */

export interface StoredInvoice {
  owner: string;
  invoice: Invoice;
  status: InvoiceStatus;
  preimage: Hash256;
}

export interface MockNode {
  name: string;
  pubkey: Pubkey;
  addresses: string[];
  peers: Peer[];
  channels: Channel[];
  invoices: Map<Hash256, StoredInvoice>;
  payments: Map<Hash256, Payment>;
}

export interface ChannelSpec {
  stateName?: string;
  /** Balance on the first node's side, in shannons. */
  balanceA: bigint;
  /** Balance on the second node's side, in shannons. */
  balanceB: bigint;
}

export class MockRegistry {
  readonly nodes = new Map<string, MockNode>();
  readonly invoicesByAddress = new Map<string, StoredInvoice>();
  private channelSeq = 0;

  /** Returns the node, creating an empty one (no peers, no channels) the first time a name is used. */
  node(name: string): MockNode {
    let node = this.nodes.get(name);
    if (!node) {
      node = {
        name,
        pubkey: mockPubkey(name),
        addresses: [`/ip4/127.0.0.1/tcp/${8228 + this.nodes.size * 10}`],
        peers: [],
        channels: [],
        invoices: new Map(),
        payments: new Map(),
      };
      this.nodes.set(name, node);
    }
    return node;
  }

  /** Both nodes see each other in list_peers. */
  connect(a: string, b: string): void {
    const na = this.node(a);
    const nb = this.node(b);
    addPeer(na, nb);
    addPeer(nb, na);
  }

  /** Opens a channel between two nodes; it appears in both nodes' list_channels. Does not connect them. */
  openChannel(a: string, b: string, spec: ChannelSpec): Hash256 {
    const na = this.node(a);
    const nb = this.node(b);
    const channelId: Hash256 = `0x${sha256Hex(`channel:${a}:${b}:${this.channelSeq++}`)}`;
    const base = {
      channelId,
      stateName: spec.stateName ?? "ChannelReady",
      isPublic: true,
      enabled: true,
      offeredTlcBalance: 0n,
      receivedTlcBalance: 0n,
      createdAt: BigInt(Date.now()),
    };
    na.channels.push({ ...base, pubkey: nb.pubkey, localBalance: spec.balanceA, remoteBalance: spec.balanceB });
    nb.channels.push({ ...base, pubkey: na.pubkey, localBalance: spec.balanceB, remoteBalance: spec.balanceA });
    return channelId;
  }
}

function addPeer(node: MockNode, peer: MockNode): void {
  if (!node.peers.some((p) => p.pubkey === peer.pubkey)) {
    node.peers.push({ pubkey: peer.pubkey, address: peer.addresses[0] ?? "" });
  }
}

/** Deterministic 33-byte compressed-style pubkey (no 0x), so mock pubkeys are stable across restarts. */
export function mockPubkey(name: string): Pubkey {
  return `02${sha256Hex(`packet-mock:${name}`)}`;
}

export function sha256Hex(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}
