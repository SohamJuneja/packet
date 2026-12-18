import type { Metadata } from "next";
import { getFiberStatus, type ChannelStatus, type NodeStatus } from "@/lib/fiber/status";
import type { FiberMode } from "@/lib/fiber/nodes";
import { NOT_IN_GRAPH_LINE, OPEN_CHANNEL_LINE, hubP2pAddress } from "@/lib/hub-contact";
import { storageStatus, type StorageStatus } from "@/lib/storage-status";
import { CopyButton } from "./_Copy";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Status" };

export default async function StatusPage() {
  const status = await getFiberStatus();
  const storage = storageStatus();
  const hub = status.nodes.find((n) => n.name === "hub");

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-6 sm:py-10">
      <header className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Fiber status</h1>
          <p className="text-sm text-zinc-500">Packet · CKB testnet</p>
        </div>
        <ModeBadge mode={status.mode} />
      </header>

      <ConnectToHub pubkey={hub?.ok ? hub.pubkey : null} address={hubP2pAddress()} />

      <div className="mt-6 space-y-4">
        {status.nodes.map((node) => (
          <NodeCard key={node.name} node={node} />
        ))}
      </div>

      <footer className="mt-6 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500">
        <span>
          Fetched {formatTime(status.fetchedAt)} · <StorageLine storage={storage} />
        </span>
        <span className="flex gap-3">
          <a href="/how" className="font-medium text-zinc-700 underline-offset-2 hover:underline">
            How Packet uses Fiber
          </a>
          <a href="/status" className="font-medium text-zinc-700 underline-offset-2 hover:underline">
            Refresh
          </a>
        </span>
      </footer>
    </main>
  );
}

function ConnectToHub({ pubkey, address }: { pubkey: string | null; address: string }) {
  return (
    <section id="connect" className="mt-6 rounded-xl border border-sky-200 bg-sky-50/60 p-4 shadow-sm">
      <h2 className="font-semibold">Connect to our hub</h2>
      <p className="mt-1 text-sm text-zinc-700">{OPEN_CHANNEL_LINE}</p>
      <dl className="mt-3 space-y-2 text-sm">
        <div>
          <dt className="text-zinc-500">Hub pubkey</dt>
          <dd className="mt-0.5 flex items-start gap-2">
            {pubkey ? (
              <>
                <code className="min-w-0 flex-1 break-all font-mono text-xs">{pubkey}</code>
                <CopyButton text={pubkey} label="Copy the hub pubkey" />
              </>
            ) : (
              <span className="text-zinc-500">The hub is not answering right now, so its pubkey is not shown.</span>
            )}
          </dd>
        </div>
        <div>
          <dt className="text-zinc-500">Hub address</dt>
          <dd className="mt-0.5 flex items-start gap-2">
            <code className="min-w-0 flex-1 break-all font-mono text-xs">{address}</code>
            <CopyButton text={address} label="Copy the hub address" />
          </dd>
        </div>
      </dl>
      <p className="mt-3 text-xs text-zinc-500">{NOT_IN_GRAPH_LINE} Until it is, a node needs a funded channel straight to the hub.</p>
    </section>
  );
}

function ModeBadge({ mode }: { mode: FiberMode }) {
  const live = mode === "live";
  return (
    <span
      className={`shrink-0 rounded-md px-2.5 py-1 text-xs font-bold tracking-widest ring-1 ring-inset ${
        live ? "bg-emerald-50 text-emerald-700 ring-emerald-600/30" : "bg-amber-50 text-amber-800 ring-amber-600/30"
      }`}
      title={live ? "Talking to real fnn nodes" : "In-memory mock nodes, no network"}
    >
      {live ? "LIVE" : "MOCK"}
    </span>
  );
}

function NodeCard({ node }: { node: NodeStatus }) {
  if (!node.ok) {
    return (
      <section className="rounded-xl border border-red-200 bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-semibold capitalize">{node.name}</h2>
          <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700">Unreachable</span>
        </div>
        <p className="mt-2 break-words font-mono text-xs text-red-700">{node.error}</p>
      </section>
    );
  }

  return (
    <section className="rounded-xl border border-zinc-200 bg-white p-4 shadow-sm">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="font-semibold capitalize">{node.name}</h2>
        <span className="font-mono text-xs text-zinc-500">v{node.version}</span>
      </div>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
        <dt className="text-zinc-500">Pubkey</dt>
        <dd className="truncate font-mono" title={node.pubkey}>
          {shortKey(node.pubkey)}
        </dd>
        <dt className="text-zinc-500">Peers</dt>
        <dd>{node.peersCount}</dd>
      </dl>

      <h3 className="mt-4 text-xs font-semibold uppercase tracking-wide text-zinc-500">
        Channels ({node.channels.length})
      </h3>
      {node.channels.length === 0 ? (
        <p className="mt-2 text-sm text-zinc-500">No channels.</p>
      ) : (
        <ul className="mt-2 divide-y divide-zinc-100 rounded-lg border border-zinc-100">
          {node.channels.map((channel) => (
            <ChannelRow key={channel.channelId} channel={channel} />
          ))}
        </ul>
      )}
    </section>
  );
}

function ChannelRow({ channel }: { channel: ChannelStatus }) {
  return (
    <li className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-mono" title={channel.peerPubkey}>
            {channel.peerName ?? shortKey(channel.peerPubkey)}
          </span>
          <StatePill state={channel.state} />
          {!channel.peerOnline && <span className="text-xs text-zinc-500">peer offline</span>}
        </div>
        <div className="mt-1 text-sm text-zinc-600">
          Local <span className="font-medium tabular-nums text-zinc-900">{channel.localCkb} CKB</span>
          <span className="mx-1.5 text-zinc-300">·</span>
          Remote <span className="font-medium tabular-nums text-zinc-900">{channel.remoteCkb} CKB</span>
        </div>
      </div>
      <PayableFlag channel={channel} />
    </li>
  );
}

function StatePill({ state }: { state: string }) {
  const ready = state === "ChannelReady";
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-xs font-medium ${
        ready ? "bg-sky-50 text-sky-700" : "bg-zinc-100 text-zinc-600"
      }`}
    >
      {state}
    </span>
  );
}

function PayableFlag({ channel }: { channel: ChannelStatus }) {
  if (channel.payable) {
    return (
      <span className="self-start rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 sm:self-center">
        ✓ Payable
      </span>
    );
  }
  const reason = channel.state !== "ChannelReady" ? "not ready" : "peer offline";
  return (
    <span className="self-start rounded-full bg-zinc-100 px-2.5 py-1 text-xs font-semibold text-zinc-600 sm:self-center">
      ✗ Not payable · {reason}
    </span>
  );
}

function StorageLine({ storage }: { storage: StorageStatus }) {
  if (!storage.ok) return <span className="text-red-700">Storage error: {storage.error}</span>;
  return <span>SQLite schema v{storage.schemaVersion}</span>;
}

function shortKey(key: string): string {
  return key.length > 16 ? `${key.slice(0, 8)}…${key.slice(-6)}` : key;
}

function formatTime(iso: string): string {
  return `${iso.slice(0, 19).replace("T", " ")} UTC`;
}
